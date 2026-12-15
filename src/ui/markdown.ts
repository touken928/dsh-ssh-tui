import { lexer, type Token, type Tokens } from 'marked'
import { TextAttributes } from '@opentui/core'
import width from 'string-width'
import { graphemes } from './text.ts'

export interface StyledSpan {
  text: string
  attrs: number
  cells: number
}

export type StyledRow = StyledSpan[]

const EMPHASIS: Partial<Record<string, number>> = {
  strong: TextAttributes.BOLD,
  em: TextAttributes.ITALIC,
  del: TextAttributes.STRIKETHROUGH,
  link: TextAttributes.UNDERLINE,
}

function span(text: string, attrs = 0): StyledSpan {
  return { text, attrs, cells: width(text) }
}

function tokenText(token: Token): string {
  return 'text' in token && typeof token.text === 'string'
    ? token.text
    : token.raw
}

function inline(tokens: readonly Token[], attrs = 0): StyledSpan[] {
  return tokens.flatMap((token): StyledSpan[] => {
    switch (token.type) {
      case 'br':
        return [span('\n')]
      case 'codespan':
        return [
          span(
            token.text,
            attrs | TextAttributes.BOLD | TextAttributes.UNDERLINE,
          ),
        ]
      case 'image':
        return [span(token.text || token.href, attrs | TextAttributes.ITALIC)]
      case 'link': {
        const link = token as Tokens.Link
        const parts = inline(link.tokens, attrs | TextAttributes.UNDERLINE)
        if (link.href !== link.text && link.href !== 'mailto:' + link.text) {
          parts.push(span(` (${link.href})`))
        }
        return parts
      }
      default: {
        if ('tokens' in token && Array.isArray(token.tokens)) {
          return inline(token.tokens, attrs | (EMPHASIS[token.type] ?? 0))
        }
        return [span(tokenText(token), attrs)]
      }
    }
  })
}

// Each row is a sequence of styled runs. Never split a grapheme or emit ANSI.
function wrapRuns(parts: readonly StyledSpan[], cols: number): StyledRow[] {
  const rows: StyledRow[] = [[]]
  let used = 0
  for (const { text, attrs } of parts) {
    for (const { segment } of graphemes(text)) {
      const size =
        segment.length === 1 && segment.charCodeAt(0) < 127 ? 1 : width(segment)
      if (segment === '\n' || used + size > cols) {
        rows.push([])
        used = 0
        if (segment === '\n') continue
      }
      const row = rows[rows.length - 1]
      if (!row) continue
      let tail = row[row.length - 1]
      if (!tail || tail.attrs !== attrs) {
        tail = span('', attrs)
        row.push(tail)
      }
      tail.text += segment
      tail.cells += size
      used += size
    }
  }
  return rows
}

