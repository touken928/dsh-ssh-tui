import width from 'string-width'
import { RGBA } from '@opentui/core'
import { clamp, tail, wrap } from './text.js'
import { History } from './history.js'

const userBackground = RGBA.fromHex('#e2e3e5')
const userText = RGBA.fromHex('#202124')
function userRow(fb, y, x, w, text) {
  fb.fillRect(x, y, w, 1, userBackground)
  fb.drawText(text, x + 1, y, userText, userBackground)
}

export function createChat(canvas, draw, focusChat) {
  const { box, hit, label, exitButton, fg, bg } = canvas
  const history = new History()
  let scroll = 0,
    preview = null,
    timer
  function hidePreview() {
    preview = null
  }
  function closePreview() {
    hidePreview()
    draw()
  }
  function add(text, kind) {
    history.add(text, kind)
    scroll = 0
    draw()
  }
  function paint({ left: L, right: W, bottom, host, root, focused }) {
    const R = W - L,
      fb = canvas.fb
    const viewing = preview !== null
    const title = viewing ? 'Preview' : 'Chat'
    box(L, 1, R, bottom, title, focused)
    const lineW = R - 4
    hit(L, 1, R, bottom - 1, focusChat)
    if (viewing) {
      label(L + 13, 1, ' ' + preview.name + ' ', R - 22, 1)
      exitButton(W, 1, closePreview)
    } else if (host) {
      label(
        L + 11,
        1,
        ' ' + host + ' ' + tail(root, Math.max(3, R - 17 - width(host))) + ' ',
        R - 14,
      )
    }
    if (viewing && preview.width !== lineW) {
      preview.rows = wrap(preview.text.replaceAll('\t', '    '), lineW)
      preview.width = lineW
    }
    const lines = viewing ? preview.rows : history.rows(lineW)
    const n = bottom - 2
    if (viewing) preview.offset = clamp(preview.offset, lines.length - n)
    else scroll = clamp(scroll, lines.length - n)
    const start = viewing
      ? preview.offset
      : Math.max(0, lines.length - n - scroll)
    for (let i = 0; i < n; i++) {
      const row = lines[i + start]
      if (typeof row === 'string') label(L + 2, 2 + i, row, lineW)
      else if (Array.isArray(row)) {
        let x = L + 2
        for (const { text, cells, attrs } of row) {
          if (x + cells > L + 2 + lineW) break
          if (cells) fb.drawText(text, x, 2 + i, fg, bg, attrs)
          x += cells
        }
      } else if (row) userRow(fb, 2 + i, L + 2, lineW, row.line)
    }
  }
  return {
    paint,
    closePreview,
    hidePreview,
    get viewing() {
      return preview !== null
    },
    showPreview({ text, name }) {
      preview = { text, name, offset: 0 }
    },
    scroll(step) {
      if (preview !== null) preview.offset += step
      else scroll -= step
    },
    log(text, user = false) {
      add(text, user ? 'user' : 'event')
    },
    answer(text) {
      add(text, 'answer')
    },
    stream(delta) {
      history.stream(delta)
      timer ??= setTimeout(() => {
        timer = null
        draw()
      }, 50)
    },
    finishStream() {
      history.finishStream()
    },
    clear() {
      history.clear()
      scroll = 0
    },
    dispose() {
      clearTimeout(timer)
    },
  }
}
