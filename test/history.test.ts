import assert from 'node:assert/strict'
import test from 'node:test'
import { History } from '../src/ui/history.ts'
import { dropLastGrapheme, tail, wrap } from '../src/ui/text.ts'

test('History keeps adjacent operations together and reflows from source', () => {
  const history = new History()
  history.add('**user**', 'user')
  history.add('read', 'event')
  history.add('edit', 'event')
  const original = history.rows(20)
  assert.deepEqual(original, [{ line: '**user**' }, null, 'read', 'edit'])
  assert.deepEqual(history.rows(6), [
    { line: '**us' },
    { line: 'er**' },
    null,
    'read',
    'edit',
  ])
  assert.deepEqual(history.rows(20), original)
})

test('Only unfinished streams are committed on interruption, and Clear discards both buffers', () => {
  const history = new History()
  history.stream('**part')
  history.stream('ial**')
  const displayed = history.rows(20)
  const firstRow = displayed[0]
  assert.ok(Array.isArray(firstRow))
  assert.equal(firstRow[0]?.text, 'partial')
  history.finishStream()
  assert.deepEqual(history.rows(20), displayed)
  history.stream('transient')
  history.stream(null)
  history.add('final', 'answer')
  history.finishStream()
  assert.equal(history.rows(20).length, 3)
  history.stream('stale')
  history.clear()
  assert.deepEqual(history.rows(20), [])
  assert.deepEqual(history.rows(10), [])
})

test('Preview, path clipping and backspace preserve grapheme boundaries', () => {
  assert.deepEqual(wrap('中文👩‍💻e\u0301', 4), ['中文', '👩‍💻e\u0301'])
  assert.equal(tail('/project/👩‍💻', 3), '…👩‍💻')
  assert.equal(dropLastGrapheme('a👩‍💻'), 'a')
  assert.equal(dropLastGrapheme('e\u0301'), '')
})
