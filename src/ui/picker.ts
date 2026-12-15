import type { DirectoryListing, RemoteEntry, RemoteFs } from '../types.ts'
import { Style, type Canvas } from './canvas.ts'
import {
  clamp,
  dropLastGrapheme,
  errorMessage,
  isPrintable,
  tail,
  type KeyInput,
} from './text.ts'

const SUGGEST_DELAY_MS = 220

export interface PickerDialogOptions {
  readonly canvas: Canvas
  readonly remote: RemoteFs
  readonly signal: AbortSignal
  readonly onOpen: (
    host: string,
    listing: DirectoryListing,
    reset: boolean,
  ) => Promise<void>
  readonly draw: () => void
}

interface DialogState {
  readonly folder: boolean
  value: string
  dirs: RemoteEntry[]
  items: RemoteEntry[]
  size: number
  selected: number
  start: number
  error: string
  path: string
  prefix: string
  suggest: boolean
  committing: boolean
  request: AbortController | null
  timer: ReturnType<typeof setTimeout> | null
}

export class PickerDialog {
  readonly #canvas: Canvas
  readonly #remote: RemoteFs
  readonly #signal: AbortSignal
  readonly #onOpen: PickerDialogOptions['onOpen']
  readonly #draw: () => void
  #host = ''
  // Keep modal state separate from chat focus, draft, and active workspace.
  #dialog: DialogState | null = null

  constructor({ canvas, remote, signal, onOpen, draw }: PickerDialogOptions) {
    this.#canvas = canvas
    this.#remote = remote
    this.#signal = signal
    this.#onOpen = onOpen
    this.#draw = draw
  }

  get active(): boolean {
    return this.#dialog !== null
  }

