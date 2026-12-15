import { browse } from '../ssh/files.js'
import { clamp, tail } from './text.js'
export function createPicker({ canvas, signal, open, draw }) {
  const { hit, button, label, box, exitButton } = canvas
  let host
  // Keep the dialog separate from chat focus, draft and active workspace.
  let dialog
  function showDialog(folder, target, root) {
    host = target
    dialog = {
      folder,
      value: folder ? root : '',
      dirs: [],
      items: [],
      size: 1,
      selected: -1,
      start: 0,
      error: '',
      path: '',
    }
    if (folder) listDirectory(root)
    else draw()
  }
  function dismiss() {
    if (!host || dialog.committing) return
    clearTimeout(dialog.timer)
    dialog.request?.abort()
    dialog = null
    draw()
  }
  async function listDirectory(path, suggest = false) {
    const d = dialog
    if (!d || d.committing || d.request) return
    clearTimeout(d.timer)
    d.suggest = suggest
    const request = (d.request = new AbortController())
    d.error = ''
    draw()
    try {
      const result = await browse(
        host,
        path,
        true,
        AbortSignal.any([signal, request.signal]),
      )
      if (d.request !== request || request.signal.aborted) return
      d.path = result.root
      if (!suggest) d.value = d.path === '/' ? '/' : d.path + '/'
      d.prefix = suggest ? path : d.value
      d.dirs = result.entries.filter((e) => e.dir)
      d.selected = -1
      d.start = 0
    } catch (e) {
      if (!request.signal.aborted) d.error = e.message
    } finally {
      if (d.request === request && dialog === d) {
        d.request = null
        draw()
      }
    }
  }
  async function confirmDialog() {
    const d = dialog
    if (!d || d.committing || (d.request && !d.suggest)) return
    clearTimeout(d.timer)
    d.request?.abort()
    d.suggest = false
    const value = d.folder ? d.value : d.value.trim()
    if (!value) {
      d.error = d.folder ? 'Enter an absolute path' : 'Enter an SSH host'
      draw()
      return
    }
    const request = (d.request = new AbortController())
    d.error = ''
    draw()
    try {
      const h = d.folder ? host : value
      const result = await browse(
        h,
        d.folder ? value : '.',
        true,
        AbortSignal.any([signal, request.signal]),
      )
      if (request.signal.aborted || dialog !== d) return
      d.committing = true
      await open(h, result, true)
      dialog = null
    } catch (e) {
      if (!request.signal.aborted) d.error = e.message
    } finally {
      d.request = null
      d.committing = false
      draw()
    }
  }
  function parentDirectory() {
    const p = dialog.path
    if (p && p !== '/') listDirectory(p.slice(0, p.lastIndexOf('/')) || '/')
  }
  function dialogKey(str, key) {
    const d = dialog,
      k = key.name
    if (k === 'escape') return dismiss()
    if (d.committing) return
    if (d.request) {
      if (k === 'return' && d.suggest) return confirmDialog()
      if (
        k !== 'backspace' &&
        !(key.ctrl && k === 'u') &&
        (!str || key.ctrl || key.meta || /[\x00-\x1f\x7f]/.test(str))
      )
        return
      d.request.abort()
      d.request = null
    }
    if (d.folder) {
      if (k === 'left' || (key.ctrl && k === 'h')) return parentDirectory()
      if (['down', 'up', 'pageup', 'pagedown', 'tab'].includes(k)) {
        const step = {
          down: 1,
          up: -1,
          pageup: -d.size,
          pagedown: d.size,
          tab: key.shift ? -1 : 1,
        }[k]
        d.selected = Math.max(
          -1,
          Math.min(d.items.length - 1, d.selected + step),
        )
        d.start = Math.max(
          0,
          Math.min(d.selected, Math.max(d.start, d.selected - d.size + 1)),
        )
        draw()
        return
      }
      if (k === 'right' || (k === 'return' && d.selected >= 0)) {
        const item = d.items[d.selected]
        return listDirectory(item?.path || d.value)
      }
    }
    if (k === 'return') return confirmDialog()
    if (k === 'backspace') d.value = Array.from(d.value).slice(0, -1).join('')
    else if (key.ctrl && k === 'u') d.value = ''
    else if (str && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(str))
      d.value += str
    else return
    d.start = 0
    d.selected = -1
    d.error = ''
    clearTimeout(d.timer)
    if (d.folder && d.value.startsWith('/')) {
      const base = d.value.slice(0, d.value.lastIndexOf('/') + 1)
      if (base !== d.prefix)
        d.timer = setTimeout(() => {
          if (dialog === d) listDirectory(base, true)
        }, 220)
    }

    draw()
  }
  function dialogFrame(W, H) {
    const d = dialog
    canvas.resetHits()
    const w = Math.min(W - 6, d.folder ? 64 : 52)
    d.size = d.folder ? Math.min(8, H - 9) : 0
    const h = d.folder ? 8 + d.size : 6,
      x = Math.floor((W - w) / 2),
      y = Math.floor((H - h) / 2)
    const left = x + 2

    box(x, y, w, h, d.folder ? 'Open Folder' : 'Connect SSH', true)
    if (host) exitButton(x + w, y, dismiss)
    label(left, y + 1, d.folder ? '● ' + host : 'SSH alias or user@host', w - 4)
    const fieldW = w - (d.folder ? 12 : 4)
    label(
      left,
      y + 2,
      ' › ' + tail(d.value + (d.selected < 0 ? '▏' : ''), fieldW - 3),
      fieldW,
      1,
    )
    hit(left, y + 2, fieldW, 1, () => {
      d.selected = -1
      draw()
    })
    if (d.folder) {
      button(x + w - 9, y + 2, '  Go   ', () => listDirectory(d.value))
      const prefix = d.value.slice(0, d.value.lastIndexOf('/') + 1)
      const query = d.value.slice(prefix.length)
      d.items =
        prefix !== d.prefix
          ? []
          : query
            ? d.dirs.filter((e) =>
                e.name.toLowerCase().startsWith(query.toLowerCase()),
              )
            : d.dirs
      d.start = clamp(d.start, d.items.length - d.size)
      button(left, y + 3, ' ↑ Up ', parentDirectory)

      for (let i = 0; i < d.size; i++) {
        const j = d.start + i,
          item = d.items[j],
          ty = y + 4 + i
        if (!item) {
          if (!i && !d.request)
            label(
              left,
              ty,
              query ? 'No matching folders' : 'No subfolders',
              w - 4,
            )
          break
        }
        label(
          left,
          ty,
          '  ▸ ' + item.name + '/',
          w - 4,
          j === d.selected ? 9 : 0,
        )
        hit(left, ty, w - 4, 1, () => listDirectory(item.path))
      }
    }
    if (d.error || d.request)
      label(left, y + h - 3, d.error || 'Connecting…', w - 4, 1)
    button(
      x + w - 14,
      y + h - 2,
      d.folder ? '   Open     ' : '  Connect   ',
      confirmDialog,
      true,
    )
  }
  return {
    get active() {
      return !!dialog
    },
    show: showDialog,
    key: dialogKey,
    paint: dialogFrame,
    scroll(step) {
      dialog.start += step
      dialog.selected = -1
    },
    dispose() {
      clearTimeout(dialog?.timer)
      dialog?.request?.abort()
      dialog = null
    },
  }
}
