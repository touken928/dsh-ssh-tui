import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createScreen } from '../src/ui/screen.ts'
import { clean } from '../src/ui/text.ts'

test('Initial SSH cannot be dismissed, but the toolbar can quit', async () => {
  const t = await createTestRenderer({ width: 100, height: 26 })
  const { promise, resolve } = Promise.withResolvers<void>()
  const ui = await createScreen({
    signal: new AbortController().signal,
    exit: resolve,
    renderer: t.renderer,
  })
  try {
    await t.renderOnce()
    t.mockInput.pressEscape()
    await t.mockMouse.click(71, 10)
    await t.renderOnce()
    assert.match(t.captureCharFrame(), /SSH alias/)
    assert.doesNotMatch(t.captureCharFrame(), / exit /)
    await t.mockMouse.click(96, 0)
    await promise
  } finally {
    await ui.close()
  }
})

test('OpenTUI dialog, sidebar, approval controls and teardown', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ui-test-'))
  const originalPath = process.env.PATH
  writeFileSync(join(dir, 'ssh'), '#!/bin/sh\necho /project\n', { mode: 0o700 })
  process.env.PATH = `${dir}:${originalPath ?? ''}`
  ctx.after(() => {
    process.env.PATH = originalPath
    rmSync(dir, { recursive: true, force: true })
  })

  const t = await createTestRenderer({ width: 100, height: 26 })
  const controller = new AbortController()
  const connected = Promise.withResolvers<void>()
  const ui = await createScreen({
    signal: controller.signal,
    connect: async () => connected.resolve(),
    renderer: t.renderer,
  })
  const capture = async (): Promise<string> => {
    await t.renderOnce()
    return t.captureCharFrame()
  }

  try {
    assert.match(await capture(), /Connect SSH/)
    await t.mockInput.typeText('fixture')
    t.mockInput.pressEnter()
    await connected.promise
    await t.waitForFrame((frame) => frame.includes('/project'))
    assert.doesNotMatch(await capture(), / exit /)
    await t.mockMouse.click(5, 0)
    assert.match(await capture(), /Open Folder/)
    await t.mockMouse.click(5, 2)
    assert.match(await capture(), /SSH alias/)
    await t.mockMouse.click(71, 10)
    await capture()
    t.mockInput.pressKey('b', { ctrl: true })
    assert.doesNotMatch(await capture(), /Folder View/)
    t.mockInput.pressKey('b', { ctrl: true })
    assert.match(await capture(), /Folder View/)
    await t.mockMouse.drag(25, 5, 42, 5)
    assert.match((await capture()).split('\n')[1] ?? '', /─{24,}┬/)
    t.mockInput.pressKey('b', { ctrl: true })
    await capture()
    t.mockInput.pressKey('b', { ctrl: true })
    assert.match((await capture()).split('\n')[1] ?? '', /─{24,}┬/)
    await t.mockMouse.drag(42, 5, 25, 5)
    ui.stream('## Summary\n\n- **hel')
    ui.stream('lo** world')
    await new Promise((resolve) => setTimeout(resolve, 60)) // Allow the 50 ms stream redraw to run.
    await t.waitForFrame((frame) => frame.includes('• hello world'))
    assert.doesNotMatch(await capture(), /## Summary|\*\*hello/)
    ui.stream(null)
    ui.answer('## Summary\n\n- **hello** world')
    ui.log('**literal**', true)
    const chat = await capture()
    assert.match(chat, /• hello world/)
    assert.match(chat, /\*\*literal\*\*/)

    const approve = (command: string): Promise<boolean> =>
      ui.confirm(
        { name: 'bash', args: { command }, root: '/project', host: 'fixture' },
        controller.signal,
      )
    const first = approve('git status')
    assert.match(await capture(), /git status/)
    await t.mockMouse.click(
      65,
      (await capture()).split('\n').findIndex((line) => line.includes('Deny')),
    )
    assert.equal(await first, false)
    const once = approve('pwd')
    t.mockInput.pressEnter()
    assert.equal(await once, true)
    const next = approve('ls')
    assert.match(await capture(), /Enter {2}Allow once/)
    t.mockInput.pressEscape()
    assert.equal(await next, false)
    const second = approve('pwd')
    t.mockInput.pressKey('\x1b[19~')
    assert.match(await capture(), /Enter {2}Allow once/)
    t.mockInput.pressEscape()
    assert.equal(await second, false)

    t.resize(66, 17)
    await capture()
    const review = approve(
      'echo first\n' + 'echo middle\n'.repeat(18) + 'echo last',
    )
    const head = await capture()
    assert.match(head, /echo first/)
    assert.doesNotMatch(head, /echo last/)
    t.mockInput.pressKey('\x1b[6~')
    assert.match(await capture(), /echo middle/)
    t.mockInput.pressKey('\x1b[F')
    const end = await capture()
    assert.match(end, /echo last/)
    assert.match(end, /Esc {2}Deny.*Enter {2}Allow once/)
    t.mockInput.pressEscape()
    assert.equal(await review, false)
    const third = approve('ls')
    controller.abort()
    assert.equal(await third, false)
    assert(!clean('\x1b[2J').includes('\x1b'))

    t.resize(66, 17)
    const lines = (await capture()).trimEnd().split('\n')
    assert.match(lines[0] ?? '', /Workspace.*View/)
    assert.match(lines[1] ?? '', /Folder View/)
    assert.match(lines.at(-1) ?? '', /╯$/)
    assert.doesNotMatch(lines.join(''), /Ctrl\+/)
    t.mockInput.pressKey('\x1b[21~')
    assert.match(await capture(), /Open Folder/)
    t.mockInput.pressArrow('right')
    assert.match(await capture(), /Terminal.*Ctrl/)
    t.mockInput.pressEnter()
    assert.doesNotMatch(await capture(), /Folder View/)
    t.mockInput.pressKey('b', { ctrl: true })
    await capture()
    await t.mockMouse.click(5, 0)
    assert.match(await capture(), /Open Folder/)
    await t.mockMouse.click(38, 9)
    assert.doesNotMatch(await capture(), /Open Folder/)
    t.resize(56, 12)
    assert.match(await capture(), /Resize terminal/)
    t.resize(110, 32)
    assert.match(await capture(), /Folder View/)
  } finally {
    await ui.close()
  }
})
