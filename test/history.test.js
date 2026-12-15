import test from 'node:test'
import assert from 'node:assert/strict'
import { History } from '../src/ui/history.js'
import { wrap, tail } from '../src/ui/text.js'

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
  const h = new History()
  h.stream('**part')
  h.stream('ial**')
  const displayed = h.rows(20)
  assert.equal(displayed[0][0].text, 'partial')
  h.finishStream()
  assert.deepEqual(h.rows(20), displayed)
  h.stream('transient')
  h.stream(null)
  h.add('final', 'answer')
  h.finishStream()
  assert.equal(h.rows(20).length, 3)
  h.stream('stale')
  h.clear()
  assert.deepEqual(h.rows(20), [])
  assert.deepEqual(h.rows(10), [])
})

test('Preview and path clipping preserve grapheme boundaries', () => {
  assert.deepEqual(wrap('中文👩‍💻e\u0301', 4), ['中文', '👩‍💻e\u0301'])
  assert.equal(tail('/project/👩‍💻', 3), '…👩‍💻')
})
