import pty, { type IDisposable as PtyDisposable, type IPty } from 'node-pty'
import xterm, {
  type IDisposable as XtermDisposable,
  type Terminal,
} from '@xterm/headless'
import { RGBA, TextAttributes, type OptimizedBuffer } from '@opentui/core'
import { quote, sshEnv, sshTarget } from '../ssh/transport.ts'

const FG_DEFAULT = RGBA.defaultForeground()
const BG_DEFAULT = RGBA.defaultBackground()
const PALETTE = Array.from({ length: 256 }, (_, index) => RGBA.fromIndex(index))
const REDRAW_MS = 16

function resolveAnsiColor(
  color: number,
  trueColor: boolean,
  fallback: RGBA,
): RGBA {
  if (color < 0) return fallback
  return trueColor
    ? RGBA.fromInts(color >> 16, (color >> 8) & 255, color & 255)
    : (PALETTE[color] ?? fallback)
}

// A real local PTY is needed for OpenSSH to forward resize and terminal modes.
export class RemoteTerminal {
  readonly #term: Terminal
  readonly #proc: IPty
  readonly #listeners: readonly (PtyDisposable | XtermDisposable)[]
  #cursorHidden = false
  #disposed = false
  #ended = false
  #exitCode: number | undefined
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    host: string,
    root: string,
    cols: number,
    rows: number,
    refresh: () => void,
  ) {
    const term = new xterm.Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
    })
    this.#term = term

    for (const final of ['h', 'l'] as const) {
      term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        if (params.includes(25)) this.#cursorHidden = final === 'l'
        return false
      })
    }

    const script = `cd ${quote(root)} || exit 1; exec "\${SHELL:-/bin/sh}" -i`
    const proc = pty.spawn(
      'ssh',
      [...sshTarget(host, root, true), 'sh -c ' + quote(script)],
      {
        name: 'xterm-256color',
        cols,
        rows,
        env: { ...sshEnv(), COLORTERM: 'truecolor' },
      },
    )
    this.#proc = proc

    const scheduleRedraw = (): void => {
      if (this.#disposed) return
      this.#timer ??= setTimeout(() => {
        this.#timer = null
        refresh()
      }, REDRAW_MS)
    }

    this.#listeners = [
      term.onData((data) => {
        if (!this.#ended) proc.write(data)
      }),
      proc.onData((data) => term.write(data, scheduleRedraw)),
      proc.onExit(({ exitCode }) => {
        this.#ended = true
        this.#exitCode = exitCode
        scheduleRedraw()
      }),
    ]
  }

  get ended(): boolean {
    return this.#ended
  }

  get exitCode(): number | undefined {
    return this.#exitCode
  }

  resize(cols: number, rows: number): void {
    if (this.#term.cols === cols && this.#term.rows === rows) return
    this.#term.resize(cols, rows)
    if (!this.#ended) this.#proc.resize(cols, rows)
  }

  input(data: string): void {
    if (this.#ended || !data) return
    this.#term.scrollToBottom()
    const payload = this.#term.modes.applicationCursorKeysMode
      ? data.replace(/^\x1b\[([ABCDHF])$/, '\x1bO$1')
      : data
    this.#proc.write(payload)
  }

  paste(text: string): void {
    if (this.#ended || !text) return
    const normalized = text.replace(/\r?\n/g, '\r')
    const payload = this.#term.modes.bracketedPasteMode
      ? `\x1b[200~${normalized.replace(/\x1b\[201~/g, '')}\x1b[201~`
      : normalized
    this.#term.scrollToBottom()
    this.#proc.write(payload)
  }

  scrollLines(lines: number): void {
    this.#term.scrollLines(lines)
  }

  scrollPages(pages: number): void {
    this.#term.scrollPages(pages)
  }

  paint(fb: OptimizedBuffer, x: number, y: number, focused: boolean): void {
    const buffer = this.#term.buffer.active
    for (let row = 0; row < this.#term.rows; row++) {
      const lineIndex = buffer.viewportY + row
      const line = buffer.getLine(lineIndex)
      if (!line) continue
      const cursorCol =
        focused &&
        !this.#cursorHidden &&
        !this.#ended &&
        lineIndex === buffer.baseY + buffer.cursorY
          ? Math.min(this.#term.cols - 1, buffer.cursorX)
          : -1

      for (let col = 0; col < this.#term.cols; col++) {
        const cell = line.getCell(col)
        if (!cell || !cell.getWidth()) continue
        const text = cell.isInvisible() ? ' ' : cell.getChars() || ' '
        if (
          text === ' ' &&
          col !== cursorCol &&
          cell.isBgDefault() &&
          !cell.isInverse() &&
          !cell.isUnderline()
        ) {
          continue
        }
        const fg = resolveAnsiColor(
          cell.getFgColor(),
          cell.isFgRGB(),
          FG_DEFAULT,
        )
        const bg = resolveAnsiColor(
          cell.getBgColor(),
          cell.isBgRGB(),
          BG_DEFAULT,
        )
        const attrs =
          (Boolean(cell.isInverse()) !== (col === cursorCol)
            ? TextAttributes.INVERSE
            : 0) |
          (cell.isBold() ? TextAttributes.BOLD : 0) |
          (cell.isDim() ? TextAttributes.DIM : 0) |
          (cell.isItalic() ? TextAttributes.ITALIC : 0) |
          (cell.isUnderline() ? TextAttributes.UNDERLINE : 0) |
          (cell.isStrikethrough() ? TextAttributes.STRIKETHROUGH : 0)
        fb.drawText(text, x + col, y + row, fg, bg, attrs)
      }
    }
  }

  dispose(): void {
    this.#disposed = true
    if (this.#timer) {
      clearTimeout(this.#timer)
      this.#timer = null
    }
    for (const listener of this.#listeners) listener.dispose()
    if (!this.#ended) this.#proc.kill()
    this.#term.dispose()
  }
}
