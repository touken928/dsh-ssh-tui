import width from 'string-width'
import { RGBA, TextAttributes, type OptimizedBuffer } from '@opentui/core'
import { clean, wrap } from './text.ts'

export const Style = {
  PLAIN: TextAttributes.NONE,
  BOLD: TextAttributes.BOLD,
  DIM: TextAttributes.DIM,
  ACCENT: TextAttributes.BOLD | TextAttributes.UNDERLINE,
} as const

export type HitAction = (x: number) => void

interface HitRegion {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly action: HitAction
}

const EXIT_LABEL = ' exit '

export class Canvas {
  readonly fg = RGBA.defaultForeground()
  readonly bg = RGBA.defaultBackground()
  readonly #hits: HitRegion[] = []
  #fb: OptimizedBuffer | undefined

  get fb(): OptimizedBuffer {
    if (!this.#fb) throw new Error('Canvas frame has not started')
    return this.#fb
  }

  begin(buffer: OptimizedBuffer): void {
    this.#fb = buffer
    this.#hits.length = 0
    buffer.clear(this.bg)
  }

  resetHits(): void {
    this.#hits.length = 0
  }

  hit(x: number, y: number, w: number, h: number, action: HitAction): void {
    this.#hits.push({ x, y, w, h, action })
  }

  actionAt(x: number, y: number): HitAction | undefined {
    return this.#hits.findLast(
      (region) =>
        x >= region.x &&
        x < region.x + region.w &&
        y >= region.y &&
        y < region.y + region.h,
    )?.action
  }

  label(
    x: number,
    y: number,
    text: string,
    max: number,
    attributes: number = Style.PLAIN,
  ): void {
    if (max <= 0) return
    const line = clean(text).split('\n')[0] ?? ''
    const shown =
      width(line) > max
        ? (wrap(line, Math.max(1, max - 1))[0] ?? '') + '…'
        : line
    this.fb.drawText(shown, x, y, this.fg, this.bg, attributes)
  }

  button(
    x: number,
    y: number,
    text: string,
    action: HitAction,
    active = false,
  ): void {
    const w = width(text)
    this.label(x, y, text, w, active ? Style.ACCENT : Style.BOLD)
    this.hit(x, y, w, 1, action)
  }

  exitButton(right: number, y: number, action: HitAction): void {
    this.button(right - EXIT_LABEL.length - 2, y, EXIT_LABEL, action)
  }

  box(
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    focused = false,
  ): void {
    this.fb.drawBox({
      x,
      y,
      width: w,
      height: h,
      border: true,
      borderStyle: 'rounded',
      borderColor: this.fg,
      backgroundColor: this.bg,
      shouldFill: true,
    })
    if (title) {
      this.label(
        x + 2,
        y,
        ` ${title} `,
        w - 4,
        focused ? Style.ACCENT : Style.BOLD,
      )
    }
  }
}
