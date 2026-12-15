import width from 'string-width'
import { RGBA } from '@opentui/core'
import { clean, wrap } from './text.js'
export function createCanvas() {
  const fg = RGBA.defaultForeground(),
    bg = RGBA.defaultBackground()
  const hits = []
  let fb
  const exitLabel = ' exit '
  const exitLeft = (right) => right - exitLabel.length - 2
  function exitButton(right, y, action) {
    button(exitLeft(right), y, exitLabel, action)
  }
  const hit = (x, y, w, h, action) => hits.push({ x, y, w, h, action })
  function label(x, y, s, max, attributes = 0) {
    if (max <= 0) return
    const line = clean(s).split('\n')[0]
    const shown =
      width(line) > max ? wrap(line, Math.max(1, max - 1))[0] + '…' : line
    fb.drawText(shown, x, y, fg, bg, attributes)
  }
  function button(x, y, text, fn, active = false) {
    const w = width(text)
    label(x, y, text, w, active ? 9 : 1)
    hit(x, y, w, 1, fn)
  }
  function box(x, y, w, h, title, focused = false) {
    fb.drawBox({
      x,
      y,
      width: w,
      height: h,
      border: true,
      borderStyle: 'rounded',
      borderColor: fg,
      backgroundColor: bg,
      shouldFill: true,
    })
    if (title) label(x + 2, y, ' ' + title + ' ', w - 4, focused ? 9 : 1)
  }
  return {
    hit,
    label,
    button,
    box,
    exitButton,
    fg,
    bg,
    get fb() {
      return fb
    },
    begin(buffer) {
      fb = buffer
      hits.length = 0
      fb.clear(bg)
    },
    resetHits() {
      hits.length = 0
    },
    actionAt(x, y) {
      return hits.findLast(
        (a) => x >= a.x && x < a.x + a.w && y >= a.y && y < a.y + a.h,
      )?.action
    },
  }
}
