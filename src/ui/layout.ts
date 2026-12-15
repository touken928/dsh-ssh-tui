import type { Composer } from './composer.ts'

// Hit testing and painting must agree about the minimum usable viewport.
export const MIN_WIDTH = 66
export const MIN_HEIGHT = 17

export interface Viewport {
  readonly width: number
  readonly height: number
}

export interface PaneState {
  readonly sidebar: boolean
  readonly sidebarWidth?: number | undefined
  readonly termOpen: boolean
  readonly terminalHeight?: number | undefined
}

export interface LayoutMetrics {
  readonly left: number
  readonly cols: number
  readonly termRows: number
  readonly termY: number
  readonly inputEnd: number
  readonly inputRows: number
  readonly inputTop: number
}

export function fits({ width, height }: Viewport): boolean {
  return width >= MIN_WIDTH && height >= MIN_HEIGHT
}

export function measure(
  { width, height }: Viewport,
  { sidebar, sidebarWidth, termOpen, terminalHeight }: PaneState,
  composer: Composer,
): LayoutMetrics {
  const left = sidebar
    ? Math.min(width - 36, sidebarWidth ?? Math.max(18, Math.floor(width / 4)))
    : 0
  const cols = width - left
  const termRows = termOpen
    ? Math.min(
        height - 9,
        terminalHeight ?? Math.max(6, Math.round(height * 0.38)),
      )
    : 0
  const termY = height - termRows
  // The top border of the terminal doubles as the input's bottom border.
  const inputEnd = termY - (termOpen ? 0 : 1)
  const inputRows = composer.layout(
    cols - 14,
    Math.min(8, Math.floor((inputEnd - 3) / 2)),
  )
  return {
    left,
    cols,
    termRows,
    termY,
    inputEnd,
    inputRows,
    inputTop: inputEnd - inputRows - 1,
  }
}
