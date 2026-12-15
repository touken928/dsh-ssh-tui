import width from 'string-width'
import { RGBA } from '@opentui/core'
import type { ToolName, ToolReviewRequest } from '../types.ts'
import { Style, type Canvas } from './canvas.ts'
import { fits, type Viewport } from './layout.ts'
import { clamp, clean, wrap, type KeyInput } from './text.ts'

const INK = RGBA.fromHex('#f6f7fa')
const SLATE = RGBA.fromHex('#393b40')
const ADDED = RGBA.fromHex('#96e2ba')
const REMOVED = RGBA.fromHex('#ffaaaa')
const ALLOW = '  Enter  Allow once  '
const DENY = '  Esc  Deny  '

const TITLES: Record<ToolName, string> = {
  read: 'Read file',
  write: 'Create or overwrite file',
  edit: 'Replace text',
  bash: 'Run command',
}

type ReviewRow = { prefix: string; line: string; shade: RGBA } | null

interface PendingReview {
  readonly request: ToolReviewRequest
  readonly finish: (approved: boolean) => void
  top: number
  page: number
  width: number
  rows: ReviewRow[]
}

export interface ReviewDialogOptions {
  readonly canvas: Canvas
  readonly viewport: Viewport
  readonly draw: () => void
  readonly stop: () => void
}

const formatCode = (text: string): string =>
  text.replaceAll('\t', '→   ').replaceAll('\r', '␍')

function buildRows(
  request: ToolReviewRequest,
  cols: number,
  showHost: boolean,
): ReviewRow[] {
  const rows: ReviewRow[] = []
  const section = (tag: string, value: string, shade = INK): void => {
    const isCode = tag.length === 1
    for (const source of value.split('\n')) {
      for (const [i, line] of wrap(source, cols - (isCode ? 5 : 9)).entries()) {
        rows.push({ prefix: i === 0 ? tag : isCode ? '↳' : '', line, shade })
      }
    }
  }

  if (showHost) section('Host', request.host)
  section('Folder', request.root)

  switch (request.name) {
    case 'read': {
      const offset = request.args.offset ?? 1
      const limit = request.args.limit ?? 2000
      section('File', request.args.path)
      section('Lines', `${offset} – ${offset + limit - 1}`)
      break
    }
    case 'bash':
      rows.push(null)
      section('$', formatCode(request.args.command))
      break
    case 'edit':
      section('File', request.args.path)
      rows.push(null)
      section('−', formatCode(request.args.oldText), REMOVED)
      section('+', formatCode(request.args.newText), ADDED)
      break
    case 'write':
      section('File', request.args.path)
      rows.push(null)
      section('+', formatCode(request.args.content), ADDED)
      break
  }
  return rows
}

export class ReviewDialog {
  readonly #canvas: Canvas
  readonly #viewport: Viewport
  readonly #draw: () => void
  readonly #stop: () => void
  #pending: PendingReview | null = null
  #closed = false

  constructor({ canvas, viewport, draw, stop }: ReviewDialogOptions) {
    this.#canvas = canvas
    this.#viewport = viewport
    this.#draw = draw
    this.#stop = stop
  }

  get active(): boolean {
    return this.#pending !== null
  }

  scroll(step: number): void {
    if (this.#pending) this.#pending.top += step
  }

  dispose(): void {
    this.#closed = true
    this.#pending?.finish(false)
  }

  confirm(request: ToolReviewRequest, abort: AbortSignal): Promise<boolean> {
    const cmd = request.name === 'bash' ? request.args.command : ''
    if (
      this.#pending ||
      abort.aborted ||
      this.#closed ||
      clean(cmd.replaceAll('\t', ' ')) !== cmd
    ) {
      return Promise.resolve(false)
    }

    return new Promise<boolean>((resolve) => {
      const cancel = (): void => finish(false)
      const finish = (ok: boolean): void => {
        abort.removeEventListener('abort', cancel)
        this.#pending = null
        resolve(ok)
        this.#draw()
      }
      this.#pending = { request, finish, top: 0, page: 1, width: -1, rows: [] }
      abort.addEventListener('abort', cancel, { once: true })
      this.#draw()
    })
  }

  key(key: KeyInput): void {
    const p = this.#pending
    if (!p) return
    const k = key.name
    const allow = k === 'return' && !key.shift && !key.ctrl && !key.meta
    if (allow && (key.repeated || key.eventType === 'repeat')) return
    if (allow) return p.finish(fits(this.#viewport))
    if (k === 'n' || k === 'escape') return p.finish(false)

    const page = p.page || 1
    const steps: Record<string, number> = {
      up: -1,
      down: 1,
      pageup: -page,
      pagedown: page,
      home: -Infinity,
      end: Infinity,
    }
    const delta = k ? steps[k] : undefined
    if (delta !== undefined) {
      p.top += delta
      this.#draw()
    }
  }

  paint(W: number, H: number, stopY: number, busy: boolean): void {
    const p = this.#pending
    if (!p) return
    const canvas = this.#canvas
    canvas.resetHits()
    const fb = canvas.fb
    const title = TITLES[p.request.name]

    const w = Math.min(W - 6, 84)
    const x = Math.floor((W - w) / 2)
    const cols = w - 6
    const hostInBody = width(p.request.host) + width(title) + 8 > cols
    if (p.width !== w) {
      p.rows = buildRows(p.request, cols, hostInBody)
      p.width = w
    }

    const count = Math.min(H - 11, Math.max(3, p.rows.length))
    const h = count + 7
    const y = Math.floor((H - h) / 2)
    const left = x + 3
    p.page = count
    p.top = clamp(p.top, p.rows.length - count)

    fb.fillRect(x, y, w, h, canvas.bg)
    canvas.box(x, y, w, h, 'Review')
    canvas.label(left, y + 1, title, cols - 18, Style.BOLD)
    const target = hostInBody ? 'SSH' : `SSH · ${p.request.host}`
    const targetW = Math.min(width(target), cols - width(title) - 2)
    canvas.label(x + w - 3 - targetW, y + 1, target, targetW)

    for (let i = 0; i < count; i++) {
      const row = p.rows[p.top + i]
      if (!row) continue
      const ty = y + 3 + i
      if (row.prefix.length > 1) {
        canvas.label(left, ty, row.prefix, 7, Style.BOLD)
        canvas.label(left + 8, ty, row.line, cols - 8)
      } else if (!row.prefix) {
        canvas.label(left + 8, ty, row.line, cols - 8)
      } else {
        fb.fillRect(left, ty, cols, 1, SLATE)
        fb.drawText(row.prefix, left + 1, ty, row.shade, SLATE, Style.BOLD)
        fb.drawText(row.line, left + 4, ty, row.shade, SLATE)
      }
    }

    if (p.rows.length > count) {
      canvas.label(
        left,
        y + h - 2,
        `${p.top + 1}–${p.top + count} / ${p.rows.length}`,
        cols - 36,
      )
    }

    const right = x + w - 3
    const ay = y + h - 2
    if (busy) {
      if (stopY < y + h && W - 10 < x + w) {
        canvas.button(x + w - 9, y, ' Stop ', this.#stop)
      } else {
        canvas.hit(W - 10, stopY, 8, 1, this.#stop)
      }
    }
    canvas.button(right - ALLOW.length - DENY.length - 2, ay, DENY, () =>
      p.finish(false),
    )
    fb.drawText(ALLOW, right - ALLOW.length, ay, INK, SLATE, Style.BOLD)
    canvas.hit(right - ALLOW.length, ay, ALLOW.length, 1, () =>
      p.finish(fits(this.#viewport)),
    )
  }
}
