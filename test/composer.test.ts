import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Composer } from '../src/ui/composer.ts'

test('visual wrapping keeps original text and grapheme boundaries', () => {
  const composer = new Composer()
  composer.insert('中文🌍a\n\nend')
  composer.layout(4, 8)
  assert.deepEqual(composer.visible(false), ['中文', '🌍a', '', 'end'])
  composer.place(1, 0)
  composer.layout(4, 8)
  composer.edit({ name: 'backspace' })
  assert.equal(composer.text, '中🌍a\n\nend')
  composer.layout(4, 8)
  composer.edit({ name: 'delete' })
  assert.equal(composer.text, '中a\n\nend')
  composer.layout(4, 8)
  composer.edit({ name: 'linefeed' })
  assert.equal(composer.text, '中\na\n\nend')
})

test('scroll, move, resize and clear the draft', () => {
  const composer = new Composer()
  composer.insert('ab\ncd\nef\ngh')
  assert.equal(composer.layout(10, 2), 2)
  assert.deepEqual(composer.visible(true), ['ef', 'gh▏'])
  composer.scroll(-2)
  composer.layout(10, 2)
  assert.deepEqual(composer.visible(true), ['ab', 'cd'])
  composer.edit({ name: 'up' })
  composer.layout(10, 2)
  assert.deepEqual(composer.visible(true), ['cd', 'ef▏'])
  composer.edit({ name: 'return', shift: true })
  composer.layout(10, 5)
  assert.deepEqual(composer.visible(true), ['ab', 'cd', 'ef', '▏', 'gh'])
  composer.clear()
  assert.equal(composer.layout(10, 5), 1)
})
