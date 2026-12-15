import width from 'string-width'
import { clamp } from './text.js'

const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Draft offsets refer to the original string. Visual wraps never enter the message.
export class Composer {
  text = ''
  cursor = 0
  top = 0
  rows = []
  follow = true

  move(pos, goal) {
    this.cursor = clamp(pos, this.text.length)
    this.goal = goal
    this.follow = true
  }
  insert(s, start = this.cursor, end = this.cursor) {
    this.text = this.text.slice(0, start) + s + this.text.slice(end)
    this.move(start + s.length)
  }
  clear() {
    this.insert('', 0, this.text.length)
    this.top = 0
  }
  reflow(cols) {
    const rows = []
    let row
    function begin(start) {
      row = {
        start,
        display: '',
        cells: 0,
        stops: [{ pos: start, col: 0, index: 0 }],
      }
      rows.push(row)
    }
    begin(0)
    for (const { segment, index } of segments.segment(this.text)) {
      if (segment === '\n') {
        begin(index + 1)
        continue
      }
      const ch = segment === '\t' ? '    ' : segment
      const size = width(ch)
      if (row.cells + size > cols) begin(index)
      row.display += ch
      row.cells += size
      row.stops.push({
        pos: index + segment.length,
        col: row.cells,
        index: row.display.length,
      })
    }
    this.rows = rows
    this.cols = cols
    this.rendered = this.text
    this.follow = true
  }
  layout(cols, limit) {
    if (this.cols !== cols || this.rendered !== this.text) this.reflow(cols)
    this.height = Math.min(limit, this.rows.length)
    this.line = this.rows.findLastIndex((r) => r.start <= this.cursor)
    const row = this.rows[this.line]
    this.stop = row.stops.findLastIndex((s) => s.pos <= this.cursor)
    if (this.limit !== limit || this.follow) {
      this.top = Math.min(
        this.line,
        Math.max(this.top, this.line - this.height + 1),
      )
      this.follow = false
    }
    this.limit = limit
    this.scroll(0)
    return this.height
  }
  scroll(delta) {
    this.top = clamp(this.top + delta, this.rows.length - this.height)
  }
  visible(typing) {
    return this.rows.slice(this.top, this.top + this.height).map((row, i) => {
      if (!typing || this.top + i !== this.line) return row.display
      const index = row.stops[this.stop].index
      return row.display.slice(0, index) + '▏' + row.display.slice(index)
    })
  }
  place(line, col, goal) {
    const row = this.rows[clamp(line, this.rows.length - 1)]
    const stop = row.stops.findLast((s) => s.col <= col) ?? row.stops[0]
    this.move(stop.pos, goal)
  }
  edit(key, str) {
    const k = key.name,
      row = this.rows[this.line]
    const here = row.stops[this.stop]
    const before = row.stops[this.stop - 1]?.pos ?? this.cursor - 1
    const after = row.stops[this.stop + 1]?.pos ?? this.cursor + 1
    if (
      k === 'linefeed' ||
      (key.ctrl && k === 'j') ||
      (k === 'return' && (key.shift || key.meta))
    )
      this.insert('\n')
    else if (k === 'left') {
      const prev = this.rows[this.line - 1]
      this.move(
        !this.stop && prev?.stops.at(-1).pos === this.cursor
          ? prev.stops.at(-2).pos
          : before,
      )
    } else if (k === 'right') this.move(after)
    else if (k === 'home') this.move(key.ctrl ? 0 : row.start)
    else if (k === 'end')
      this.move(key.ctrl ? this.text.length : row.stops.at(-1).pos)
    else if (['up', 'down', 'pageup', 'pagedown'].includes(k)) {
      const goal = this.goal ?? here.col
      const step = {
        up: -1,
        down: 1,
        pageup: -this.height,
        pagedown: this.height,
      }[k]
      this.place(this.line + step, goal, goal)
    } else if (k === 'backspace' && this.cursor) {
      const end = this.cursor
      this.edit({ name: 'left' })
      this.insert('', this.cursor, end)
    } else if (k === 'delete') this.insert('', this.cursor, after)
    else if (key.ctrl && k === 'u') this.clear()
    else if (str && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(str))
      this.insert(str)
  }
}
