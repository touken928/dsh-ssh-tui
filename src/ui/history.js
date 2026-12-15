import { answerRows } from './markdown.js'
import { clean, wrap } from './text.js'

function render({ text, kind }, cols) {
  const value = text.replaceAll('\t', '    ')
  if (kind === 'answer')
    return answerRows(clean(value.replaceAll('\r\n', '\n')), cols)
  if (kind === 'user') return wrap(value, cols - 2).map((line) => ({ line }))
  return wrap(value, cols)
}

// Append only new rows at a fixed width. Keep the stream out of committed history.
export class History {
  #messages = []
  #rows = []
  #cols = 0
  #live = ''
  #display

  clear() {
    this.#messages = []
    this.#rows = []
    this.stream(null)
  }

  add(text, kind) {
    const previous = this.#messages.at(-1)
    const message = {
      text,
      kind,
      gap: !!previous && (kind !== 'event' || previous.kind !== 'event'),
    }
    this.#messages.push(message)
    if (this.#cols) this.#append(message)
    this.#display = null
  }

  #append(message) {
    if (message.gap) this.#rows.push(null)
    for (const row of render(message, this.#cols)) this.#rows.push(row)
  }

  stream(delta) {
    this.#live = delta === null ? '' : this.#live + delta
    this.#display = null
  }

  finishStream() {
    if (this.#live) this.add(this.#live, 'answer')
    this.stream(null)
  }

  rows(cols) {
    if (cols !== this.#cols) {
      this.#cols = cols
      this.#rows = []
      for (const message of this.#messages) this.#append(message)
      this.#display = null
    }
    if (!this.#live) return this.#rows
    return (this.#display ??= this.#rows.concat(
      this.#rows.length ? [null] : [],
      render({ text: this.#live, kind: 'answer' }, cols),
    ))
  }
}
