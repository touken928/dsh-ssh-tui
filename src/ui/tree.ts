import type { FilePreview, RemoteEntry, RemoteFs } from '../types.ts'
import { Style, type Canvas } from './canvas.ts'
import { clamp } from './text.ts'

interface TreeNode extends RemoteEntry {
  readonly depth: number
  open: boolean
}

export interface TreePaneOptions {
  readonly canvas: Canvas
  readonly remote: RemoteFs
  readonly signal: AbortSignal
  readonly onActivate: () => void
}

// Visible nodes are stored in preorder so descendants occupy one contiguous range.
export class TreePane {
  readonly #canvas: Canvas
  readonly #remote: RemoteFs
  readonly #signal: AbortSignal
  readonly #onActivate: () => void
  #nodes: TreeNode[] = []
  #index = 0
  #first = 0

  constructor({ canvas, remote, signal, onActivate }: TreePaneOptions) {
    this.#canvas = canvas
    this.#remote = remote
    this.#signal = signal
    this.#onActivate = onActivate
  }

  reset(entries: readonly RemoteEntry[]): void {
    this.#nodes = entries.map((entry) => ({ ...entry, depth: 0, open: false }))
    this.#index = 0
    this.#first = 0
  }

  scroll(step: number): void {
    this.#first += step
  }

  move(step: number): void {
    this.#index = clamp(this.#index + step, this.#nodes.length - 1)
  }

  reveal(height: number): void {
    this.#first = clamp(this.#first, this.#index)
    this.#first = Math.max(this.#first, this.#index - height + 1)
  }

  async select(key: string, host: string): Promise<FilePreview | undefined> {
    const node = this.#nodes[this.#index]
    if (!node) return undefined

    if (key === 'left' && !node.open) {
      if (!node.depth) return undefined
      while (this.#index > 0) {
        const current = this.#nodes[this.#index]
        if (!current || current.depth < node.depth) break
        this.#index--
      }
      return undefined
    }

    if (!node.dir) {
      const text = await this.#remote.readPreview(host, node.path, this.#signal)
      return { name: node.name, text }
    }

    if (node.open) {
      if (key === 'right') return undefined
      let end = this.#index + 1
      while (end < this.#nodes.length) {
        const descendant = this.#nodes[end]
        if (!descendant || descendant.depth <= node.depth) break
        end++
      }
      this.#nodes.splice(this.#index + 1, end - this.#index - 1)
    } else {
      const { entries } = await this.#remote.browseDirectory(
        host,
        node.path,
        this.#signal,
      )
      const children: TreeNode[] = entries.map((entry) => ({
        ...entry,
        depth: node.depth + 1,
        open: false,
      }))
      this.#nodes.splice(this.#index + 1, 0, ...children)
    }

    node.open = !node.open
    return undefined
  }

  paint(leftWidth: number, height: number, focused: boolean): void {
    const canvas = this.#canvas
    canvas.box(
      0,
      1,
      leftWidth + 1,
      height - 1,
      leftWidth >= 16 ? 'Folder View' : 'Files',
      focused,
    )

    const visibleRows = height - 3
    this.#first = clamp(this.#first, this.#nodes.length - visibleRows)
    for (let i = 0; i < visibleRows; i++) {
      const rowIndex = this.#first + i
      const node = this.#nodes[rowIndex]
      if (!node) break
      const marker = node.dir ? (node.open ? '▾ ' : '▸ ') : '· '
      const pointer = rowIndex === this.#index ? '›' : ' '
      const style =
        rowIndex === this.#index
          ? Style.ACCENT
          : node.dir
            ? Style.BOLD
            : Style.PLAIN
      canvas.label(
        1,
        2 + i,
        pointer + '  '.repeat(node.depth) + marker + node.name,
        leftWidth - 1,
        style,
      )
      canvas.hit(1, 2 + i, leftWidth - 1, 1, () => {
        this.#index = rowIndex
        this.#onActivate()
      })
    }
  }
}
