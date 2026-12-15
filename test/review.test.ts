import assert from 'node:assert/strict'
import test from 'node:test'
import { Canvas } from '../src/ui/canvas.ts'
import { ReviewDialog } from '../src/ui/review.ts'

test('Review cannot approve on repeat, while hidden, or after cancellation', async () => {
  const viewport = { width: 100, height: 32 }
  const review = new ReviewDialog({
    canvas: new Canvas(),
    viewport,
    draw() {},
    stop() {},
  })
  const controller = new AbortController()
  const ask = (command = 'pwd'): Promise<boolean> =>
    review.confirm(
      { name: 'bash', args: { command }, host: 'fixture', root: '/project' },
      controller.signal,
    )

  assert.equal(await ask('pwd\x1b[2J'), false)
  const first = ask()
  assert.equal(await ask(), false)
  review.key({ name: 'return', repeated: true })
  review.key({ name: 'return', shift: true })
  assert.equal(review.active, true)
  viewport.width = 60
  review.key({ name: 'return' })
  assert.equal(await first, false)
  const second = ask()
  controller.abort()
  assert.equal(await second, false)
  assert.equal(review.active, false)
  review.dispose()
})
