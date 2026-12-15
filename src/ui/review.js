import { fits } from './layout.js'
import width from 'string-width'
import { RGBA } from '@opentui/core'
import { clamp, clean, wrap } from './text.js'
const ink = RGBA.fromHex('#f6f7fa')
const slate = RGBA.fromHex('#393b40')
const added = RGBA.fromHex('#96e2ba')
const removed = RGBA.fromHex('#ffaaaa')
function reviewRows({ name, args, root, host }, cols, showHost) {
  const rows = []
  function section(tag, value, shade = ink) {
    const code = tag.length === 1
    for (const source of value.split('\n')) {
      const parts = wrap(source, cols - (code ? 5 : 9))
      for (const [i, line] of parts.entries()) {
        rows.push({ prefix: i === 0 ? tag : code ? '↳' : '', line, shade })
      }
    }
  }
  if (showHost) section('Host', host)
  section('Folder', root)
  if (name !== 'bash') section('File', args.path)
  if (name === 'read') {
    const { offset = 1, limit = 2000 } = args
    section('Lines', offset + ' – ' + (offset + limit - 1))
  } else {
    const content = (s) => s.replaceAll('\t', '→   ').replaceAll('\r', '␍')
    rows.push(null)
    if (name === 'bash') section('$', content(args.command))
    if (name === 'edit') {
      section('−', content(args.oldText), removed)
      section('+', content(args.newText), added)
    }
    if (name === 'write') section('+', content(args.content), added)
  }
  return rows
}

export function createReview({ canvas, renderer, draw, stop }) {
  const { label, button, box, hit, bg } = canvas
  let pending,
    closed = false
  function reviewFrame(W, H, stopY, busy) {
    canvas.resetHits()
    const fb = canvas.fb
    const { request } = pending
    const { name, host } = request
    const title = {
      read: 'Read file',
      write: 'Create or overwrite file',
      edit: 'Replace text',
      bash: 'Run command',
    }[name]
    const w = Math.min(W - 6, 84),
      x = Math.floor((W - w) / 2),
      cols = w - 6
    const hostInBody = width(host) + width(title) + 8 > cols
    if (pending.width !== w) {
      pending.rows = reviewRows(request, cols, hostInBody)
      pending.width = w
    }
    const rows = pending.rows
    const count = Math.min(H - 11, Math.max(3, rows.length))
    const h = count + 7,
      y = Math.floor((H - h) / 2)
    const left = x + 3
    pending.page = count
    pending.top = clamp(pending.top, rows.length - count)
    fb.fillRect(x, y, w, h, bg)
    box(x, y, w, h, 'Review')
    label(left, y + 1, title, cols - 18, 1)
    const target = hostInBody ? 'SSH' : 'SSH · ' + host
    const targetW = Math.min(width(target), cols - width(title) - 2)
    label(x + w - 3 - targetW, y + 1, target, targetW)
    for (let i = 0; i < count; i++) {
      const row = rows[pending.top + i]
      if (!row) continue
      const ty = y + 3 + i
      if (row.prefix.length > 1) {
        label(left, ty, row.prefix, 7, 1)
        label(left + 8, ty, row.line, cols - 8)
      } else if (!row.prefix) {
        label(left + 8, ty, row.line, cols - 8)
      } else {
        fb.fillRect(left, ty, cols, 1, slate)
        fb.drawText(row.prefix, left + 1, ty, row.shade, slate, 1)
        fb.drawText(row.line, left + 4, ty, row.shade, slate)
      }
    }
    if (rows.length > count)
      label(
        left,
        y + h - 2,
        pending.top + 1 + '–' + (pending.top + count) + ' / ' + rows.length,
        cols - 36,
      )
    const allow = '  Enter  Allow once  ',
      deny = '  Esc  Deny  '
    const right = x + w - 3
    const ay = y + h - 2
    if (busy) {
      if (stopY < y + h && W - 10 < x + w) button(x + w - 9, y, ' Stop ', stop)
      else hit(W - 10, stopY, 8, 1, stop)
    }
    button(right - allow.length - deny.length - 2, ay, deny, () =>
      pending.finish(false),
    )
    fb.drawText(allow, right - allow.length, ay, ink, slate, 1)
    hit(right - allow.length, ay, allow.length, 1, () => approve())
  }

  function approve() {
    pending.finish(fits(renderer))
  }
  function handleKey(key) {
    const k = key.name

    const allow = k === 'return' && !key.shift && !key.ctrl && !key.meta
    if (allow && (key.repeated || key.eventType === 'repeat')) return
    if (allow || k === 'n' || k === 'escape') {
      if (allow) approve()
      else pending.finish(false)
    } else {
      const page = pending.page || 1
      const steps = {
        up: -1,
        down: 1,
        pageup: -page,
        pagedown: page,
        home: -Infinity,
        end: Infinity,
      }
      if (Object.hasOwn(steps, k)) {
        pending.top += steps[k]
        draw()
      }
    }
  }

  return {
    get active() {
      return !!pending
    },
    key: handleKey,
    paint: reviewFrame,
    scroll(step) {
      pending.top += step
    },
    dispose() {
      closed = true
      pending?.finish(false)
    },
    confirm(request, abort) {
      const command = request.name === 'bash' ? request.args.command : ''
      if (
        pending ||
        abort.aborted ||
        closed ||
        clean(command.replaceAll('\t', ' ')) !== command
      )
        return Promise.resolve(false)
      return new Promise((resolve) => {
        function cancel() {
          finish(false)
        }
        function finish(ok) {
          abort.removeEventListener('abort', cancel)
          pending = null
          resolve(ok)
          draw()
        }
        pending = { request, finish, top: 0 }
        abort.addEventListener('abort', cancel, { once: true })
        draw()
      })
    },
  }
}
