import {
  createCliRenderer,
  FrameBufferRenderable,
  RGBA,
  type CliRenderer,
  type KeyEvent,
  type MouseEvent,
  type PasteEvent,
} from '@opentui/core'
import { remoteFs } from '../ssh/files.ts'
import type {
  DirectoryListing,
  RemoteFs,
  ScreenHandle,
  WorkspaceTarget,
} from '../types.ts'
import { Canvas, Style } from './canvas.ts'
import { ChatPane } from './chat.ts'
import { Composer } from './composer.ts'
import {
  fits,
  measure,
  MIN_HEIGHT,
  MIN_WIDTH,
  type LayoutMetrics,
} from './layout.ts'
import { MenuBar, type MenuContext } from './menu.ts'
import { PickerDialog } from './picker.ts'
import { ReviewDialog } from './review.ts'
import { RemoteTerminal } from './terminal.ts'
import { errorMessage, type KeyInput } from './text.ts'
import { TreePane } from './tree.ts'

export interface ScreenOptions {
  readonly signal: AbortSignal
  readonly connect?: (target: WorkspaceTarget) => Promise<void>
  readonly send?: (text: string, signal: AbortSignal) => Promise<void>
  readonly exit?: () => void
  readonly renderer?: CliRenderer
  readonly remote?: RemoteFs
}

const SPINNER_MS = 350

class WorkspaceScreen {
  readonly #renderer: CliRenderer
  readonly #opts: ScreenOptions
  readonly #remote: RemoteFs
  readonly #canvas = new Canvas()
  readonly #composer = new Composer()
  readonly #tree: TreePane
  readonly #chat: ChatPane
  readonly #picker: PickerDialog
  readonly #review: ReviewDialog
  readonly #menu: MenuBar

  #surface: FrameBufferRenderable
  #layout: LayoutMetrics | null = null
  #host = ''
  #root = ''
  #pane: 'tree' | 'chat' = 'tree'
  #sidebar = true
  #sidebarWidth: number | undefined
  #termOpen = false
  #terminalHeight: number | undefined
  #termFocus = false
  #terminal: RemoteTerminal | null = null
  #dragging: 'width' | 'height' | null = null
  #busy: AbortController | null = null
  #spinner: ReturnType<typeof setInterval> | null = null
  #dots = 0
  #loading = false
  #closed = false

