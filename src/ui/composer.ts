import width from 'string-width'
import { clamp, graphemes, isPrintable, type KeyInput } from './text.ts'

export interface CursorStop {
  readonly pos: number
  readonly col: number
  readonly index: number
}

export interface ComposerRow {
  readonly start: number
  display: string
  cells: number
  readonly stops: CursorStop[]
}

// Draft offsets refer to the original string. Visual wraps never enter the message.
export class Composer {
  text = ''
  cursor = 0
  top = 0
  height = 1
  line = 0
  stop = 0
  rows: ComposerRow[] = []
  #cols = -1
  #limit = -1
  #rendered: string | undefined
  #goal: number | undefined
  #follow = true

  move(pos: number, goal?: number): void {
    this.cursor = clamp(pos, this.text.length)
    this.#goal = goal
    this.#follow = true
  }

  insert(s: string, start = this.cursor, end = this.cursor): void {
    this.text = this.text.slice(0, start) + s + this.text.slice(end)
    this.move(start + s.length)
  }

  clear(): void {
    this.insert('', 0, this.text.length)
    this.top = 0
  }

  #reflow(cols: number): void {
    const rows: ComposerRow[] = []
    const begin = (start: number): ComposerRow => {
      const next: ComposerRow = {
        start,
        display: '',
        cells: 0,
        stops: [{ pos: start, col: 0, index: 0 }],
      }
      rows.push(next)
      return next
    }
    let row = begin(0)
    for (const { segment, index } of graphemes(this.text)) {
      if (segment === '\n') {
        row = begin(index + 1)
        continue
      }
      const ch = segment === '\t' ? '    ' : segment
      const size = width(ch)
      if (row.cells + size > cols) row = begin(index)
      row.display += ch
      row.cells += size
      row.stops.push({
        pos: index + segment.length,
        col: row.cells,
        index: row.display.length,
      })
    }
    this.rows = rows
    this.#cols = cols
    this.#rendered = this.text
    this.#follow = true
  }

  layout(cols: number, limit: number): number {
    if (this.#cols !== cols || this.#rendered !== this.text) this.#reflow(cols)
    this.height = Math.min(limit, this.rows.length)
    this.line = Math.max(
      0,
      this.rows.findLastIndex((r) => r.start <= this.cursor),
    )
    const row = this.rows[this.line]
    this.stop = row
      ? Math.max(
          0,
          row.stops.findLastIndex((s) => s.pos <= this.cursor),
        )
      : 0
    if (this.#limit !== limit || this.#follow) {
      this.top = Math.min(
        this.line,
        Math.max(this.top, this.line - this.height + 1),
      )
      this.#follow = false
    }
    this.#limit = limit
    this.scroll(0)
    return this.height
  }

  scroll(delta: number): void {
    this.top = clamp(this.top + delta, this.rows.length - this.height)
  }

  visible(typing: boolean): string[] {
    return this.rows.slice(this.top, this.top + this.height).map((row, i) => {
      if (!typing || this.top + i !== this.line) return row.display
      const index = row.stops[this.stop]?.index ?? 0
      return row.display.slice(0, index) + '▏' + row.display.slice(index)
    })
  }

  place(line: number, col: number, goal?: number): void {
    const row = this.rows[clamp(line, this.rows.length - 1)]
    if (!row) return
    const stop = row.stops.findLast((s) => s.col <= col) ?? row.stops[0]
    if (stop) this.move(stop.pos, goal)
  }

  edit(key: KeyInput, str?: string): void {
    const k = key.name
    const row = this.rows[this.line]
    if (!row) return
    const here = row.stops[this.stop]
    const before = row.stops[this.stop - 1]?.pos ?? this.cursor - 1
    const after = row.stops[this.stop + 1]?.pos ?? this.cursor + 1

    if (
      k === 'linefeed' ||
      (key.ctrl && k === 'j') ||
      (k === 'return' && (key.shift || key.meta))
    ) {
      this.insert('\n')
    } else if (k === 'left') {
      const prev = this.rows[this.line - 1]
      const prevLast = prev?.stops.at(-1)
      const prevBefore = prev?.stops.at(-2)
      this.move(
        !this.stop && prevLast?.pos === this.cursor && prevBefore
          ? prevBefore.pos
          : before,
      )
    } else if (k === 'right') {
      this.move(after)
    } else if (k === 'home') {
      this.move(key.ctrl ? 0 : row.start)
    } else if (k === 'end') {
      this.move(key.ctrl ? this.text.length : (row.stops.at(-1)?.pos ?? 0))
    } else if (
      k === 'up' ||
      k === 'down' ||
      k === 'pageup' ||
      k === 'pagedown'
    ) {
      const goal = this.#goal ?? here?.col ?? 0
      const step =
        k === 'up'
          ? -1
          : k === 'down'
            ? 1
            : k === 'pageup'
              ? -this.height
              : this.height
      this.place(this.line + step, goal, goal)
    } else if (k === 'backspace' && this.cursor) {
      const end = this.cursor
      this.edit({ name: 'left' })
      this.insert('', this.cursor, end)
    } else if (k === 'delete') {
      this.insert('', this.cursor, after)
    } else if (key.ctrl && k === 'u') {
      this.clear()
    } else if (isPrintable(str, key)) {
      this.insert(str)
    }
  }
}
