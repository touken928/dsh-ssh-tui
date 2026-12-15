import test from 'node:test'
import assert from 'node:assert/strict'
import { createReview } from '../src/ui/review.js'

test('Review cannot approve on repeat, while hidden, or after cancellation', async () => {
  const renderer = { width: 100, height: 32 }
  const review = createReview({ renderer, canvas: {}, draw() {} })
  const controller = new AbortController()
  const ask = (command = 'pwd') =>
    review.confirm({ name: 'bash', args: { command } }, controller.signal)
  assert.equal(await ask('pwd\x1b[2J'), false)
  const first = ask()
  assert.equal(await ask(), false)
  review.key({ name: 'return', repeated: true })
  review.key({ name: 'return', shift: true })
  assert.equal(review.active, true)
  renderer.width = 60
  review.key({ name: 'return' })
  assert.equal(await first, false)
  const second = ask()
  controller.abort()
  assert.equal(await second, false)
  assert.equal(review.active, false)
  review.dispose()
})
