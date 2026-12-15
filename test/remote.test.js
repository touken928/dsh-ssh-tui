import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browse, fileTool } from '../src/ssh/files.js'
import { run } from '../src/ssh/transport.js'
test('SSH transport and remote file operations', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'ssh-test-'))
  const original = process.env.PATH
  t.after(() => {
    process.env.PATH = original
    rmSync(temp, { recursive: true, force: true })
  })
  writeFileSync(
    join(temp, 'ssh'),
    `#!/bin/sh
while [ "$1" != "--" ]; do shift || exit 1; done
[ "$2" = fixture ] || exit 255
[ -z "$DEEPSEEK_API_KEY" ] || exit 2
exec sh -c "$3"
`,
    { mode: 0o700 },
  )
  process.env.PATH = temp + ':' + original
  const dir = join(temp, "it's a $project")
  mkdirSync(dir)
  mkdirSync(join(dir, '远程'))
  writeFileSync(join(dir, "a'; echo bad; #"), 'hello')
  writeFileSync(join(dir, '.bin'), 'a\0b')
  const { entries } = await browse('fixture', dir)
  assert.deepEqual(
    entries.map((n) => n.name),
    ['远程', '.bin', "a'; echo bad; #"],
  )
  assert.equal(await browse('fixture', entries[2].path, false), 'hello')
  assert.equal(await browse('fixture', entries[1].path, false), '[Binary file]')
  assert.deepEqual((await browse('fixture', entries[0].path)).entries, [])
  assert.equal((await run('fixture', dir, 'echo ok > result')).code, 0)
  assert.equal(await browse('fixture', dir + '/result', false), 'ok\n')
  const path = "new dir/it's $test"
  const file = (name, args) => fileTool('fixture', dir, name, { path, ...args })
  await file('write', { content: 'hi\nhi\nremote\n' })
  assert.equal(await file('read', { offset: 2, limit: 1 }), 'hi\n')
  await assert.rejects(
    file('edit', { oldText: 'hi', newText: 'x' }),
    /not unique/,
  )
  await assert.rejects(
    file('edit', { oldText: 'missing', newText: 'x' }),
    /not found/,
  )
  await file('edit', { oldText: 'remote', newText: '$& $(pwd)' })
  assert.equal(await file('read', {}), 'hi\nhi\n$& $(pwd)\n')
  await file('write', { content: '' })
  assert.equal(await file('read', {}), '')
  await assert.rejects(file('read', { offset: 0 }))
  await assert.rejects(browse('offline', dir), /SSH/)
  await assert.rejects(browse('-oProxyCommand=x', dir), /alias/)
  await assert.rejects(browse('fixture', 'relative'), /absolute remote path/)
  await assert.rejects(browse('fixture', dir + '/missing'))
})
