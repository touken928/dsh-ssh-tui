import assert from 'node:assert/strict'
import test from 'node:test'
import { TextAttributes } from '@opentui/core'
import width from 'string-width'
import { answerRows, type StyledRow } from '../src/ui/markdown.ts'

const plain = (rows: readonly StyledRow[]): string =>
  rows.map((row) => row.map((span) => span.text).join('')).join('\n')

test('Markdown styles, nested lists and unfinished code fences', () => {
  const rows = answerRows(
    '# 标题\n\n- **完成**\n  - `pwd`\n\n> 输出\n\n```js\n  **literal**',
    32,
  )
  const text = plain(rows)
  assert.match(text, /• 完成\n {2}• pwd/)
  assert.match(text, /│ 输出/)
  assert.match(text, /╭─ js\n│ {3}\*\*literal\*\*/)
  assert.ok(
    rows
      .flat()
      .some((part) => part.text === '完成' && part.attrs & TextAttributes.BOLD),
  )
  assert.ok(
    rows
      .flat()
      .some(
        (part) => part.text === 'pwd' && part.attrs & TextAttributes.UNDERLINE,
      ),
  )
})

test('Tables reflow without cutting wide graphemes or losing values', () => {
  const source =
    '| Name | Description | Count |\n|---|:---|---:|\n| **中文** | 👩‍💻开发工具说明 | 42 |'
  for (const cols of [16, 24, 45]) {
    const rows = answerRows(source, cols)
    assert.ok(rows.every((row) => width(plain([row])) <= cols))
    const text = plain(rows)
    assert.match(text, /中文/)
    assert.match(text, /👩‍💻/)
    assert.match(text, /42/)
    assert.equal(text.includes('┼'), cols !== 16)
  }
})

test('Replies start at the first column without a model label or extra row', () => {
  assert.equal(plain(answerRows('**Hello** world', 11)), 'Hello world')
  assert.equal(plain(answerRows('## Summary', 20)), 'Summary')
})