  constructor(renderer: CliRenderer, options: ScreenOptions) {
    this.#renderer = renderer
    this.#opts = options
    this.#remote = options.remote ?? remoteFs
    const draw = (): void => this.#draw()

    this.#tree = new TreePane({
      canvas: this.#canvas,
      remote: this.#remote,
      signal: options.signal,
      onActivate: () => {
        this.#termFocus = false
        this.#pane = 'tree'
        this.#press('return')
      },
    })
    this.#chat = new ChatPane(this.#canvas, draw, () => this.#focusChat())
    this.#picker = new PickerDialog({
      canvas: this.#canvas,
      remote: this.#remote,
      signal: options.signal,
      onOpen: (host, listing, reset) =>
        this.#openWorkspace(host, listing, reset),
      draw,
    })
    this.#review = new ReviewDialog({
      canvas: this.#canvas,
      viewport: renderer,
      draw,
      stop: () => this.#stopTurn(),
    })
    this.#menu = new MenuBar(this.#canvas, draw)

    this.#surface = this.#createSurface()
    renderer.root.add(this.#surface)
    renderer.keyInput.on('keypress', this.#onKey)
    renderer.keyInput.on('paste', this.#onPaste)
    renderer.on('resize', this.#onResize)
    this.#picker.show(false, this.#host, this.#root)
  }

  get handle(): ScreenHandle {
    return {
      log: (text, user) => this.#chat.log(text, user),
      answer: (text) => this.#chat.answer(text),
      stream: (delta) => this.#chat.stream(delta),
      confirm: (request, signal) => this.#review.confirm(request, signal),
      close: () => this.#close(),
    }
  }

  get #modalOpen(): boolean {
    return this.#picker.active || this.#review.active
  }

  #measureLayout(termOpen = this.#termOpen): LayoutMetrics {
    return measure(
      this.#renderer,
      {
        sidebar: this.#sidebar,
        sidebarWidth: this.#sidebarWidth,
        termOpen,
        terminalHeight: this.#terminalHeight,
      },
      this.#composer,
    )
  }

  #createSurface(): FrameBufferRenderable {
    return new FrameBufferRenderable(this.#renderer, {
      id: 'remote-workspace',
      width: this.#renderer.width,
      height: this.#renderer.height,
      onMouseDown: (e) => this.#onMouseDown(e),
      onMouseDrag: (e) => this.#onDrag(e),
      onMouseDragEnd: (e) => this.#onEndDrag(e),
      onMouseUp: (e) => this.#onEndDrag(e),
      onMouseScroll: (e) =>
        this.#handleMouse(e.x, e.y, e.scroll?.direction === 'up' ? -3 : 3),
    })
  }

  #menuContext(): MenuContext {
    return {
      host: this.#host,
      busy: this.#busy !== null,
      loading: this.#loading,
      blocked: this.#modalOpen,
      sidebar: this.#sidebar,
      termOpen: this.#termOpen,
      connectSsh: () => this.#press('f2'),
      openFolder: () => this.#press('f3'),
      toggleSidebar: () => this.#toggleSidebar(),
      toggleTerminal: () => this.#toggleTerminal(),
      clearHistory: () => void this.#clearHistory(),
      quit: () => void this.#quit(),
    }
  }

  #onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return
    this.#dragging = null
    const layout = this.#layout
    if (
      !this.#modalOpen &&
      !this.#menu.active &&
      e.y > 0 &&
      layout &&
      fits(this.#renderer)
    ) {
      if (this.#sidebar && e.x === layout.left && e.y < this.#renderer.height) {
        this.#dragging = 'width'
        return
      }
      if (
        this.#termOpen &&
        e.y === layout.termY &&
        e.x > layout.left &&
        e.x < this.#renderer.width - 1
      ) {
        this.#dragging = 'height'
        return
      }
    }
    this.#handleMouse(e.x, e.y)
  }

  #onDrag(e: MouseEvent): void {
    if (!this.#dragging || this.#modalOpen || this.#closed) return
    if (this.#dragging === 'width') {
      this.#sidebarWidth = Math.max(
        14,
        Math.min(this.#renderer.width - 36, e.x),
      )
    } else {
      this.#terminalHeight = Math.max(
        4,
        Math.min(this.#renderer.height - 9, this.#renderer.height - e.y),
      )
    }
    this.#draw()
  }

  #onEndDrag(e: MouseEvent): void {
    this.#onDrag(e)
    this.#dragging = null
  }

  #handleMouse(x: number, y: number, step = 0): void {
    if (this.#closed) return
    const action = this.#canvas.actionAt(x, y)
    if (!fits(this.#renderer)) {
      if (!step) action?.(x)
      return
    }
    if (step) {
      if (this.#menu.active) return
      const l = this.#layout
      if (this.#review.active) this.#review.scroll(step)
      else if (this.#picker.active) this.#picker.scroll(step)
      else if (this.#termOpen && l && y >= l.termY)
        this.#terminal?.scrollLines(step)
      else if (this.#sidebar && l && x < l.left) this.#tree.scroll(step)
      else if (l && y > l.inputTop && y < l.inputEnd)
        this.#composer.scroll(step)
      else this.#chat.scroll(step)
      return this.#draw()
    }
    const isQuit = y === 0 && x >= this.#renderer.width - 7
    const isStop =
      this.#busy &&
      this.#layout &&
      y === this.#layout.inputEnd - 1 &&
      x >= this.#renderer.width - 10
    if (!this.#loading || this.#review.active || isQuit || isStop) action?.(x)
  }

  async #quit(): Promise<void> {
    if (this.#closed) return
    await this.#close()
    this.#opts.exit?.()
  }

  async #clearHistory(): Promise<void> {
    if (
      !this.#host ||
      this.#busy ||
      this.#loading ||
      this.#modalOpen ||
      this.#closed
    )
      return
    this.#menu.dismissSilently()
    this.#loading = true
    this.#draw()
    try {
      await this.#opts.connect?.({ host: this.#host, root: this.#root })
      this.#chat.clear()
    } catch (e) {
      this.#chat.log(`Error · ${errorMessage(e)}`)
    } finally {
      this.#loading = false
      this.#draw()
    }
  }

  #stopTurn(): void {
    this.#busy?.abort()
    this.#draw()
  }

  #stopTerminal(): void {
    this.#terminal?.dispose()
    this.#terminal = null
    this.#termFocus = this.#termOpen = false
  }

  #ensureTerminal(cols: number, rows: number): boolean {
    if (this.#terminal) return true
    try {
      this.#terminal = new RemoteTerminal(
        this.#host,
        this.#root,
        cols,
        rows,
        () => {
          if (this.#termOpen) this.#draw()
        },
      )
      return true
    } catch (e) {
      this.#stopTerminal()
      this.#chat.log(`Terminal failed to start · ${errorMessage(e)}`)
      return false
    }
  }

  #toggleTerminal(): void {
    if (!this.#host || this.#modalOpen) return
    this.#dragging = null
    this.#termOpen = !this.#termOpen
    this.#termFocus = this.#termOpen
    if (this.#termOpen && this.#terminal?.ended) {
      this.#terminal.dispose()
      this.#terminal = null
    }
    if (this.#termOpen && fits(this.#renderer)) {
      const next = this.#measureLayout(true)
      if (!this.#ensureTerminal(next.cols - 4, next.termRows - 2)) return
    }
    this.#draw()
  }

  #toggleSidebar(): void {
    this.#dragging = null
    this.#sidebar = !this.#sidebar
    if (!this.#sidebar && this.#pane === 'tree') this.#pane = 'chat'
    this.#draw()
  }

  #focusChat(): void {
    if (!this.#host || this.#review.active || this.#loading) return
    this.#termFocus = false
    this.#pane = 'chat'
    this.#draw()
  }

  async #openWorkspace(
    host: string,
    listing: DirectoryListing,
    reset: boolean,
  ): Promise<void> {
    if (reset) {
      await this.#opts.connect?.({ host, root: listing.root })
      this.#stopTerminal()
      this.#chat.clear()
    }
    this.#host = host
    this.#root = listing.root
    this.#tree.reset(listing.entries)
    this.#chat.hidePreview()
    if (reset) {
      this.#pane = this.#sidebar ? 'tree' : 'chat'
      this.#composer.clear()
    }
  }

  async #submit(): Promise<void> {
    if (this.#busy) return
    this.#chat.hidePreview()
    const text = this.#composer.text
    this.#composer.clear()
    const turn = (this.#busy = new AbortController())
    this.#dots = 1
    this.#spinner = setInterval(() => {
      this.#dots = (this.#dots % 3) + 1
      this.#draw()
    }, SPINNER_MS)
    this.#chat.log(text, true)
    try {
      await this.#opts.send?.(text, turn.signal)
    } finally {
      if (this.#spinner) clearInterval(this.#spinner)
      this.#spinner = null
      this.#busy = null
      this.#chat.finishStream()
    }
  }

  #paintInput({
    left,
    cols,
    inputTop,
    inputRows,
    inputEnd,
  }: LayoutMetrics): void {
    const W = this.#renderer.width
    const typing = this.#pane === 'chat' && !this.#termFocus && !this.#modalOpen
    const canvas = this.#canvas

    canvas.box(
      left,
      inputTop,
      cols,
      inputRows + 2,
      this.#busy ? '.'.repeat(this.#dots) : '',
      typing,
    )
    canvas.hit(left, inputTop, cols, inputRows + 2, () => this.#focusChat())

    const visible = this.#composer.visible(typing)
    for (let i = 0; i < inputRows; i++) {
      const y = inputTop + i + 1
      canvas.label(
        left + 2,
        y,
        visible[i] ?? '',
        cols - 13,
        typing ? Style.BOLD : Style.PLAIN,
      )
      canvas.hit(left + 1, y, cols - 2, 1, (x) => {
        if (!this.#host || this.#review.active || this.#loading) return
        this.#composer.place(this.#composer.top + i, x - left - 2)
        this.#focusChat()
      })
    }

    if (this.#composer.rows.length > inputRows) {
      const thumb = Math.round(
        ((inputRows - 1) * this.#composer.top) /
          (this.#composer.rows.length - inputRows),
      )
      canvas.label(W - 11, inputTop + thumb + 1, '┃', 1)
    }

    const busy = this.#busy
    canvas.button(
      W - 10,
      inputEnd - 1,
      busy ? '  Stop  ' : '  Send  ',
      busy
        ? () => this.#stopTurn()
        : () => {
            if (this.#host && !this.#busy && !this.#review.active) {
              this.#focusChat()
              this.#press('return')
            }
          },
      Boolean(this.#host) && !busy?.signal.aborted,
    )
  }

  #paintTerminal({ left, cols, termRows, termY }: LayoutMetrics): void {
    if (!termRows) return
    const innerCols = cols - 4
    const innerRows = termRows - 2
    if (!this.#ensureTerminal(innerCols, innerRows) || !this.#terminal) return

    this.#terminal.resize(innerCols, innerRows)
    this.#canvas.box(
      left,
      termY,
      cols,
      termRows,
      this.#terminal.ended ? 'Terminal · Enter to retry' : 'Terminal',
      this.#termFocus,
    )
    if (!this.#review.active) {
      this.#canvas.hit(left + 1, termY + 1, cols - 2, termRows - 2, () => {
        this.#termFocus = true
        this.#draw()
      })
    }
    this.#terminal.paint(
      this.#canvas.fb,
      left + 2,
      termY + 1,
      this.#termFocus && !this.#modalOpen,
    )
  }

  #draw(): void {
    if (this.#closed) return
    const W = this.#renderer.width
    const H = this.#renderer.height
    this.#canvas.begin(this.#surface.frameBuffer)
    this.#surface.requestRender()

    if (!fits(this.#renderer)) {
      if (W >= 7)
        this.#canvas.button(W - 7, 0, ' Exit ', () => void this.#quit())
      if (H > 1)
        this.#canvas.label(
          1,
          1,
          `Resize terminal to ${MIN_WIDTH} × ${MIN_HEIGHT}`,
          W - 2,
        )
      return
    }

    const layout = (this.#layout = this.#measureLayout())
    if (this.#sidebar)
      this.#tree.paint(
        layout.left,
        H,
        this.#pane === 'tree' && !this.#termFocus,
      )
    this.#chat.paint({
      left: layout.left,
      right: W,
      bottom: layout.inputTop,
      host: this.#host,
      root: this.#root,
      focused: this.#pane === 'chat' && !this.#termFocus,
    })
    this.#paintInput(layout)
    this.#paintTerminal(layout)

    if (this.#sidebar) {
      this.#canvas.label(layout.left, 1, '┬', 1)
      this.#canvas.label(layout.left, H - 1, '┴', 1)
    }
    for (const y of this.#termOpen
      ? [layout.inputTop, layout.termY]
      : [layout.inputTop]) {
      this.#canvas.label(layout.left, y, '├', 1)
      this.#canvas.label(W - 1, y, '┤', 1)
    }

    if (this.#review.active)
      this.#review.paint(W, H, layout.inputEnd - 1, this.#busy !== null)
    else if (this.#picker.active) this.#picker.paint(W, H)
    this.#menu.paint(W, H, this.#menuContext())
  }

  #press(name: string): void {
    void this.#handleKey('', { name }).catch((e) =>
      this.#chat.log(`Error · ${errorMessage(e)}`),
    )
  }

  async #withLoading(work: () => Promise<void>): Promise<void> {
    this.#loading = true
    this.#draw()
    try {
      await work()
    } finally {
      this.#loading = false
    }
  }

  async #handleKey(str: string, key: KeyInput = {}): Promise<void> {
    const k = key.name
    if (this.#closed) return
    if (key.ctrl && k === 'q') return this.#quit()
    if (this.#menu.active) return this.#menu.handleKey(k, this.#menuContext())
    if (k === 'f10' && !this.#modalOpen && !this.#loading)
      return this.#menu.open(0)

    if (!this.#modalOpen) {
      if (key.ctrl && k === 'b') return this.#toggleSidebar()
      if (
        (key.ctrl && (k === '`' || k === 'space')) ||
        str === '\x00' ||
        k === 'f4'
      ) {
        return this.#toggleTerminal()
      }
      if (
        this.#termFocus &&
        this.#terminal &&
        k !== 'f2' &&
        k !== 'f3' &&
        k !== 'f5'
      ) {
        if (this.#terminal.ended && k === 'return') {
          this.#stopTerminal()
          return this.#toggleTerminal()
        }
        if (key.shift && (k === 'pageup' || k === 'pagedown')) {
          this.#terminal.scrollPages(k === 'pageup' ? -1 : 1)
          return this.#draw()
        }
        this.#terminal.input(key.raw || str)
        return this.#draw()
      }
    }

    if (key.ctrl && k === 'c') return
    if (this.#review.active) return this.#review.key(key)
    if (this.#picker.active) return this.#picker.key(str, key)
    if (k === 'pageup' || k === 'pagedown') {
      if (
        this.#pane === 'chat' &&
        this.#composer.rows.length > this.#composer.height
      ) {
        this.#composer.edit(key, str)
      } else {
        this.#chat.scroll(k === 'pageup' ? -6 : 6)
      }
      return this.#draw()
    }
    if (this.#loading || this.#closed) return

    try {
      if (k === 'escape' && this.#chat.viewing) return this.#chat.closePreview()
      if (k === 'f2' || (k === 'f3' && this.#host)) {
        if (!this.#busy) this.#picker.show(k === 'f3', this.#host, this.#root)
        return
      }
      if (!this.#host) return

      if (k === 'f5') {
        await this.#withLoading(async () => {
          const listing = await this.#remote.browseDirectory(
            this.#host,
            this.#root,
            this.#opts.signal,
          )
          await this.#openWorkspace(this.#host, listing, false)
        })
      } else if (k === 'tab' || k === 'escape') {
        if (!this.#sidebar) return this.#focusChat()
        this.#pane = this.#pane === 'chat' ? 'tree' : 'chat'
      } else if (this.#pane === 'tree') {
        if (k === 'up' || k === 'down') this.#tree.move(k === 'up' ? -1 : 1)
        if (k === 'return' || k === 'left' || k === 'right') {
          const actionKey = k
          await this.#withLoading(async () => {
            const file = await this.#tree.select(actionKey, this.#host)
            if (file) this.#chat.showPreview(file)
          })
        }
        this.#tree.reveal(this.#renderer.height - 3)
      } else if (
        k === 'return' &&
        !key.shift &&
        !key.meta &&
        this.#composer.text.trim()
      ) {
        await this.#submit()
      } else {
        this.#composer.edit(key, str)
      }
    } catch (e) {
      this.#chat.log(`Error · ${errorMessage(e)}`)
    }
    this.#draw()
  }

  readonly #onKey = (key: KeyEvent): void => {
    void this.#handleKey(key.sequence, key).catch((e) =>
      this.#chat.log(`Error · ${errorMessage(e)}`),
    )
  }

  readonly #onPaste = (event: PasteEvent): void => {
    if (this.#menu.active) return
    const text = new TextDecoder().decode(event.bytes)
    if (this.#termFocus && this.#terminal && !this.#modalOpen) {
      return this.#terminal.paste(text)
    }
    if (this.#picker.active) {
      return void this.#handleKey(text.replace(/[\r\n]+/g, ' '), {})
    }
    if (this.#pane === 'chat' && !this.#review.active) {
      this.#composer.insert(
        text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''),
      )
      this.#draw()
    }
  }

  readonly #onResize = (): void => {
    this.#dragging = null
    this.#surface.destroy()
    this.#surface = this.#createSurface()
    this.#renderer.root.add(this.#surface)
    this.#draw()
  }

  #close(): Promise<void> | void {
    if (this.#closed) return
    this.#closed = true
    if (this.#spinner) clearInterval(this.#spinner)
    this.#spinner = null
    this.#busy?.abort()
    this.#picker.dispose()
    this.#chat.dispose()
    this.#review.dispose()
    this.#stopTerminal()
    this.#renderer.off('resize', this.#onResize)
    this.#renderer.keyInput.off('keypress', this.#onKey)
    this.#renderer.keyInput.off('paste', this.#onPaste)
    this.#renderer.destroy()
    return this.#renderer.closed
  }
}

export async function createScreen(
  options: ScreenOptions,
): Promise<ScreenHandle> {
  const renderer =
    options.renderer ??
    (await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      enableMouseMovement: true,
      consoleMode: 'console-overlay',
      openConsoleOnError: false,
      backgroundColor: RGBA.defaultBackground(),
      useKittyKeyboard: null,
    }))
  return new WorkspaceScreen(renderer, options).handle
}
