import { browse } from '../ssh/files.js'
import { clamp } from './text.js'

// Visible nodes are in preorder. Descendants occupy one contiguous range.
export function createTree(canvas, signal, activate) {
  const { hit, label, box } = canvas
  let nodes = [],
    index = 0,
    first = 0
  async function select(key, host) {
    const n = nodes[index]
    if (!n) return
    if (key === 'left' && !n.open) {
      if (!n.depth) return
      while (nodes[index].depth >= n.depth) index--
      return
    }
    if (!n.dir) {
      return { name: n.name, text: await browse(host, n.path, false, signal) }
    }
    if (n.open) {
      if (key === 'right') return
      let end = index + 1
      while (nodes[end]?.depth > n.depth) end++
      nodes.splice(index + 1, end - index - 1)
    } else {
      const { entries } = await browse(host, n.path, true, signal)
      nodes = nodes.slice(0, index + 1).concat(
        entries.map((e) => ({ ...e, depth: n.depth + 1 })),
        nodes.slice(index + 1),
      )
    }
    n.open = !n.open
  }

  function paint(L, H, focused) {
    box(0, 1, L + 1, H - 1, L >= 16 ? 'Folder View' : 'Files', focused)

    const count = H - 3
    first = clamp(first, nodes.length - count)
    for (let i = 0; i < count; i++) {
      const j = first + i,
        n = nodes[j]
      if (!n) break
      const mark = n.dir ? (n.open ? '▾ ' : '▸ ') : '· '
      label(
        1,
        2 + i,
        (j === index ? '›' : ' ') + '  '.repeat(n.depth) + mark + n.name,
        L - 1,
        j === index ? 9 : n.dir ? 1 : 0,
      )
      hit(1, 2 + i, L - 1, 1, () => {
        index = j
        activate()
      })
    }
  }

  return {
    paint,
    reset(entries) {
      nodes = entries.map((entry) => ({ ...entry, depth: 0 }))
      index = first = 0
    },
    scroll(step) {
      first += step
    },
    move(step) {
      index = clamp(index + step, nodes.length - 1)
    },
    reveal(height) {
      first = clamp(first, index)
      first = Math.max(first, index - height + 1)
    },
    select,
  }
}
