import width from 'string-width'
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export const clean = (s) =>
  String(s).replace(
    /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
    '�',
  )
export function wrap(text, w) {
  const lines = []
  for (const line of clean(text).split('\n')) {
    let row = '',
      n = 0
    for (const { segment: ch } of graphemes.segment(line)) {
      const size = width(ch)
      if (n + size > w) {
        lines.push(row)
        row = ''
        n = 0
      }
      row += ch
      n += size
    }
    lines.push(row)
  }
  return lines
}
export const clamp = (v, max) => Math.max(0, Math.min(v, max))
export function tail(text, n) {
  let s = '',
    used = 0
  for (const { segment: ch } of Array.from(
    graphemes.segment(clean(text)),
  ).reverse()) {
    used += width(ch)
    if (used > n - 1) return '…' + s
    s = ch + s
  }
  return s
}
