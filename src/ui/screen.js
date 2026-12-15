import { measure, fits, minWidth, minHeight } from './layout.js'
import { createTree } from './tree.js'
import { createChat } from './chat.js'
import { createCanvas } from './canvas.js'
import { createPicker } from './picker.js'
import { createReview } from './review.js'
import { Composer } from './composer.js'
import { createCliRenderer, FrameBufferRenderable, RGBA } from '@opentui/core'
import { RemoteTerminal } from './terminal.js'
import width from 'string-width'
import { browse } from '../ssh/files.js'
export async function screen(signal, connect, send, exit, provided) {
  const renderer =
    provided ??
    (await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      enableMouseMovement: true,
      consoleMode: 'console-overlay',
      openConsoleOnError: false,
      backgroundColor: RGBA.defaultBackground(),
      useKittyKeyboard: null,
    }))
  const composer = new Composer()
  let host = '',
    root = '',
    mode = 'tree'
  let busy = null,
    animation,
    dots = 0,
    loading = false,
    closed = false
  let layout
  const canvas = createCanvas()
  const { hit, label, button, box } = canvas
  const tree = createTree(canvas, signal, () => {
    termFocus = false
    mode = 'tree'
    press('return')
  })
  const chat = createChat(canvas, draw, focusChat)
  const { log } = chat
  const picker = createPicker({ canvas, signal, open, draw })
  const review = createReview({ canvas, renderer, draw, stop })
  let sidebar = true,
    termOpen = false,
    terminal,
    termFocus = false,
    sidebarWidth,
    terminalHeight,
    dragging
  function drag(e) {
    if (!dragging || picker.active || review.active || closed) return
    if (dragging === 'width')
      sidebarWidth = Math.max(14, Math.min(renderer.width - 36, e.x))
    else
      terminalHeight = Math.max(
        4,
        Math.min(renderer.height - 9, renderer.height - e.y),
      )
    draw()
  }
  function endDrag(e) {
    drag(e)
    dragging = null
  }
  const createSurface = () =>
    new FrameBufferRenderable(renderer, {
      id: 'remote-workspace',
      width: renderer.width,
      height: renderer.height,
      onMouseDown: (e) => {
        if (e.button !== 0) return
        dragging = null
        if (
          !picker.active &&
          !menu &&
          e.y > 0 &&
          !review.active &&
          layout &&
          fits(renderer)
        ) {
          if (sidebar && e.x === layout.left && e.y < renderer.height) {
            dragging = 'width'
            return
          }
          if (
            termOpen &&
            e.y === layout.termY &&
            e.x > layout.left &&
            e.x < renderer.width - 1
          ) {
            dragging = 'height'
            return
          }
        }
        mouse(e.x, e.y)
      },
      onMouseDrag: drag,
      onMouseDragEnd: endDrag,
      onMouseUp: endDrag,
      onMouseScroll: (e) =>
        mouse(e.x, e.y, e.scroll?.direction === 'up' ? -3 : 3),
    })
  let surface = createSurface()
  renderer.root.add(surface)
  function mouse(x, y, step = 0) {
    if (closed) return
    if (!fits(renderer)) {
      if (!step && canvas.actionAt(x, y) === quit) quit()
      return
    }
    const action = canvas.actionAt(x, y)
    if (step) {
      if (menu) return
      if (review.active) review.scroll(step)
      else if (picker.active) {
        picker.scroll(step)
      } else if (termOpen && y >= layout.termY) {
        terminal?.term.scrollLines(step)
      } else if (sidebar && x < layout.left) tree.scroll(step)
      else if (y > layout.inputTop && y < layout.inputEnd) composer.scroll(step)
      else chat.scroll(step)
      draw()
    } else if (!loading || review.active || action === stop || action === quit)
      action?.(x)
  }
  async function quit() {
    if (closed) return
    await close()
    exit()
  }
  async function clearHistory() {
    if (!host || busy || loading || picker.active || review.active || closed)
      return
    menu = null
    loading = true
    draw()
    try {
      await connect({ host, root })
      chat.clear()
    } catch (e) {
      log('Error · ' + e.message)
    } finally {
      loading = false
      draw()
    }
  }
  function stop() {
    busy?.abort()
    draw()
  }
  let menu = null
  function menuItems() {
    return menu.index === 0
      ? [
          ['Connect SSH', 'F2', () => press('f2'), !busy],
          ['Open Folder', 'F3', () => press('f3'), !!host && !busy],
        ]
      : [
          ['Folder View', 'Ctrl+B', toggleSide, true, sidebar],
          ['Terminal', 'Ctrl+`', toggleTerm, !!host, termOpen],
        ]
  }
  function setMenu(index) {
    menu = index === null ? null : { index, row: 0 }
    draw()
  }
  function chooseMenu(row) {
    const [, , run, enabled] = menuItems()[row]
    if (!enabled) return
    menu = null
    run()
  }
  function menuKey(k) {
    if (k === 'escape' || k === 'f10') return setMenu(null)
    if (k === 'left' || k === 'right' || k === 'tab')
      return setMenu(1 - menu.index)
    if (k === 'return' || k === 'space') return chooseMenu(menu.row)
    if (k === 'up' || k === 'down') {
      menu.row = 1 - menu.row
      draw()
    }
  }
  function toolbar(W, H) {
    if (picker.active || review.active) menu = null
    if (menu) {
      canvas.resetHits()
      hit(0, 0, W, H, () => setMenu(null))
    }
    for (const [index, x, title] of [
      [0, 0, ' Workspace ▾ '],
      [1, 14, ' View ▾ '],
    ]) {
      label(x, 0, title, width(title), menu?.index === index ? 9 : 1)
      if (!picker.active && !review.active)
        hit(x, 0, width(title), 1, () =>
          setMenu(menu?.index === index ? null : index),
        )
    }
    if (host && !busy && !loading && !picker.active && !review.active)
      button(W - 15, 0, ' Clear ', clearHistory)
    else label(W - 15, 0, ' Clear ', 7, 2)
    button(W - 7, 0, ' Exit ', quit)
    if (!menu) return
    const x = menu.index === 0 ? 0 : 14
    box(x, 1, 28, 4, '')
    hit(x, 1, 28, 4, () => {})
    menuItems().forEach(([title, key, , enabled, checked], i) => {
      const text = (checked ? '✓ ' : '  ') + title.padEnd(15) + key.padStart(7)
      label(x + 2, 2 + i, text, 24, !enabled ? 2 : i === menu.row ? 9 : 0)
      hit(x + 1, 2 + i, 26, 1, () => chooseMenu(i))
    })
  }
  function stopTerm() {
    terminal?.dispose()
    terminal = null
    termFocus = termOpen = false
  }
  function toggleTerm() {
    if (!host || review.active || picker.active) return
    dragging = null
    termOpen = !termOpen
    termFocus = termOpen
    if (termOpen && terminal?.ended) {
      terminal.dispose()
      terminal = null
    }
    draw()
  }
  function toggleSide() {
    dragging = null
    sidebar = !sidebar
    if (!sidebar && mode === 'tree') {
      mode = 'chat'
    }
    draw()
  }
  function focusChat() {
    if (!host || review.active || loading) return
    termFocus = false
    mode = 'chat'
    draw()
  }
  function paintInput({
    left: L,
    cols: R,
    inputTop: bottom,
    inputRows,
    inputEnd,
  }) {
    const W = renderer.width
    const typing =
      mode === 'chat' && !termFocus && !picker.active && !review.active
    box(L, bottom, R, inputRows + 2, busy ? '.'.repeat(dots) : '', typing)
    hit(L, bottom, R, inputRows + 2, focusChat)
    const visible = composer.visible(typing)
    for (let i = 0; i < inputRows; i++) {
      const y = bottom + i + 1
      label(L + 2, y, visible[i], R - 13, typing ? 1 : 0)
      hit(L + 1, y, R - 2, 1, (x) => {
        if (!host || review.active || loading) return
        composer.place(composer.top + i, x - L - 2)
        focusChat()
      })
    }
    if (composer.rows.length > inputRows) {
      const thumb = Math.round(
        ((inputRows - 1) * composer.top) / (composer.rows.length - inputRows),
      )
      label(W - 11, bottom + thumb + 1, '┃', 1)
    }
    button(
      W - 10,
      inputEnd - 1,
      busy ? '  Stop  ' : '  Send  ',
      busy
        ? stop
        : () => {
            if (host && !busy && !review.active) {
              focusChat()
              press('return')
            }
          },
      !!host && !busy?.signal.aborted,
    )
  }
  async function submit() {
    if (busy) return
    chat.hidePreview()
    const text = composer.text
    composer.clear()
    busy = new AbortController()
    dots = 1
    animation = setInterval(() => {
      dots = (dots % 3) + 1
      draw()
    }, 350)
    log(text, true)
    try {
      await send(text, busy.signal)
    } finally {
      clearInterval(animation)
      busy = null
      chat.finishStream()
    }
  }
  function draw() {
    if (closed) return
    const W = renderer.width,
      H = renderer.height
    const fb = surface.frameBuffer
    canvas.begin(fb)
    surface.requestRender()
    if (!fits(renderer)) {
      if (W >= 7) button(W - 7, 0, ' Exit ', quit)
      if (H > 1)
        label(1, 1, `Resize terminal to ${minWidth} × ${minHeight}`, W - 2)
      return
    }
    layout = measure(
      renderer,
      { sidebar, sidebarWidth, termOpen, terminalHeight },
      composer,
    )
    const {
      left: L,
      cols: R,
      termRows: th,
      termY: ty,
      inputTop: bottom,
      inputEnd,
    } = layout
    if (sidebar) tree.paint(L, H, mode === 'tree' && !termFocus)
    chat.paint({
      left: L,
      right: W,
      bottom,
      host,
      root,
      focused: mode === 'chat' && !termFocus,
    })
    paintInput(layout)
    if (th) {
      const cols = R - 4,
        lines = th - 2
      if (!terminal) {
        try {
          terminal = new RemoteTerminal(host, root, cols, lines, () => {
            if (termOpen) draw()
          })
        } catch (e) {
          stopTerm()
          log('Terminal failed to start · ' + e.message)
          return
        }
      }
      terminal.resize(cols, lines)
      box(
        L,
        ty,
        R,
        th,
        terminal.ended ? 'Terminal · Enter to retry' : 'Terminal',
        termFocus,
      )
      if (!review.active) {
        hit(L + 1, ty + 1, R - 2, th - 2, () => {
          termFocus = true
          draw()
        })
      }
      terminal.paint(
        fb,
        L + 2,
        ty + 1,
        termFocus && !review.active && !picker.active,
      )
    }
    if (sidebar) {
      label(L, 1, '┬', 1)
      label(L, H - 1, '┴', 1)
    }
    for (const y of termOpen ? [bottom, ty] : [bottom]) {
      label(L, y, '├', 1)
      label(W - 1, y, '┤', 1)
    }
    if (review.active) review.paint(W, H, inputEnd - 1, !!busy)
    else if (picker.active) picker.paint(W, H)
    toolbar(W, H)
  }
  function press(name) {
    return keypress('', { name })
  }
  async function open(h, result, reset) {
    if (reset) {
      await connect({ host: h, root: result.root })
      stopTerm()
      chat.clear()
    }
    host = h
    root = result.root
    tree.reset(result.entries)
    chat.hidePreview()
    if (reset) {
      mode = sidebar ? 'tree' : 'chat'
      composer.clear()
    }
  }
  async function keypress(str, key = {}) {
    const k = key.name
    if (closed) return
    if (key.ctrl && k === 'q') return quit()
    if (menu) return menuKey(k)
    if (k === 'f10' && !review.active && !picker.active && !loading)
      return setMenu(0)
    if (!picker.active && !review.active) {
      if (key.ctrl && k === 'b') return toggleSide()
      if (
        (key.ctrl && ['`', 'space'].includes(k)) ||
        str === '\x00' ||
        k === 'f4'
      )
        return toggleTerm()
      if (termFocus && terminal && !['f2', 'f3', 'f5'].includes(k)) {
        if (terminal.ended && k === 'return') {
          stopTerm()
          toggleTerm()
          return
        }
        if (key.shift && ['pageup', 'pagedown'].includes(k)) {
          terminal.term.scrollPages(k === 'pageup' ? -1 : 1)
          draw()
          return
        }
        terminal.input(key.raw || str)
        draw()
        return
      }
    }
    if (key.ctrl && k === 'c') return
    if (review.active) return review.key(key)
    if (picker.active) return picker.key(str, key)
    if (k === 'pageup' || k === 'pagedown') {
      if (mode === 'chat' && composer.rows.length > composer.height) {
        composer.edit(key, str)
        draw()
        return
      }
      const step = k === 'pageup' ? 6 : -6
      chat.scroll(-step)
      draw()
      return
    }
    if (loading || closed) return
    async function load(fn) {
      loading = true
      draw()
      try {
        await fn()
      } finally {
        loading = false
      }
    }
    try {
      if (k === 'escape' && chat.viewing) return chat.closePreview()
      if (k === 'f2' || (k === 'f3' && host)) {
        if (busy) return
        return picker.show(k === 'f3', host, root)
      } else if (!host) return
      else if (k === 'f5')
        await load(async () =>
          open(host, await browse(host, root, true, signal), false),
        )
      else if ((k === 'tab' || k === 'escape') && host) {
        if (!sidebar) return focusChat()
        if (mode === 'chat') {
          mode = 'tree'
        } else {
          mode = 'chat'
        }
      } else if (mode === 'tree') {
        if (k === 'up' || k === 'down') tree.move(k === 'up' ? -1 : 1)
        if (['return', 'left', 'right'].includes(k))
          await load(async () => {
            const file = await tree.select(k, host)
            if (file) chat.showPreview(file)
          })
        tree.reveal(renderer.height - 3)
      } else if (
        k === 'return' &&
        !key.shift &&
        !key.meta &&
        composer.text.trim()
      ) {
        await submit()
      } else composer.edit(key, str)
    } catch (e) {
      log('Error · ' + e.message)
    }
    draw()
  }
  function close() {
    if (closed) return
    closed = true
    clearInterval(animation)
    busy?.abort()
    picker.dispose()
    chat.dispose()
    review.dispose()
    stopTerm()
    renderer.off('resize', resize)
    renderer.keyInput.off('keypress', onKey)
    renderer.keyInput.off('paste', onPaste)
    renderer.destroy()
    return renderer.closed
  }
  function resize() {
    dragging = null
    surface.destroy()
    surface = createSurface()
    renderer.root.add(surface)
    draw()
  }
  function onKey(key) {
    keypress(key.sequence, key).catch((e) => log('Error · ' + e.message))
  }
  function onPaste(event) {
    if (menu) return
    const text = new TextDecoder().decode(event.bytes)
    if (termFocus && terminal && !picker.active && !review.active) {
      terminal.term.paste(text)
      return
    }
    if (picker.active) return keypress(text.replace(/[\r\n]+/g, ' '), {})
    if (mode === 'chat' && !review.active) {
      composer.insert(
        text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''),
      )
      draw()
    }
  }
  renderer.keyInput.on('keypress', onKey)
  renderer.keyInput.on('paste', onPaste)
  renderer.on('resize', resize)
  picker.show(false, host, root)
  return {
    log,
    close,
    answer: chat.answer,
    stream: chat.stream,
    confirm: review.confirm,
  }
}