  show(folder: boolean, host: string, root: string): void {
    this.#host = host
    this.#clearTimer(this.#dialog)
    this.#dialog?.request?.abort()
    this.#dialog = {
      folder,
      value: folder ? root : '',
      dirs: [],
      items: [],
      size: 1,
      selected: -1,
      start: 0,
      error: '',
      path: '',
      prefix: '',
      suggest: false,
      committing: false,
      request: null,
      timer: null,
    }
    if (folder) void this.#listDirectory(root)
    else this.#draw()
  }

  scroll(step: number): void {
    if (!this.#dialog) return
    this.#dialog.start += step
    this.#dialog.selected = -1
  }

  dispose(): void {
    this.#clearTimer(this.#dialog)
    this.#dialog?.request?.abort()
    this.#dialog = null
  }

  #clearTimer(d: DialogState | null): void {
    if (d?.timer) clearTimeout(d.timer)
    if (d) d.timer = null
  }

  #dismiss(): void {
    const d = this.#dialog
    if (!d || !this.#host || d.committing) return
    this.#clearTimer(d)
    d.request?.abort()
    this.#dialog = null
    this.#draw()
  }

  async #listDirectory(path: string, suggest = false): Promise<void> {
    const d = this.#dialog
    if (!d || d.committing || d.request) return
    this.#clearTimer(d)
    d.suggest = suggest
    const req = (d.request = new AbortController())
    d.error = ''
    this.#draw()
    try {
      const res = await this.#remote.browseDirectory(
        this.#host,
        path,
        AbortSignal.any([this.#signal, req.signal]),
      )
      if (d.request !== req || req.signal.aborted) return
      d.path = res.root
      if (!suggest) d.value = d.path === '/' ? '/' : `${d.path}/`
      d.prefix = suggest ? path : d.value
      d.dirs = res.entries.filter((e) => e.dir)
      d.selected = -1
      d.start = 0
    } catch (e) {
      if (!req.signal.aborted) d.error = errorMessage(e)
    } finally {
      if (d.request === req && this.#dialog === d) {
        d.request = null
        this.#draw()
      }
    }
  }

  async #confirm(): Promise<void> {
    const d = this.#dialog
    if (!d || d.committing || (d.request && !d.suggest)) return
    this.#clearTimer(d)
    d.request?.abort()
    d.suggest = false
    const value = d.folder ? d.value : d.value.trim()
    if (!value) {
      d.error = d.folder ? 'Enter an absolute path' : 'Enter an SSH host'
      return this.#draw()
    }
    const req = (d.request = new AbortController())
    d.error = ''
    this.#draw()
    try {
      const host = d.folder ? this.#host : value
      const listing = await this.#remote.browseDirectory(
        host,
        d.folder ? value : '.',
        AbortSignal.any([this.#signal, req.signal]),
      )
      if (req.signal.aborted || this.#dialog !== d) return
      d.committing = true
      await this.#onOpen(host, listing, true)
      this.#dialog = null
    } catch (e) {
      if (!req.signal.aborted) d.error = errorMessage(e)
    } finally {
      d.request = null
      d.committing = false
      this.#draw()
    }
  }

  #parentDirectory(): void {
    const p = this.#dialog?.path
    if (p && p !== '/') {
      void this.#listDirectory(p.slice(0, p.lastIndexOf('/')) || '/')
    }
  }

  key(str: string, key: KeyInput): void {
    const d = this.#dialog
    if (!d) return
    const k = key.name
    if (k === 'escape') return this.#dismiss()
    if (d.committing) return
    if (d.request) {
      if (k === 'return' && d.suggest) return void this.#confirm()
      if (
        k !== 'backspace' &&
        !(key.ctrl && k === 'u') &&
        !isPrintable(str, key)
      ) {
        return
      }
      d.request.abort()
      d.request = null
    }

    if (d.folder) {
      if (k === 'left' || (key.ctrl && k === 'h'))
        return this.#parentDirectory()
      const nav: Record<string, number> = {
        down: 1,
        up: -1,
        pageup: -d.size,
        pagedown: d.size,
        tab: key.shift ? -1 : 1,
      }
      const step = k ? nav[k] : undefined
      if (step !== undefined) {
        d.selected = Math.max(
          -1,
          Math.min(d.items.length - 1, d.selected + step),
        )
        d.start = Math.max(
          0,
          Math.min(d.selected, Math.max(d.start, d.selected - d.size + 1)),
        )
        return this.#draw()
      }
      if (k === 'right' || (k === 'return' && d.selected >= 0)) {
        return void this.#listDirectory(d.items[d.selected]?.path || d.value)
      }
    }

    if (k === 'return') return void this.#confirm()
    if (k === 'backspace') d.value = dropLastGrapheme(d.value)
    else if (key.ctrl && k === 'u') d.value = ''
    else if (isPrintable(str, key)) d.value += str
    else return

    d.start = 0
    d.selected = -1
    d.error = ''
    this.#clearTimer(d)
    if (d.folder && d.value.startsWith('/')) {
      const base = d.value.slice(0, d.value.lastIndexOf('/') + 1)
      if (base !== d.prefix) {
        d.timer = setTimeout(() => {
          if (this.#dialog === d) void this.#listDirectory(base, true)
        }, SUGGEST_DELAY_MS)
      }
    }
    this.#draw()
  }

  paint(W: number, H: number): void {
    const d = this.#dialog
    if (!d) return
    const canvas = this.#canvas
    canvas.resetHits()

    const w = Math.min(W - 6, d.folder ? 64 : 52)
    d.size = d.folder ? Math.min(8, H - 9) : 0
    const h = d.folder ? 8 + d.size : 6
    const x = Math.floor((W - w) / 2)
    const y = Math.floor((H - h) / 2)
    const left = x + 2

    canvas.box(x, y, w, h, d.folder ? 'Open Folder' : 'Connect SSH', true)
    if (this.#host) canvas.exitButton(x + w, y, () => this.#dismiss())
    canvas.label(
      left,
      y + 1,
      d.folder ? `● ${this.#host}` : 'SSH alias or user@host',
      w - 4,
    )

    const fieldW = w - (d.folder ? 12 : 4)
    canvas.label(
      left,
      y + 2,
      ` › ${tail(d.value + (d.selected < 0 ? '▏' : ''), fieldW - 3)}`,
      fieldW,
      Style.BOLD,
    )
    canvas.hit(left, y + 2, fieldW, 1, () => {
      d.selected = -1
      this.#draw()
    })

    if (d.folder) {
      canvas.button(
        x + w - 9,
        y + 2,
        '  Go   ',
        () => void this.#listDirectory(d.value),
      )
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
      canvas.button(left, y + 3, ' ↑ Up ', () => this.#parentDirectory())

      for (let i = 0; i < d.size; i++) {
        const idx = d.start + i
        const item = d.items[idx]
        const ty = y + 4 + i
        if (!item) {
          if (!i && !d.request) {
            canvas.label(
              left,
              ty,
              query ? 'No matching folders' : 'No subfolders',
              w - 4,
            )
          }
          break
        }
        canvas.label(
          left,
          ty,
          `  ▸ ${item.name}/`,
          w - 4,
          idx === d.selected ? Style.ACCENT : Style.PLAIN,
        )
        canvas.hit(
          left,
          ty,
          w - 4,
          1,
          () => void this.#listDirectory(item.path),
        )
      }
    }

    if (d.error || d.request) {
      canvas.label(left, y + h - 3, d.error || 'Connecting…', w - 4, Style.BOLD)
    }
    canvas.button(
      x + w - 14,
      y + h - 2,
      d.folder ? '   Open     ' : '  Connect   ',
      () => void this.#confirm(),
      true,
    )
  }
}
