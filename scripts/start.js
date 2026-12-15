import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'

const home = join(homedir(), '.dsh-ssh-tui')
const dataHome =
  [
    home,
    join(homedir(), '.dsh-remote-ssh'),
    join(homedir(), '.dsh-remote-tui'),
  ].find((path) => existsSync(path)) ?? home

const dir = mkdtempSync(join(tmpdir(), 'ssh-tui-'))
const patch = join(import.meta.dirname, '..', 'cordis.patch.yml')
const cli = join(
  import.meta.dirname,
  '..',
  'node_modules/@deepseek-ai/dsh/lib/bin.js',
)
const child = spawn(
  process.execPath,
  [
    '--experimental-ffi',
    '--disable-warning=ExperimentalWarning',
    cli,
    'sdk-minimal',
    '--patch',
    patch,
  ],
  {
    cwd: dir,
    stdio: ['inherit', 'inherit', 'pipe'],
    env: { ...process.env, DSH_HOME: dataHome },
  },
)
// Harness diagnostics must not scroll the terminal behind OpenTUI's frame.
let diagnostics = ''
child.stderr.setEncoding('utf8')
child.stderr.on('data', (chunk) => {
  diagnostics = (diagnostics + chunk).slice(-65536)
})
child.on('close', (code) => {
  if (diagnostics) process.stderr.write(diagnostics)
  try {
    rmdirSync(dir)
  } catch {}
  process.exitCode = code ?? 1
})
