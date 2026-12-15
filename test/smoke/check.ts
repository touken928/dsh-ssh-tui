import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import pty from 'node-pty'
import xterm from '@xterm/headless'

const home = mkdtempSync(join(tmpdir(), 'remote-ui-'))
const root = `${home}/project`
mkdirSync(`${root}/src`, { recursive: true })
writeFileSync(`${root}/hello.txt`, 'hello preview')
writeFileSync(`${root}/src/nested.txt`, 'inside')
writeFileSync(
  `${home}/ssh`,
  `#!/bin/sh
cd "${root}" || exit 1
[ -z "$DEEPSEEK_API_KEY" ] || exit 2
while [ "$1" != -- ]; do shift || exit 1; done
case "$3" in
  *fixture_wait*)
    trap 'touch stopped; exit 1' TERM
    touch started
    while true; do sleep 0.05; done ;;
esac
export SHELL=/bin/sh PS1='fixture> '
exec sh -c "$3"
`,
  { mode: 0o700 },
)

const display = new xterm.Terminal({
  cols: 100,
  rows: 26,
  allowProposedApi: true,
})

let launch = ['scripts/start.ts']
const bundleArg = process.argv[2]
if (bundleArg) {
  const cli = resolve('node_modules/@deepseek-ai/dsh/lib/bin.js')
  const env = { ...process.env, HOME: home, DSH_HOME: join(home, '.dsh') }
  const dsh = (...args: string[]): string =>
    execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
  dsh(
    '--profile',
    'ssh',
    '--from-default-profile',
    'sdk-minimal',
    '--dump-config',
  )
  dsh('plugin', '--profile', 'ssh', 'add', `file:${resolve(bundleArg)}`)
  const config = dsh('ssh', '--dump-config')
  assert.match(config, /# == dsh-ssh-tui/)
  assert.match(config, /- id: ssh-tui$/m)
  launch = [cli, 'ssh']
}

const app = pty.spawn(process.execPath, launch, {
  cols: 100,
  rows: 26,
  name: 'xterm-256color',
  env: {
    HOME: home,
    PATH: `${home}:${process.env.PATH ?? ''}`,
    LANG: 'en_US.UTF-8',
    DEEPSEEK_API_KEY: 'fixture',
    NODE_OPTIONS: `--import=${new URL('./model.ts', import.meta.url).href}`,
  },
})

app.onData((chunk) => display.write(chunk))
let ended = false
app.onExit(() => {
  ended = true
})

const send = (data: string): void => app.write(data)
const click = (x: number, y: number): void =>
  send(`\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`)

async function drag(
  x: number,
  y: number,
  toX: number,
  toY: number,
): Promise<void> {
  send(`\x1b[<0;${x};${y}M`)
  await sleep(40)
  send(`\x1b[<32;${toX};${toY}M`)
  await sleep(40)
  send(`\x1b[<0;${toX};${toY}m`)
  await sleep(120)
}

function frame(): string {
  const buffer = display.buffer.active
  return Array.from({ length: display.rows }, (_, i) =>
    buffer.getLine(buffer.viewportY + i)?.translateToString(true),
  ).join('\n')
}

async function wait(text: string, visible = true): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (frame().includes(text) === visible) {
      console.log('ok', visible ? 'show' : 'hide', text)
      return
    }
    if (ended) break
    await sleep(40)
  }
  throw new Error(`Expected ${text} visible=${visible}\n${frame()}`)
}

async function openFolder(): Promise<void> {
  click(6, 1)
  await wait('Connect SSH')
  click(10, 4)
  await wait('─ Open Folder ')
}

