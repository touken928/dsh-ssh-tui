import { answerRows, type StyledRow } from './markdown.ts'
import { clean, wrap } from './text.ts'

export type MessageKind = 'user' | 'answer' | 'event'

export interface UserHistoryRow {
  readonly line: string
}

export type HistoryRow = StyledRow | UserHistoryRow | string | null

interface HistoryMessage {
  readonly text: string
  readonly kind: MessageKind
  readonly gap: boolean
}

function renderMessage(
  { text, kind }: Pick<HistoryMessage, 'text' | 'kind'>,
  cols: number,
): HistoryRow[] {
  const value = text.replaceAll('\t', '    ')
  if (kind === 'answer') {
    return answerRows(clean(value.replaceAll('\r\n', '\n')), cols)
  }
  if (kind === 'user') {
    return wrap(value, cols - 2).map((line) => ({ line }))
  }
  return wrap(value, cols)
}

// Append only new rows at a fixed width. Keep the stream out of committed history.
export class History {
  #messages: HistoryMessage[] = []
  #rows: HistoryRow[] = []
  #cols = 0
  #live = ''
  #display: HistoryRow[] | null = null

  clear(): void {
    this.#messages = []
    this.#rows = []
    this.stream(null)
  }

  add(text: string, kind: MessageKind): void {
    const previous = this.#messages.at(-1)
    const message: HistoryMessage = {
      text,
      kind,
      gap: Boolean(previous && (kind !== 'event' || previous.kind !== 'event')),
    }
    this.#messages.push(message)
    if (this.#cols) this.#append(message)
    this.#display = null
  }

  #append(message: HistoryMessage): void {
    if (message.gap) this.#rows.push(null)
    for (const row of renderMessage(message, this.#cols)) {
      this.#rows.push(row)
    }
  }

  stream(delta: string | null): void {
    this.#live = delta === null ? '' : this.#live + delta
    this.#display = null
  }

  finishStream(): void {
    if (this.#live) this.add(this.#live, 'answer')
    this.stream(null)
  }

  rows(cols: number): readonly HistoryRow[] {
    if (cols !== this.#cols) {
      this.#cols = cols
      this.#rows = []
      for (const message of this.#messages) this.#append(message)
      this.#display = null
    }
    if (!this.#live) return this.#rows
    return (this.#display ??= this.#rows.concat(
      this.#rows.length ? [null] : [],
      renderMessage({ text: this.#live, kind: 'answer' }, cols),
    ))
  }
}
