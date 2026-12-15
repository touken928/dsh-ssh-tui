import { spawn } from 'node:child_process'

export const MAX_OUTPUT_BYTES = 1024 * 1024
const DEFAULT_TIMEOUT_MS = 120_000
const ALLOWED_ENV_KEYS = [
  'HOME',
  'PATH',
  'USER',
  'SSH_AUTH_SOCK',
  'LANG',
] as const
const HOST_PATTERN = /^(?:[\w.~-]+@)?[a-zA-Z0-9_][\w.:-]*$/

export interface SshResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
  readonly validUtf8: boolean
}

export function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

export function sshTarget(
  host: string,
  root: string,
  interactive = false,
): string[] {
  if (!HOST_PATTERN.test(host) || host.startsWith('-')) {
    throw new Error('SSH alias or user@host')
  }
  if (root !== '.' && !root.startsWith('/')) {
    throw new Error('Enter an absolute remote path')
  }
  return [
    interactive ? '-tt' : '-T',
    '-oBatchMode=yes',
    '-oStrictHostKeyChecking=yes',
    '-oConnectTimeout=10',
    '-oClearAllForwardings=yes',
    '-oForwardAgent=no',
    '-oSendEnv=-*',
    '-oEscapeChar=none',
    '--',
    host,
  ]
}

export function sshEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of ALLOWED_ENV_KEYS) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return env
}

export function run(
  host: string,
  root: string,
  script: string,
  signal?: AbortSignal,
  stdin?: string,
): Promise<SshResult> {
  const target = sshTarget(host, root)
  const command = 'cd ' + quote(root) + ' || exit 1\n' + script
  const signals = [AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]
  if (signal) signals.push(signal)

  return new Promise<SshResult>((resolve, reject) => {
    const child = spawn('ssh', [...target, 'sh -c ' + quote(command)], {
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      signal: AbortSignal.any(signals),
      env: sshEnv(),
    })

    if (child.stdin) {
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') reject(error)
      })
      child.stdin.end(stdin)
    }

    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    const collect = (bucket: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT_BYTES) child.kill()
      else bucket.push(chunk)
    }

    child.stdout?.on('data', collect(out))
    child.stderr?.on('data', collect(err))
    child.on('error', reject)
    child.on('close', (code) => {
      if (size > MAX_OUTPUT_BYTES) {
        reject(new Error('Output exceeds 1 MiB. Narrow the request.'))
        return
      }
      const stderr = Buffer.concat(err).toString()
      if (code === 255 || code === null) {
        reject(new Error(stderr || 'SSH disconnected'))
        return
      }
      const bytes = Buffer.concat(out)
      const stdout = bytes.toString()
      resolve({
        code,
        stdout,
        stderr,
        validUtf8: Buffer.from(stdout).equals(bytes),
      })
    })
  })
}
