import { spawn } from 'node:child_process'
export const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
export function sshTarget(host, root, interactive = false) {
  if (
    !/^(?:[\w.~-]+@)?[a-zA-Z0-9_][\w.:-]*$/.test(host) ||
    host.startsWith('-')
  )
    throw Error('SSH alias or user@host')
  if (root !== '.' && !root.startsWith('/'))
    throw Error('Enter an absolute remote path')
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
export function sshEnv() {
  return Object.fromEntries(
    ['HOME', 'PATH', 'USER', 'SSH_AUTH_SOCK', 'LANG']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  )
}
export function run(host, root, script, signal, data) {
  const target = sshTarget(host, root)
  const cmd = 'cd ' + quote(root) + ' || exit 1\n' + script
  return new Promise((resolve, reject) => {
    const p = spawn('ssh', [...target, 'sh -c ' + quote(cmd)], {
      stdio: [data === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      signal: AbortSignal.any([
        AbortSignal.timeout(120000),
        ...(signal ? [signal] : []),
      ]),
      env: sshEnv(),
    })
    if (p.stdin) {
      p.stdin.on('error', (e) => {
        if (e.code !== 'EPIPE') reject(e)
      })
      p.stdin.end(data)
    }
    const out = [],
      err = []
    let size = 0
    for (const [stream, target] of [
      [p.stdout, out],
      [p.stderr, err],
    ])
      stream.on('data', (chunk) => {
        size += chunk.length
        if (size > 1048576) p.kill()
        else target.push(chunk)
      })
    p.on('error', reject)
    p.on('close', (code) => {
      if (size > 1048576)
        return reject(Error('Output exceeds 1 MiB. Narrow the request.'))
      const stderr = Buffer.concat(err).toString()
      if (code === 255 || code === null)
        return reject(Error(stderr || 'SSH disconnected'))
      const bytes = Buffer.concat(out)
      const stdout = bytes.toString()
      resolve({
        code,
        stdout,
        stderr,
        valid: Buffer.from(stdout).equals(bytes),
      })
    })
  })
}
