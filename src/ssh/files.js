import { quote, run } from './transport.js'

export async function browse(host, path, dir = true, signal) {
  const script = dir
    ? String.raw`test -r . && test -x . && pwd -P || exit 1
  for f in .[!.]* ..?* *; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    if [ -d "$f" ]; then printf 'd%s\0' "$f"; else printf 'f%s\0' "$f"; fi
  done`
    : 'test -f ' + quote(path) + ' && head -c 32768 < ' + quote(path)
  const { code, stdout, stderr } = await run(
    host,
    dir ? path : '.',
    script,
    signal,
  )
  if (code) throw Error(stderr || 'Cannot read path')
  if (!dir) return stdout.includes('\0') ? '[Binary file]' : stdout
  const i = stdout.indexOf('\n'),
    root = stdout.slice(0, i)
  if (i < 0 || !root.startsWith('/'))
    throw Error('Unexpected remote shell output')
  const entries = stdout
    .slice(i + 1)
    .split('\0')
    .filter(Boolean)
    .sort()
    .map((s) => ({
      name: s.slice(1),
      dir: s[0] === 'd',
      path: (root === '/' ? '' : root) + '/' + s.slice(1),
    }))
  return { root, entries }
}

// Transfer file contents over stdin so they never enter shell syntax or argv.
export async function fileTool(host, root, name, args, signal) {
  const { path, content, oldText, newText, offset = 1, limit = 2000 } = args
  if (!path || /[\0\r\n]/.test(path)) throw Error('Invalid path')
  const file = quote(path.startsWith('/') ? path : './' + path)
  async function checked(script, data) {
    const result = await run(
      host,
      root,
      'f=' + file + '\n' + script,
      signal,
      data,
    )
    if (result.code)
      throw Error(result.stderr.trim() || 'Remote file operation failed')
    if (!result.valid || result.stdout.includes('\0'))
      throw Error('Only UTF-8 text is supported')
    return result.stdout
  }
  if (name === 'read') {
    if (
      ![offset, limit, offset + limit].every(Number.isSafeInteger) ||
      offset < 1 ||
      limit < 1
    )
      throw Error('offset and limit must be positive integers')
    return checked(
      'test -f "$f" && sed -n "' +
        offset +
        ',' +
        (offset + limit - 1) +
        'p;' +
        (offset + limit - 1) +
        'q" < "$f"',
    )
  }
  let next = content,
    original = ''
  if (name === 'edit') {
    if (!oldText) throw Error('oldText cannot be empty')
    original = await checked('test -f "$f" && cat < "$f"')
    const i = original.indexOf(oldText)
    if (i < 0 || original.lastIndexOf(oldText) !== i)
      throw Error('Text not found or match not unique')
    next = original.slice(0, i) + newText + original.slice(i + oldText.length)
  } else if (name !== 'write') throw Error('Unknown tool')
  if (
    typeof next !== 'string' ||
    next.includes('\0') ||
    Buffer.byteLength(next) > 1048576
  )
    throw Error('Text must not exceed 1 MiB')
  const bytes = Buffer.byteLength(original)
  // Stage in the destination directory. Compare the exact pre-edit snapshot before replacement.
  await checked(
    `set -eu
d=$(dirname "$f")
mkdir -p "$d"
[ ! -L "$f" ] && { [ ! -e "$f" ] || [ -f "$f" ]; } || exit 1
stage=$(mktemp -d "$d/.dsh.XXXXXXXX")
tmp="$stage/file"
trap 'rm -f "$tmp" "$tmp.in"; rmdir "$stage"' EXIT
cat > "$tmp.in"
[ "$(wc -c < "$tmp.in")" -eq ${bytes + Buffer.byteLength(next)} ]
if [ -f "$f" ]; then cp -p "$f" "$tmp"; fi
tail -c +${bytes + 1} "$tmp.in" > "$tmp"
${bytes ? 'head -c ' + bytes + ' "$tmp.in" | cmp -s - "$f" || { echo "File changed" >&2; exit 1; }' : ''}
mv -f "$tmp" "$f"`,
    original + next,
  )
  return name + ' OK ' + path
}
