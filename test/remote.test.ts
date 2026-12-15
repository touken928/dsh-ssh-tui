import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  browseDirectory,
  executeFileTool,
  readPreview,
} from '../src/ssh/files.ts'
import { run } from '../src/ssh/transport.ts'

test('SSH transport and remote file operations', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'ssh-test-'))
  const originalPath = process.env.PATH
  t.after(() => {
    process.env.PATH = originalPath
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
  process.env.PATH = `${temp}:${originalPath ?? ''}`

  const dir = join(temp, "it's a $project")
  mkdirSync(dir)
  mkdirSync(join(dir, '远程'))
  writeFileSync(join(dir, "a'; echo bad; #"), 'hello')
  writeFileSync(join(dir, '.bin'), 'a\0b')

  const { entries } = await browseDirectory('fixture', dir)
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ['远程', '.bin', "a'; echo bad; #"],
  )
  const [subDir, binFile, textFile] = entries
  assert.ok(subDir && binFile && textFile)
  assert.equal(await readPreview('fixture', textFile.path), 'hello')
  assert.equal(await readPreview('fixture', binFile.path), '[Binary file]')
  assert.deepEqual((await browseDirectory('fixture', subDir.path)).entries, [])

  assert.equal((await run('fixture', dir, 'echo ok > result')).code, 0)
  assert.equal(await readPreview('fixture', `${dir}/result`), 'ok\n')

  const path = "new dir/it's $test"
  await executeFileTool('fixture', dir, {
    name: 'write',
    args: { path, content: 'hi\nhi\nremote\n' },
  })
  assert.equal(
    await executeFileTool('fixture', dir, {
      name: 'read',
      args: { path, offset: 2, limit: 1 },
    }),
    'hi\n',
  )
  await assert.rejects(
    executeFileTool('fixture', dir, {
      name: 'edit',
      args: { path, oldText: 'hi', newText: 'x' },
    }),
    /not unique/,
  )
  await assert.rejects(
    executeFileTool('fixture', dir, {
      name: 'edit',
      args: { path, oldText: 'missing', newText: 'x' },
    }),
    /not found/,
  )
  await executeFileTool('fixture', dir, {
    name: 'edit',
    args: { path, oldText: 'remote', newText: '$& $(pwd)' },
  })
  assert.equal(
    await executeFileTool('fixture', dir, { name: 'read', args: { path } }),
    'hi\nhi\n$& $(pwd)\n',
  )
  await executeFileTool('fixture', dir, {
    name: 'write',
    args: { path, content: '' },
  })
  assert.equal(
    await executeFileTool('fixture', dir, { name: 'read', args: { path } }),
    '',
  )
  await assert.rejects(
    executeFileTool('fixture', dir, {
      name: 'read',
      args: { path, offset: 0 },
    }),
  )

  await assert.rejects(browseDirectory('offline', dir), /SSH/)
  await assert.rejects(browseDirectory('-oProxyCommand=x', dir), /alias/)
  await assert.rejects(
    browseDirectory('fixture', 'relative'),
    /absolute remote path/,
  )
  await assert.rejects(browseDirectory('fixture', `${dir}/missing`))
})
