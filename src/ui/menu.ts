import width from 'string-width'
import { Style, type Canvas } from './canvas.ts'

export type MenuIndex = 0 | 1

export interface MenuContext {
  readonly host: string
  readonly busy: boolean
  readonly loading: boolean
  readonly blocked: boolean
  readonly sidebar: boolean
  readonly termOpen: boolean
  readonly connectSsh: () => void
  readonly openFolder: () => void
  readonly toggleSidebar: () => void
  readonly toggleTerminal: () => void
  readonly clearHistory: () => void
  readonly quit: () => void
}

interface MenuItem {
  readonly title: string
  readonly shortcut: string
  readonly run: () => void
  readonly enabled: boolean
  readonly checked?: boolean
}

const MENUS: readonly { index: MenuIndex; x: number; title: string }[] = [
  { index: 0, x: 0, title: ' Workspace ▾ ' },
  { index: 1, x: 14, title: ' View ▾ ' },
]

export class MenuBar {
  readonly #canvas: Canvas
  readonly #draw: () => void
  #open: { index: MenuIndex; row: number } | null = null

  constructor(canvas: Canvas, draw: () => void) {
    this.#canvas = canvas
    this.#draw = draw
  }

  get active(): boolean {
    return this.#open !== null
  }

  open(index: MenuIndex = 0): void {
    this.#open = { index, row: 0 }
    this.#draw()
  }

  close(): void {
    this.#open = null
    this.#draw()
  }

  dismissSilently(): void {
    this.#open = null
  }

  #items(index: MenuIndex, ctx: MenuContext): readonly MenuItem[] {
    return index === 0
      ? [
          {
            title: 'Connect SSH',
            shortcut: 'F2',
            run: ctx.connectSsh,
            enabled: !ctx.busy,
          },
          {
            title: 'Open Folder',
            shortcut: 'F3',
            run: ctx.openFolder,
            enabled: Boolean(ctx.host) && !ctx.busy,
          },
        ]
      : [
          {
            title: 'Folder View',
            shortcut: 'Ctrl+B',
            run: ctx.toggleSidebar,
            enabled: true,
            checked: ctx.sidebar,
          },
          {
            title: 'Terminal',
            shortcut: 'Ctrl+`',
            run: ctx.toggleTerminal,
            enabled: Boolean(ctx.host),
            checked: ctx.termOpen,
          },
        ]
  }

  #choose(row: number, ctx: MenuContext): void {
    if (!this.#open) return
    const item = this.#items(this.#open.index, ctx)[row]
    if (!item?.enabled) return
    this.#open = null
    item.run()
  }

  handleKey(name: string | undefined, ctx: MenuContext): void {
    if (!this.#open) return
    if (name === 'escape' || name === 'f10') return this.close()
    if (name === 'left' || name === 'right' || name === 'tab') {
      return this.open(this.#open.index === 0 ? 1 : 0)
    }
    if (name === 'return' || name === 'space') {
      return this.#choose(this.#open.row, ctx)
    }
    if (name === 'up' || name === 'down') {
      this.#open.row = 1 - this.#open.row
      this.#draw()
    }
  }

  paint(w: number, h: number, ctx: MenuContext): void {
    const canvas = this.#canvas
    if (ctx.blocked) this.#open = null
    if (this.#open) {
      canvas.resetHits()
      canvas.hit(0, 0, w, h, () => this.close())
    }

    for (const { index, x, title } of MENUS) {
      const tw = width(title)
      canvas.label(
        x,
        0,
        title,
        tw,
        this.#open?.index === index ? Style.ACCENT : Style.BOLD,
      )
      if (!ctx.blocked) {
        canvas.hit(x, 0, tw, 1, () =>
          this.#open?.index === index ? this.close() : this.open(index),
        )
      }
    }

    if (ctx.host && !ctx.busy && !ctx.loading && !ctx.blocked) {
      canvas.button(w - 15, 0, ' Clear ', ctx.clearHistory)
    } else {
      canvas.label(w - 15, 0, ' Clear ', 7, Style.DIM)
    }
    canvas.button(w - 7, 0, ' Exit ', ctx.quit)

    if (!this.#open) return
    const x = this.#open.index === 0 ? 0 : 14
    canvas.box(x, 1, 28, 4, '')
    canvas.hit(x, 1, 28, 4, () => {})

    this.#items(this.#open.index, ctx).forEach((item, row) => {
      const text =
        (item.checked ? '✓ ' : '  ') +
        item.title.padEnd(15) +
        item.shortcut.padStart(7)
      const style = !item.enabled
        ? Style.DIM
        : row === this.#open?.row
          ? Style.ACCENT
          : Style.PLAIN
      canvas.label(x + 2, 2 + row, text, 24, style)
      canvas.hit(x + 1, 2 + row, 26, 1, () => this.#choose(row, ctx))
    })
  }
}
