import width from 'string-width'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const UNSAFE_TEXT = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g
const CONTROL_CHAR = /[\x00-\x1f\x7f]/

export interface KeyInput {
  readonly name?: string
  readonly ctrl?: boolean
  readonly meta?: boolean
  readonly shift?: boolean
  readonly raw?: string
  readonly sequence?: string
  readonly repeated?: boolean
  readonly eventType?: string
}

export const clean = (value: unknown): string =>
  String(value).replace(UNSAFE_TEXT, '\uFFFD')

export const graphemes = (text: string): Iterable<Intl.SegmentData> =>
  segmenter.segment(text)

export const dropLastGrapheme = (text: string): string => {
  const parts = Array.from(segmenter.segment(text), (s) => s.segment)
  parts.pop()
  return parts.join('')
}

export const clamp = (value: number, max: number): number =>
  Math.max(0, Math.min(value, max))

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export const isPrintable = (
  str: string | undefined,
  key: KeyInput,
): str is string =>
  Boolean(str && !key.ctrl && !key.meta && !CONTROL_CHAR.test(str))

export function wrap(text: string, cols: number): string[] {
  const lines: string[] = []
  for (const line of clean(text).split('\n')) {
    let row = ''
    let used = 0
    for (const { segment } of segmenter.segment(line)) {
      const size = width(segment)
      if (used + size > cols) {
        lines.push(row)
        row = ''
        used = 0
      }
      row += segment
      used += size
    }
    lines.push(row)
  }
  return lines
}

export function tail(text: string, maxCols: number): string {
  let out = ''
  let used = 0
  for (const { segment } of Array.from(
    segmenter.segment(clean(text)),
  ).reverse()) {
    used += width(segment)
    if (used > maxCols - 1) return '…' + out
    out = segment + out
  }
  return out
}