try {
  await wait('SSH alias')
  assert.match(frame().split('\n')[0] ?? '', /View.*Exit/)
  assert(!frame().includes(' exit '))
  send('\x1b')
  await sleep(180)
  assert(frame().includes('SSH alias'))
  send('fixture')
  await wait('fixture▏')
  click(67, 15)
  await wait('hello.txt')
  assert.match(frame().split('\n')[0] ?? '', /Workspace.*View/)
  assert.match(frame().split('\n').at(-1) ?? '', /╯$/)
  assert(display.buffer.active.getLine(2)?.getCell(8)?.isBgDefault())
  click(18, 1)
  await wait('Ctrl+B')
  click(19, 3)
  await wait('Folder View', false)
  send('\x02')
  await wait('Folder View')
  click(6, 3)
  await wait('nested.txt')
  send('\x1b[D')
  await wait('nested.txt', false)
  click(42, 25)
  await wait('│ ▏')
  send('draft')
  await wait('│ draft')
  click(6, 4)
  await wait('hello preview')
  assert.match(frame().split('\n')[1] ?? '', /Preview.*hello.txt.* exit /)
  click(96, 2)
  await wait('hello preview', false)
  assert(frame().includes('│ draft'))
  await openFolder()
  await wait('▸ src/')
  click(26, 10)
  await wait('No subfolders')
  click(22, 9)
  await wait('▸ src/')
  click(78, 6)
  await wait('Open Folder', false)
  assert(frame().includes('│ draft'))
  await openFolder()
  await wait('▸ src/')
  click(26, 10)
  await wait('No subfolders')
  click(74, 20)
  await wait('nested.txt')
  await openFolder()
  await wait('No subfolders')
  send(`\x15${root}\r`)
  await wait('hello.txt')
  click(18, 1)
  await wait('Ctrl+B')
  click(19, 4)
  await wait('─ Terminal ─')
  await openFolder()
  await wait('Open Folder')
  send('\x1b')
  await wait('Open Folder', false)
  send('cd src; printf "\\033[32mCOLOR_%s\\033[0m\\n" OK\r')
  await wait('COLOR_OK')
  const buffer = display.buffer.active
  const colorRow = Array.from({ length: display.rows }, (_, i) =>
    buffer.getLine(buffer.viewportY + i),
  ).find((line) => line?.translateToString().includes('COLOR_OK'))
  assert.equal(colorRow?.getCell(27)?.getFgColor(), 2)
  assert(colorRow?.getCell(27)?.isBgDefault())
  send("printf '\\344\\270\\255\\346\\226\\207\\n'\r")
  await wait('中文')
  send('\x00')
  await wait('─ Terminal ─', false)
  send('\x1b[96;5u')
  await wait('COLOR_OK')
  send('cat nested.txt; echo\r')
  await wait('inside')
  await drag(26, 6, 36, 6)
  send('stty size\r')
  await wait('8 61')
  assert(!frame().includes('Maximize') && !frame().includes('Collapse'))
  assert(!frame().split('\n').slice(15).join('').includes(root))
  send('\x02')
  await wait('Folder View', false)
  display.resize(110, 32)
  app.resize(110, 32)
  await sleep(400)
  send('stty size\r')
  await wait('10 106')
  send('sleep 20\r')
  await sleep(150)
  send('\x03')
  await sleep(100)
  send('echo SIGNAL_$((2+2))\r')
  await wait('SIGNAL_4')
  await drag(55, 21, 55, 16)
  send('stty size\r')
  await wait('15 106')
  send('\x04')
  await wait('Enter to retry')
  send('\r')
  await wait('Enter to retry', false)
  send('cat hello.txt\r')
  await wait('hello preview')
  assert.doesNotMatch(frame().split('\n')[15] ?? '', / exit /)
  send('\x00')
  await wait('─ Terminal ─', false)
  send('\x02')
  await wait('Folder View')
  click(44, 31)
  await wait('│ ▏')

  const divider = (): number =>
    frame()
      .split('\n')
      .findIndex((line) => line.includes('├'))
  const baseline = divider()
  send('hi\x1b[13;2u第二行')
  await wait('第二行▏')
  assert.equal(divider(), baseline - 1)
  send('\nthird')
  await wait('third▏')
  assert.equal(divider(), baseline - 2)
  send('\x1b[200~\r\n4\n5\n6\n7\n8\n9\nlast\x1b[201~')
  await wait('last▏')
  assert.equal(divider(), baseline - 7)
  assert(!frame().includes('│ hi'))
  send('\x1b[<64;45;26M')
  await wait('│ hi')
  send('!')
  await wait('last!▏')
  click(104, 31)

  const reviewChecks: readonly [string, string][] = [
    ['Read file', '1 – 2000'],
    ['Create or overwrite file', 'before'],
    ['Replace text', 'after'],
    ['Run command', 'cat new/file.txt'],
  ]
  for (const [title, body] of reviewChecks) {
    await wait(title)
    await wait(body)
    const rows = frame().split('\n')
    if (title === 'Replace text') {
      assert.match(frame(), /− {2}before/)
      assert.match(frame(), /\+ {2}after/)
    }
    assert(!frame().includes('oldText'))
    assert(
      rows.some(
        (line) =>
          line.includes('Esc  Deny') && line.includes('Enter  Allow once'),
      ),
    )
    const rowIndex = rows.findIndex((line) => line.includes('Allow once'))
    const rowLine = rows[rowIndex] ?? ''
    if (title === 'Read file') send('\r')
    else click(rowLine.indexOf('Allow once') + 1, rowIndex + 1)
  }

  await wait('REMOTE_OK')
  assert.equal(divider(), baseline)
  const history = frame().split('\n')
  assert(!frame().includes('You'))
  assert.doesNotMatch(frame(), /DeepSeek|┄/)
  const rowOf = (text: string): number =>
    history.findIndex((line) => line.includes(text))
  const firstTool = rowOf('◇ read')
  assert(rowOf(' hi ') > 0)
  assert.equal(firstTool, rowOf('last!') + 2)
  assert.equal(rowOf('◇ write'), firstTool + 1)
  assert.equal(rowOf('◇ edit'), firstTool + 2)
  assert.equal(rowOf('◇ bash'), firstTool + 3)
  assert.equal(rowOf('REMOTE_OK'), firstTool + 5)
  for (const text of ['第二行', 'last!']) {
    const i = history.findIndex((line) => line.includes(text))
    assert(i > 0)
    assert(!display.buffer.active.getLine(i)?.getCell(50)?.isBgDefault())
  }
  assert(
    display.buffer.active
      .getLine(history.findIndex((line) => line.includes('REMOTE_OK')))
      ?.getCell(50)
      ?.isBgDefault(),
  )
  await wait(' Send ')
  assert.match(frame().split('\n')[0] ?? '', /Clear +Exit/)
  send('pause_review\r')
  await wait('Read file')
  await wait(' Stop ')
  click(104, 31)
  await wait('Read file', false)
  await wait(' Send ')
  send('pause_ssh\r')
  await wait('fixture_wait')
  send('\r')
  for (let i = 0; i < 50 && !existsSync(`${root}/started`); i++) await sleep(40)
  assert(existsSync(`${root}/started`))
  click(104, 31)
  await wait(' Send ')
  for (let i = 0; i < 50 && !existsSync(`${root}/stopped`); i++) await sleep(40)
  assert(existsSync(`${root}/stopped`))
  send('pause_model\r')
  await wait(' Stop ')
  await wait('─ .. ')
  await wait('─ ... ')
  send('fresh_turn')
  await wait('fresh_turn▏')
  click(104, 31)
  await wait(' Send ')
  assert(frame().includes('REMOTE_OK'))
  click(99, 1)
  await wait('REMOTE_OK', false)
  assert(frame().includes('fresh_turn▏'))
  assert(frame().includes('hello.txt'))
  send('\r')
  await wait('RESET_OK')
  send('\x03')
  await sleep(200)
  assert(!ended)
  send('\x04')
  await sleep(150)
  assert(!ended)
  send('\x11')
  for (let i = 0; !ended && i < 60; i++) await sleep(50)
  assert(ended, 'Harness failed to stop')
} finally {
  if (!ended) app.kill()
  display.dispose()
  rmSync(home, { recursive: true, force: true })
}
