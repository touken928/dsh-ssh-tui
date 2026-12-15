import { lexer } from 'marked'
import { TextAttributes as style } from '@opentui/core'
import width from 'string-width'

const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const span = (text, attrs = 0) => ({ text, attrs, cells: width(text) })
const emphasis = {
  strong: style.BOLD,
  em: style.ITALIC,
  del: style.STRIKETHROUGH,
  link: style.UNDERLINE,
}

function inline(tokens, attrs = 0) {
  return tokens.flatMap((t) => {
    if (t.type === 'br') return span('\n')
    if (t.type === 'codespan')
      return span(t.text, attrs | style.BOLD | style.UNDERLINE)
    if (t.type === 'image') return span(t.text || t.href, attrs | style.ITALIC)
    if (!t.tokens) return span(t.text ?? t.raw, attrs)
    const parts = inline(t.tokens, attrs | emphasis[t.type])
    if (t.type === 'link' && t.href !== t.text && t.href !== 'mailto:' + t.text)
      parts.push(span(' (' + t.href + ')'))
    return parts
  })
}

// Each row is a sequence of styled runs. Never split a grapheme or emit ANSI.
function wrap(parts, cols) {
  const rows = [[]]
  let used = 0
  for (const { text, attrs } of parts) {
    for (const { segment } of segments.segment(text)) {
      const size =
        segment.length === 1 && segment.charCodeAt(0) < 127 ? 1 : width(segment)
      if (segment === '\n' || used + size > cols) {
        rows.push([])
        used = 0
        if (segment === '\n') continue
      }
      const row = rows.at(-1)
      if (row.at(-1)?.attrs !== attrs) row.push(span('', attrs))
      row.at(-1).text += segment
      row.at(-1).cells += size
      used += size
    }
  }
  return rows
}

function table(t, cols) {
  const count = t.header.length
  const data = [t.header, ...t.rows].map((row, i) =>
    row.map((cell) => inline(cell.tokens, i ? 0 : style.BOLD)),
  )
  const room = cols - 3 * (count - 1)
  if (room < count * 4) {
    if (data.length === 1) return data[0].flatMap((parts) => wrap(parts, cols))
    return data
      .slice(1)
      .flatMap((row, i) => [
        ...(i ? [[span('─'.repeat(cols))]] : []),
        ...row.flatMap((parts, j) =>
          wrap([...data[0][j], span('  '), ...parts], cols),
        ),
      ])
  }
  const sizes = t.header.map((_, j) =>
    data.reduce(
      (n, row) =>
        Math.max(
          n,
          row[j].reduce((sum, p) => sum + p.cells, 0),
        ),
      4,
    ),
  )
  let remaining = room,
    unallocated = count
  for (const j of sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b])) {
    sizes[j] = Math.min(sizes[j], Math.floor(remaining / unallocated))
    remaining -= sizes[j]
    unallocated--
  }
  return data.flatMap((row, i) => {
    const cells = row.map((parts, j) => wrap(parts, sizes[j]))
    const height = Math.max(...cells.map((c) => c.length))
    const lines = Array.from({ length: height }, (_, y) =>
      cells.flatMap((cell, j) => {
        const parts = cell[y] ?? []
        const pad = sizes[j] - parts.reduce((sum, p) => sum + p.cells, 0)
        const left =
          t.align[j] === 'right'
            ? pad
            : t.align[j] === 'center'
              ? Math.floor(pad / 2)
              : 0
        return [
          span(' '.repeat(left)),
          ...parts,
          span(' '.repeat(pad - left) + (j + 1 < sizes.length ? ' │ ' : '')),
        ]
      }),
    )
    if (!i) lines.push([span(sizes.map((n) => '─'.repeat(n)).join('─┼─'))])
    return lines
  })
}

function blocks(tokens, cols) {
  const rows = []
  for (const t of tokens) {
    if (t.type === 'checkbox') continue
    switch (t.type) {
      case 'space':
        if (rows.length && rows.at(-1).length) rows.push([])
        break
      case 'hr':
        rows.push([span('─'.repeat(cols))])
        break
      case 'heading':
        rows.push(
          ...wrap(
            inline(
              t.tokens,
              style.BOLD | (t.depth === 1 ? style.UNDERLINE : 0),
            ),
            cols,
          ),
        )
        break
      case 'blockquote':
        for (const row of blocks(t.tokens, cols >= 8 ? cols - 2 : cols))
          rows.push(cols >= 8 ? [span('│ '), ...row] : row)
        break
      case 'list':
        t.items.forEach((item, i) => {
          const marker = item.task
            ? item.checked
              ? '☑ '
              : '☐ '
            : t.ordered
              ? t.start + i + '. '
              : '• '
          const indent = cols >= width(marker) + 4 ? width(marker) : 0
          blocks(item.tokens, Math.max(4, cols - indent)).forEach((row, j) =>
            rows.push([
              span(j || !indent ? ' '.repeat(indent) : marker, style.BOLD),
              ...row,
            ]),
          )
        })
        break
      case 'code':
        rows.push(...wrap([span('╭─ ' + (t.lang || ''), style.BOLD)], cols))
        for (const row of wrap([span(t.text)], cols - 2))
          rows.push([span('│ '), ...row])
        rows.push([span('╰─')])
        break
      case 'table':
        rows.push(...table(t, cols))
        break
      default:
        rows.push(
          ...wrap(t.tokens ? inline(t.tokens) : [span(t.text ?? t.raw)], cols),
        )
    }
  }
  return rows
}

export function answerRows(text, cols) {
  try {
    return blocks(lexer(text), cols)
  } catch {
    return wrap([span(text)], cols)
  }
}
