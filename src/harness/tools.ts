import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  defineTool,
  type ToolRunContext,
  type ToolsService,
} from '@deepseek-ai/dsh-tools'
import { executeFileTool } from '../ssh/files.ts'
import { quote, run } from '../ssh/transport.ts'
import type {
  ScreenHandle,
  ToolCall,
  ToolName,
  WorkspaceTarget,
} from '../types.ts'

const MAX_RESULT_CHARS = 48_000
const ALLOWED_TOOLS = new Set<string>(['read', 'bash', 'edit', 'write'])
const STRING_PARAM = { type: 'string', required: true } as const
const TEXT_OUTPUT = {
  schema: { type: 'string' },
  render: (_: unknown, text: string) => [{ type: 'text' as const, text }],
} as const

export interface ToolSessionSnapshot {
  readonly agent: Agent | undefined
  readonly workspace: WorkspaceTarget | undefined
  readonly turn: AbortSignal | undefined
  readonly signal: AbortSignal
  readonly ui: ScreenHandle
}

function isAllowedTool(name: string): name is ToolName {
  return ALLOWED_TOOLS.has(name)
}

async function runRemoteTool(
  getSession: () => ToolSessionSnapshot,
  call: ToolCall,
  exec: ToolRunContext,
): Promise<string> {
  const { agent, workspace, turn, signal: life, ui } = getSession()
  if (!workspace || !agent || !turn || exec.agent !== agent) {
    throw new Error('No matching remote session')
  }

  const { host, root } = workspace
  const signal = AbortSignal.any([life, exec.signal, turn])
  if (!(await ui.confirm({ ...call, host, root }, signal))) {
    return 'Execution declined. Stop and ask the user.'
  }

  let result: string
  if (call.name === 'bash') {
    const { code, stdout, stderr } = await run(
      host,
      root,
      'bash -c ' + quote(call.args.command),
      signal,
    )
    result = `exit ${code}\n${stdout}\n${stderr}`
    ui.log(`◇ bash · exit ${code}`)
  } else {
    result = await executeFileTool(host, root, call, signal)
    ui.log(`◇ ${call.name} · ${call.args.path}`)
  }

  return result.length > MAX_RESULT_CHARS
    ? result.slice(0, MAX_RESULT_CHARS) + '\n[truncated]'
    : result
}

export function registerTools(
  tools: ToolsService,
  getSession: () => ToolSessionSnapshot,
): void {
  tools.guard((exec) =>
    isAllowedTool(exec.name) ? undefined : 'Remote-only session',
  )

  tools.register(
    defineTool({
      name: 'read',
      description:
        'Read remote UTF-8 text in the project. Optional offset is a 1-based line number, limit defaults to 2000 lines.',
      parameters: {
        path: STRING_PARAM,
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      output: TEXT_OUTPUT,
      execute: (args, exec) =>
        runRemoteTool(getSession, { name: 'read', args }, exec),
    }),
  )

  tools.register(
    defineTool({
      name: 'bash',
      description:
        'Run a non-interactive Bash command via SSH from the remote project root. Each call uses a new shell.',
      parameters: {
        command: STRING_PARAM,
      },
      output: TEXT_OUTPUT,
      execute: (args, exec) =>
        runRemoteTool(getSession, { name: 'bash', args }, exec),
    }),
  )

  tools.register(
    defineTool({
      name: 'edit',
      description:
        'Replace exactly one occurrence of oldText with newText in an existing remote UTF-8 file.',
      parameters: {
        path: STRING_PARAM,
        oldText: STRING_PARAM,
        newText: STRING_PARAM,
      },
      output: TEXT_OUTPUT,
      execute: (args, exec) =>
        runRemoteTool(getSession, { name: 'edit', args }, exec),
    }),
  )

  tools.register(
    defineTool({
      name: 'write',
      description:
        'Create or overwrite a remote UTF-8 file, creating parent directories.',
      parameters: {
        path: STRING_PARAM,
        content: STRING_PARAM,
      },
      output: TEXT_OUTPUT,
      execute: (args, exec) =>
        runRemoteTool(getSession, { name: 'write', args }, exec),
    }),
  )
}
