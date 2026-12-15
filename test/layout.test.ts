import assert from 'node:assert/strict'
import test from 'node:test'
import { Composer } from '../src/ui/composer.ts'
import { fits, measure } from '../src/ui/layout.ts'

test('Resizing after dragging keeps the composer, terminal and chat in bounds', () => {
  const input = new Composer()
  input.insert('long text\n'.repeat(20))
  for (const width of [66, 110, 220]) {
    for (const height of [17, 26, 50]) {
      for (const sidebar of [true, false]) {
        for (const termOpen of [true, false]) {
          const viewport = { width, height }
          const layout = measure(
            viewport,
            { sidebar, termOpen, terminalHeight: 60, sidebarWidth: 200 },
            input,
          )
          assert.ok(fits(viewport))
          assert.equal(layout.left + layout.cols, width)
          assert.ok(layout.cols >= 36)
          assert.ok(layout.inputTop >= 3)
          assert.equal(layout.inputTop + layout.inputRows + 1, layout.inputEnd)
          assert.equal(layout.inputEnd, termOpen ? layout.termY : height - 1)
          assert.equal(layout.termRows + layout.termY, height)
        }
      }
    }
  }
  assert.equal(fits({ width: 65, height: 40 }), false)
})
