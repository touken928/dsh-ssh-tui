import type {
  DirectoryListing,
  FileToolCall,
  RemoteEntry,
  RemoteFs,
} from '../types.ts'
import { MAX_OUTPUT_BYTES, quote, run } from './transport.ts'

const PREVIEW_MAX_BYTES = 32_768
const DEFAULT_READ_LIMIT = 2_000
const LIST_DIR_SCRIPT = String.raw`test -r . && test -x . && pwd -P || exit 1
for f in .[!.]* ..?* *; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  if [ -d "$f" ]; then printf 'd%s\0' "$f"; else printf 'f%s\0' "$f"; fi
done`

export async function browseDirectory(
  host: string,
  path: string,
  signal?: AbortSignal,
): Promise<DirectoryListing> {
  const { code, stdout, stderr } = await run(
    host,
    path,
    LIST_DIR_SCRIPT,
    signal,
  )
  if (code) throw new Error(stderr || 'Cannot read path')

  const newline = stdout.indexOf('\n')
  const root = stdout.slice(0, newline)
  if (newline < 0 || !root.startsWith('/')) {
    throw new Error('Unexpected remote shell output')
  }

  const prefix = root === '/' ? '' : root
  const entries: RemoteEntry[] = stdout
    .slice(newline + 1)
    .split('\0')
    .filter(Boolean)
    .sort()
    .map((raw) => {
      const name = raw.slice(1)
      return { name, dir: raw[0] === 'd', path: `${prefix}/${name}` }
    })
  return { root, entries }
}

export async function readPreview(
  host: string,
  path: string,
  signal?: AbortSignal,
): Promise<string> {
  const escaped = quote(path)
  const script = `test -f ${escaped} && head -c ${PREVIEW_MAX_BYTES} < ${escaped}`
  const { code, stdout, stderr } = await run(host, '.', script, signal)
  if (code) throw new Error(stderr || 'Cannot read path')
  return stdout.includes('\0') ? '[Binary file]' : stdout
}

export const remoteFs: RemoteFs = { browseDirectory, readPreview }

async function runFileScript(
  host: string,
  root: string,
  fileArg: string,
  script: string,
  signal?: AbortSignal,
  stdin?: string,
): Promise<string> {
  const result = await run(host, root, `f=${fileArg}\n${script}`, signal, stdin)
  if (result.code) {
    throw new Error(result.stderr.trim() || 'Remote file operation failed')
  }
  if (!result.validUtf8 || result.stdout.includes('\0')) {
    throw new Error('Only UTF-8 text is supported')
  }
  return result.stdout
}

// Transfer file contents over stdin so they never enter shell syntax or argv.
async function writeAtomic(
  host: string,
  root: string,
  fileArg: string,
  next: string,
  original: string,
  signal?: AbortSignal,
): Promise<void> {
  if (next.includes('\0') || Buffer.byteLength(next) > MAX_OUTPUT_BYTES) {
    throw new Error('Text must not exceed 1 MiB')
  }
  const originalBytes = Buffer.byteLength(original)
  const totalBytes = originalBytes + Buffer.byteLength(next)
  const verifyOriginal = originalBytes
    ? `head -c ${originalBytes} "$tmp.in" | cmp -s - "$f" || { echo "File changed" >&2; exit 1; }`
    : ''

  // Stage in the destination directory and verify the pre-edit snapshot before replacing.
  await runFileScript(
    host,
    root,
    fileArg,
    `set -eu
d=$(dirname "$f")
mkdir -p "$d"
[ ! -L "$f" ] && { [ ! -e "$f" ] || [ -f "$f" ]; } || exit 1
stage=$(mktemp -d "$d/.dsh.XXXXXXXX")
tmp="$stage/file"
trap 'rm -f "$tmp" "$tmp.in"; rmdir "$stage"' EXIT
cat > "$tmp.in"
[ "$(wc -c < "$tmp.in")" -eq ${totalBytes} ]
if [ -f "$f" ]; then cp -p "$f" "$tmp"; fi
tail -c +${originalBytes + 1} "$tmp.in" > "$tmp"
${verifyOriginal}
mv -f "$tmp" "$f"`,
    signal,
    original + next,
  )
}

export async function executeFileTool(
  host: string,
  root: string,
  call: FileToolCall,
  signal?: AbortSignal,
): Promise<string> {
  const { path } = call.args
  if (!path || /[\0\r\n]/.test(path)) throw new Error('Invalid path')
  const fileArg = quote(path.startsWith('/') ? path : './' + path)

  switch (call.name) {
    case 'read': {
      const offset = call.args.offset ?? 1
      const limit = call.args.limit ?? DEFAULT_READ_LIMIT
      if (
        ![offset, limit, offset + limit].every(Number.isSafeInteger) ||
        offset < 1 ||
        limit < 1
      ) {
        throw new Error('offset and limit must be positive integers')
      }
      const end = offset + limit - 1
      return runFileScript(
        host,
        root,
        fileArg,
        `test -f "$f" && sed -n "${offset},${end}p;${end}q" < "$f"`,
        signal,
      )
    }
    case 'edit': {
      const { oldText, newText } = call.args
      if (!oldText) throw new Error('oldText cannot be empty')
      const original = await runFileScript(
        host,
        root,
        fileArg,
        'test -f "$f" && cat < "$f"',
        signal,
      )
      const index = original.indexOf(oldText)
      if (index < 0 || original.lastIndexOf(oldText) !== index) {
        throw new Error('Text not found or match not unique')
      }
      const next =
        original.slice(0, index) +
        newText +
        original.slice(index + oldText.length)
      await writeAtomic(host, root, fileArg, next, original, signal)
      return `edit OK ${path}`
    }
    case 'write': {
      await writeAtomic(host, root, fileArg, call.args.content, '', signal)
      return `write OK ${path}`
    }
  }
}
