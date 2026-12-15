import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const defaultHome = join(homedir(), '.dsh-ssh-tui')
const dataHome =
  [
    defaultHome,
    join(homedir(), '.dsh-remote-ssh'),
    join(homedir(), '.dsh-remote-tui'),
  ].find((path) => existsSync(path)) ?? defaultHome

const cwd = mkdtempSync(join(tmpdir(), 'ssh-tui-'))
const rootDir = join(import.meta.dirname, '..')
const patch = join(rootDir, 'cordis.patch.yml')
const cli = join(rootDir, 'node_modules/@deepseek-ai/dsh/lib/bin.js')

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
    cwd,
    stdio: ['inherit', 'inherit', 'pipe'],
    env: { ...process.env, DSH_HOME: dataHome },
  },
)

// Harness diagnostics must not scroll the terminal behind OpenTUI's frame.
let diagnostics = ''
child.stderr.setEncoding('utf8')
child.stderr.on('data', (chunk: string) => {
  diagnostics = (diagnostics + chunk).slice(-65_536)
})

child.on('close', (code) => {
  if (diagnostics) process.stderr.write(diagnostics)
  try {
    rmdirSync(cwd)
  } catch {}
  process.exitCode = code ?? 1
})
