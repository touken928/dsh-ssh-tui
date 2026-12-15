import { defineTool } from '@deepseek-ai/dsh-tools'
import { run, quote } from '../ssh/transport.js'
import { fileTool } from '../ssh/files.js'

const string = { type: 'string', required: true }
const specs = {
  read: [
    'Read remote UTF-8 text in the project. Optional offset is a 1-based line number, limit defaults to 2000 lines.',
    { path: string, offset: { type: 'number' }, limit: { type: 'number' } },
  ],
  bash: [
    'Run a non-interactive Bash command via SSH from the remote project root. Each call uses a new shell.',
    { command: string },
  ],
  edit: [
    'Replace exactly one occurrence of oldText with newText in an existing remote UTF-8 file.',
    { path: string, oldText: string, newText: string },
  ],
  write: [
    'Create or overwrite a remote UTF-8 file, creating parent directories.',
    { path: string, content: string },
  ],
}
export function registerTools(tools, session) {
  tools.guard((exec) =>
    Object.hasOwn(specs, exec.name) ? undefined : 'Remote-only session',
  )
  for (const [name, [description, parameters]] of Object.entries(specs)) {
    tools.register(
      defineTool({
        name,
        description,
        parameters,
        output: {
          schema: { type: 'string' },
          render: (_, text) => [{ type: 'text', text }],
        },
        async execute(args, exec) {
          const { agent, workspace, turn, signal: life, ui } = session()
          if (!workspace || !agent || !turn || exec.agent !== agent)
            throw Error('No matching remote session')
          const { host, root } = workspace
          const signal = AbortSignal.any([life, exec.signal, turn])
          if (!(await ui.confirm({ name, args, host, root }, signal)))
            return 'Execution declined. Stop and ask the user.'
          let result
          if (name === 'bash') {
            const { code, stdout, stderr } = await run(
              host,
              root,
              'bash -c ' + quote(args.command),
              signal,
            )
            result = 'exit ' + code + '\n' + stdout + '\n' + stderr
            ui.log('◇ bash · exit ' + code)
          } else {
            result = await fileTool(host, root, name, args, signal)
            ui.log('◇ ' + name + ' · ' + args.path)
          }
          return result.length > 48000
            ? result.slice(0, 48000) + '\n[truncated]'
            : result
        },
      }),
    )
  }
}
