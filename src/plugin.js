import { randomUUID } from 'node:crypto'
import { registerTools } from './harness/tools.js'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { screen } from './ui/screen.js'

export const name = 'ssh-tui'
export const inject = ['tools', 'agents', 'agentLoop']
export async function apply(ctx) {
  let handle, agent, workspace, turn
  const life = new AbortController()
  registerTools(ctx.tools, () => ({
    agent,
    workspace,
    turn,
    signal: life.signal,
    ui,
  }))
  ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
    if (subject !== agent || turn?.aborted) return
    if (frame.type === 'chunk' && frame.chunk.type === 'text-delta')
      ui.stream(frame.chunk.text)
    if (frame.type === 'start') ui.stream(null)
  })
  ctx.on('session/event', (session, event) => {
    if (session !== agent?.session) return
    if (event.type === 'assistant/message') {
      ui.stream(null)
      for (const part of event.data.message.content)
        if (part.type === 'text') ui.answer(part.text)
    }
  })
  ctx.on('agent/error', ({ agent: subject, error }) => {
    if (subject === agent && !turn?.aborted) ui.log('Error · ' + error.message)
  })
  const ui = await screen(
    life.signal,
    async (next) => {
      await ctx.get('loader')?.await()
      const created = await ctx.agents.create({
        sessionId: 'session-' + randomUUID(),
        agentOptions: {
          provider: 'deepseek-official',
          model: process.env.DSH_MODEL || 'deepseek-flash',
        },
      })
      const previous = handle
      handle = created
      agent = created.agent
      previous?.dispose().catch((e) => ui.log(e.message))
      workspace = next
    },
    async (text, signal) => {
      const current = agent
      const cancel = () => current.cancel({ kind: 'user' })
      turn = signal
      signal.addEventListener('abort', cancel, { once: true })
      try {
        current.followup(
          createUserMessage({
            content: [{ type: 'text', text }],
            source: { kind: 'user' },
          }),
        )
        await current.whenIdle()
      } finally {
        signal.removeEventListener('abort', cancel)
        turn = null
      }
    },
    () => ctx.get('appExit')(0),
  )
  ctx.effect(() => () => {
    life.abort()
    return ui.close()
  })
}
