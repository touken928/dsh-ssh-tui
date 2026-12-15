import pty from 'node-pty'
import xterm from '@xterm/headless'
import { RGBA } from '@opentui/core'
import { quote, sshTarget, sshEnv } from '../ssh/transport.js'

const fgDefault = RGBA.defaultForeground()
const bgDefault = RGBA.defaultBackground()
const palette = Array.from({ length: 256 }, (_, i) => RGBA.fromIndex(i))
function ansi(n, trueColor, fallback) {
  if (n < 0) return fallback
  return trueColor
    ? RGBA.fromInts(n >> 16, (n >> 8) & 255, n & 255)
    : (palette[n] ?? fallback)
}

// A real local PTY is needed for OpenSSH to forward resize and terminal modes.
export class RemoteTerminal {
  constructor(host, root, cols, rows, refresh) {
    const term = (this.term = new xterm.Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
    }))
    this.hidden = false
    for (const final of ['h', 'l'])
      term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        if (params.includes(25)) this.hidden = final === 'l'
        return false
      })
    const script =
      'cd ' + quote(root) + ' || exit 1; exec "${SHELL:-/bin/sh}" -i'
    const proc = (this.proc = pty.spawn(
      'ssh',
      [...sshTarget(host, root, true), 'sh -c ' + quote(script)],
      {
        name: 'xterm-256color',
        cols,
        rows,
        env: { ...sshEnv(), COLORTERM: 'truecolor' },
      },
    ))
    let timer
    const redraw = () => {
      if (!this.disposed)
        timer ??= setTimeout(() => {
          timer = null
          refresh()
        }, 16)
    }
    this.listeners = [
      term.onData((data) => {
        if (!this.ended) proc.write(data)
      }),
      proc.onData((data) => term.write(data, redraw)),
      proc.onExit(({ exitCode }) => {
        this.ended = true
        this.code = exitCode
        redraw()
      }),
    ]
    this.dispose = () => {
      this.disposed = true
      clearTimeout(timer)
      for (const l of this.listeners) l.dispose()
      if (!this.ended) proc.kill()
      term.dispose()
    }
  }
  resize(cols, rows) {
    if (this.term.cols === cols && this.term.rows === rows) return
    this.term.resize(cols, rows)
    if (!this.ended) this.proc.resize(cols, rows)
  }
  input(data) {
    if (this.ended || !data) return
    this.term.scrollToBottom()
    if (this.term.modes.applicationCursorKeysMode)
      data = data.replace(/^\x1b\[([ABCDHF])$/, '\x1bO$1')
    this.proc.write(data)
  }
  paint(fb, x, y, focused) {
    const { term } = this,
      b = term.buffer.active
    for (let r = 0; r < term.rows; r++) {
      const row = b.viewportY + r,
        line = b.getLine(row)
      if (!line) continue
      const cursor =
        focused && !this.hidden && !this.ended && row === b.baseY + b.cursorY
          ? Math.min(term.cols - 1, b.cursorX)
          : -1
      for (let i = 0; i < term.cols; i++) {
        const c = line.getCell(i)
        if (!c || !c.getWidth()) continue
        const text = c.isInvisible() ? ' ' : c.getChars() || ' '
        if (
          text === ' ' &&
          i !== cursor &&
          c.isBgDefault() &&
          !c.isInverse() &&
          !c.isUnderline()
        )
          continue
        const fg = ansi(c.getFgColor(), c.isFgRGB(), fgDefault)
        const back = ansi(c.getBgColor(), c.isBgRGB(), bgDefault)
        const attrs =
          (Boolean(c.isInverse()) !== (i === cursor) ? 32 : 0) |
          (c.isBold() ? 1 : 0) |
          (c.isDim() ? 2 : 0) |
          (c.isItalic() ? 4 : 0) |
          (c.isUnderline() ? 8 : 0) |
          (c.isStrikethrough() ? 128 : 0)
        fb.drawText(text, x + i, y + r, fg, back, attrs)
      }
    }
  }
}
