import width from 'string-width'
import { RGBA } from '@opentui/core'
import type { FilePreview } from '../types.ts'
import { Style, type Canvas } from './canvas.ts'
import { History, type MessageKind } from './history.ts'
import { clamp, tail, wrap } from './text.ts'

const USER_BG = RGBA.fromHex('#e2e3e5')
const USER_FG = RGBA.fromHex('#202124')
const STREAM_REDRAW_MS = 50

export interface ChatPaintProps {
  readonly left: number
  readonly right: number
  readonly bottom: number
  readonly host: string
  readonly root: string
  readonly focused: boolean
}

interface PreviewState {
  readonly name: string
  readonly text: string
  offset: number
  width: number
  rows: string[]
}

export class ChatPane {
  readonly #canvas: Canvas
  readonly #draw: () => void
  readonly #onFocus: () => void
  readonly #history = new History()
  #scroll = 0
  #preview: PreviewState | null = null
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(canvas: Canvas, draw: () => void, onFocus: () => void) {
    this.#canvas = canvas
    this.#draw = draw
    this.#onFocus = onFocus
  }

  get viewing(): boolean {
    return this.#preview !== null
  }

  showPreview({ name, text }: FilePreview): void {
    this.#preview = { name, text, offset: 0, width: -1, rows: [] }
  }

  hidePreview(): void {
    this.#preview = null
  }

  closePreview(): void {
    this.#preview = null
    this.#draw()
  }

  scroll(step: number): void {
    if (this.#preview) this.#preview.offset += step
    else this.#scroll -= step
  }

  log(text: string, user = false): void {
    this.#add(text, user ? 'user' : 'event')
  }

  answer(text: string): void {
    this.#add(text, 'answer')
  }

  stream(delta: string | null): void {
    this.#history.stream(delta)
    this.#timer ??= setTimeout(() => {
      this.#timer = null
      this.#draw()
    }, STREAM_REDRAW_MS)
  }

  finishStream(): void {
    this.#history.finishStream()
  }

  clear(): void {
    this.#history.clear()
    this.#scroll = 0
  }

  dispose(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
  }

  #add(text: string, kind: MessageKind): void {
    this.#history.add(text, kind)
    this.#scroll = 0
    this.#draw()
  }

  paint({ left, right, bottom, host, root, focused }: ChatPaintProps): void {
    const canvas = this.#canvas
    const fb = canvas.fb
    const w = right - left
    const lineW = w - 4
    const preview = this.#preview

    canvas.box(left, 1, w, bottom, preview ? 'Preview' : 'Chat', focused)
    canvas.hit(left, 1, w, bottom - 1, this.#onFocus)

    if (preview) {
      canvas.label(left + 13, 1, ` ${preview.name} `, w - 22, Style.BOLD)
      canvas.exitButton(right, 1, () => this.closePreview())
    } else if (host) {
      const clipped = tail(root, Math.max(3, w - 17 - width(host)))
      canvas.label(left + 11, 1, ` ${host} ${clipped} `, w - 14)
    }

    if (preview && preview.width !== lineW) {
      preview.rows = wrap(preview.text.replaceAll('\t', '    '), lineW)
      preview.width = lineW
    }

    const lines = preview ? preview.rows : this.#history.rows(lineW)
    const count = bottom - 2
    if (preview) preview.offset = clamp(preview.offset, lines.length - count)
    else this.#scroll = clamp(this.#scroll, lines.length - count)

    const start = preview
      ? preview.offset
      : Math.max(0, lines.length - count - this.#scroll)

    for (let i = 0; i < count; i++) {
      const row = lines[start + i]
      const y = 2 + i
      if (typeof row === 'string') {
        canvas.label(left + 2, y, row, lineW)
      } else if (Array.isArray(row)) {
        let x = left + 2
        for (const { text, cells, attrs } of row) {
          if (x + cells > left + 2 + lineW) break
          if (cells) fb.drawText(text, x, y, canvas.fg, canvas.bg, attrs)
          x += cells
        }
      } else if (row) {
        fb.fillRect(left + 2, y, lineW, 1, USER_BG)
        fb.drawText(row.line, left + 3, y, USER_FG, USER_BG)
      }
    }
  }
}
