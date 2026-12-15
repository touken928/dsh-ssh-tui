// Hit testing and painting must agree about the minimum usable viewport.
export const minWidth = 66
export const minHeight = 17
export const fits = ({ width, height }) =>
  width >= minWidth && height >= minHeight

export function measure(
  { width, height },
  { sidebar, sidebarWidth, termOpen, terminalHeight },
  composer,
) {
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
