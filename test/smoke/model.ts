// Simulate only the provider's wire protocol. Real Harness owns the tool loop.
interface MessageRequestBody {
  readonly model: string
  readonly tools: readonly { readonly name: string }[]
  readonly messages: readonly unknown[]
}

type ToolInvocation = readonly [string, Record<string, unknown>]

let calls = 0
let interrupted = false

globalThis.fetch = async (url, opts) => {
  if (!String(url).includes('/messages')) {
    return Response.json({
      data: [
        { id: 'deepseek-flash', api_capabilities: { anthropic_messages: {} } },
      ],
    })
  }

  const rawBody = typeof opts?.body === 'string' ? opts.body : '{}'
  const body = JSON.parse(rawBody) as MessageRequestBody
  const tools = body.tools.map((tool) => tool.name)
  const queue: readonly ToolInvocation[] = [
    ['read', { path: 'hello.txt' }],
    ['write', { path: 'new/file.txt', content: 'before' }],
    ['edit', { path: 'new/file.txt', oldText: 'before', newText: 'after' }],
    ['bash', { command: 'cat new/file.txt' }],
  ]
  const last = JSON.stringify(body.messages.at(-1))

  if (last.includes('pause_model')) {
    const signal = opts?.signal
    return new Promise<Response>((_, reject) => {
      signal?.addEventListener(
        'abort',
        () => {
          interrupted = true
          reject(signal.reason)
        },
        { once: true },
      )
    })
  }

  const nextTool: ToolInvocation | undefined = last.includes('pause_review')
    ? queue[0]
    : last.includes('pause_ssh')
      ? ['bash', { command: 'sleep 30 # fixture_wait' }]
      : queue[calls]
  calls++

  const serializedMessages = JSON.stringify(body.messages)
  const text = last.includes('fresh_turn')
    ? interrupted &&
      !serializedMessages.includes('REMOTE_OK') &&
      !serializedMessages.includes('pause_model')
      ? 'RESET_OK'
      : 'RESET_FAILED'
    : serializedMessages.includes(
          'hi\\n第二行\\nthird\\n4\\n5\\n6\\n7\\n8\\n9\\nlast!',
        ) &&
        body.model === 'deepseek-flash' &&
        serializedMessages.includes('hello preview') &&
        serializedMessages.includes('exit 0\\nafter') &&
        [...tools].sort().join() === 'bash,edit,read,write'
      ? '**REMOTE_OK**'
      : `FAILED ${body.model} ${tools.join()}`

  const events = [
    {
      type: 'message_start',
      message: { usage: { input_tokens: 100, output_tokens: 0 } },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: nextTool
        ? {
            type: 'tool_use',
            id: `test_call${calls}`,
            name: nextTool[0],
            input: {},
          }
        : { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: nextTool
        ? {
            type: 'input_json_delta',
            partial_json: JSON.stringify(nextTool[1]),
          }
        : { type: 'text_delta', text },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: nextTool ? 'tool_use' : 'end_turn' },
      usage: { output_tokens: 10 },
    },
    { type: 'message_stop' },
  ]

  return new Response(
    events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