function renderTable(token: Tokens.Table, cols: number): StyledRow[] {
  const count = token.header.length
  const data = [token.header, ...token.rows].map((row, rowIndex) =>
    row.map((cell) => inline(cell.tokens, rowIndex ? 0 : TextAttributes.BOLD)),
  )
  const headers = data[0] ?? []
  const room = cols - 3 * (count - 1)

  if (room < count * 4) {
    if (data.length === 1) {
      return headers.flatMap((parts) => wrapRuns(parts, cols))
    }
    return data
      .slice(1)
      .flatMap((row, rowIndex) => [
        ...(rowIndex ? [[span('─'.repeat(cols))]] : []),
        ...row.flatMap((parts, colIndex) =>
          wrapRuns([...(headers[colIndex] ?? []), span('  '), ...parts], cols),
        ),
      ])
  }

  const sizes = token.header.map((_, colIndex) =>
    data.reduce(
      (maxWidth, row) =>
        Math.max(
          maxWidth,
          (row[colIndex] ?? []).reduce((sum, part) => sum + part.cells, 0),
        ),
      4,
    ),
  )
  let remaining = room
  let unallocated = count
  const order = sizes
    .map((_, index) => index)
    .sort((a, b) => (sizes[a] ?? 0) - (sizes[b] ?? 0))
  for (const colIndex of order) {
    const allocated = Math.min(
      sizes[colIndex] ?? 4,
      Math.floor(remaining / unallocated),
    )
    sizes[colIndex] = allocated
    remaining -= allocated
    unallocated--
  }

  return data.flatMap((row, rowIndex) => {
    const cells = row.map((parts, colIndex) =>
      wrapRuns(parts, sizes[colIndex] ?? 4),
    )
    const height = Math.max(0, ...cells.map((c) => c.length))
    const lines: StyledRow[] = Array.from({ length: height }, (_, y) =>
      cells.flatMap((cell, colIndex) => {
        const parts = cell[y] ?? []
        const colWidth = sizes[colIndex] ?? 4
        const pad = Math.max(
          0,
          colWidth - parts.reduce((sum, part) => sum + part.cells, 0),
        )
        const align = token.align[colIndex]
        const left =
          align === 'right' ? pad : align === 'center' ? Math.floor(pad / 2) : 0
        return [
          span(' '.repeat(left)),
          ...parts,
          span(
            ' '.repeat(pad - left) + (colIndex + 1 < sizes.length ? ' │ ' : ''),
          ),
        ]
      }),
    )
    if (!rowIndex) {
      lines.push([span(sizes.map((n) => '─'.repeat(n)).join('─┼─'))])
    }
    return lines
  })
}

function renderBlocks(tokens: readonly Token[], cols: number): StyledRow[] {
  const rows: StyledRow[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'checkbox':
        break
      case 'space': {
        const last = rows[rows.length - 1]
        if (last && last.length) rows.push([])
        break
      }
      case 'hr':
        rows.push([span('─'.repeat(cols))])
        break
      case 'heading': {
        const heading = token as Tokens.Heading
        rows.push(
          ...wrapRuns(
            inline(
              heading.tokens,
              TextAttributes.BOLD |
                (heading.depth === 1 ? TextAttributes.UNDERLINE : 0),
            ),
            cols,
          ),
        )
        break
      }
      case 'blockquote': {
        const quote = token as Tokens.Blockquote
        const prefix = cols >= 8
        for (const row of renderBlocks(
          quote.tokens,
          prefix ? cols - 2 : cols,
        )) {
          rows.push(prefix ? [span('│ '), ...row] : row)
        }
        break
      }
      case 'list': {
        const list = token as Tokens.List
        const start = typeof list.start === 'number' ? list.start : 1
        list.items.forEach((item, index) => {
          const marker = item.task
            ? item.checked
              ? '☑ '
              : '☐ '
            : list.ordered
              ? `${start + index}. `
              : '• '
          const markerWidth = width(marker)
          const indent = cols >= markerWidth + 4 ? markerWidth : 0
          renderBlocks(item.tokens, Math.max(4, cols - indent)).forEach(
            (row, lineIndex) => {
              rows.push([
                span(
                  lineIndex || !indent ? ' '.repeat(indent) : marker,
                  TextAttributes.BOLD,
                ),
                ...row,
              ])
            },
          )
        })
        break
      }
      case 'code':
        rows.push(
          ...wrapRuns(
            [span('╭─ ' + (token.lang || ''), TextAttributes.BOLD)],
            cols,
          ),
        )
        for (const row of wrapRuns([span(token.text)], cols - 2)) {
          rows.push([span('│ '), ...row])
        }
        rows.push([span('╰─')])
        break
      case 'table':
        rows.push(...renderTable(token as Tokens.Table, cols))
        break
      default:
        rows.push(
          ...wrapRuns(
            'tokens' in token && Array.isArray(token.tokens)
              ? inline(token.tokens)
              : [span(tokenText(token))],
            cols,
          ),
        )
    }
  }
  return rows
}

export function answerRows(text: string, cols: number): StyledRow[] {
  try {
    return renderBlocks(lexer(text), cols)
  } catch {
    return wrapRuns([span(text)], cols)
  }
}
