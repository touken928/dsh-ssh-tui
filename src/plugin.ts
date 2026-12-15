import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import type {} from '@deepseek-ai/dsh-cmdline'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import { registerTools } from './harness/tools.ts'
import type { WorkspaceTarget } from './types.ts'
import { createScreen } from './ui/screen.ts'

export const name = 'ssh-tui'
export const inject = ['tools', 'agents', 'agentLoop'] as const

function createSessionId(): SessionId {
  return `session-${randomUUID()}` as SessionId
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function apply(ctx: Context): Promise<void> {
  let handle: AgentHandle | undefined
  let agent: Agent | undefined
  let workspace: WorkspaceTarget | undefined
  let turn: AbortSignal | undefined
  const life = new AbortController()

  const ui = await createScreen({
    signal: life.signal,
    connect: async (next) => {
      await ctx.get('loader')?.await()
      const created = await ctx.agents.create({
        sessionId: createSessionId(),
        agentOptions: {
          provider: 'deepseek-official',
          model: process.env.DSH_MODEL || 'deepseek-flash',
        },
      })
      const previous = handle
      handle = created
      agent = created.agent
      workspace = next
      previous?.dispose().catch((error: unknown) => {
        ui.log(errorMessage(error))
      })
    },
    send: async (text, signal) => {
      const current = agent
      if (!current) throw new Error('No active remote session')
      const cancel = (): void => {
        current.cancel({ kind: 'user' })
      }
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
        turn = undefined
      }
    },
    exit: () => {
      ctx.get('appExit')?.(0)
    },
  })

  registerTools(ctx.tools, () => ({
    agent,
    workspace,
    turn,
    signal: life.signal,
    ui,
  }))

  ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
    if (subject !== agent || turn?.aborted) return
    if (frame.type === 'chunk' && frame.chunk.type === 'text-delta') {
      ui.stream(frame.chunk.text)
    }
    if (frame.type === 'start') ui.stream(null)
  })

  ctx.on('session/event', (session, event) => {
    if (session !== agent?.session) return
    if (event.type === 'assistant/message') {
      ui.stream(null)
      for (const part of event.data.message.content) {
        if (part.type === 'text') ui.answer(part.text)
      }
    }
  })

  ctx.on('agent/error', ({ agent: subject, error }) => {
    if (subject === agent && !turn?.aborted) {
      ui.log(`Error · ${errorMessage(error)}`)
    }
  })

  ctx.effect(() => () => {
    life.abort()
    return ui.close()
  })
}
