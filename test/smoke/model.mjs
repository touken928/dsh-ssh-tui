// Simulate only the provider's wire protocol. Real Harness owns the tool loop.
let calls = 0,
  interrupted = false
globalThis.fetch = async (url, opts) => {
  if (!String(url).includes('/messages'))
    return Response.json({
      data: [
        { id: 'deepseek-flash', api_capabilities: { anthropic_messages: {} } },
      ],
    })
  const body = JSON.parse(opts.body)
  const tools = body.tools.map((t) => t.name)
  const queue = [
    ['read', { path: 'hello.txt' }],
    ['write', { path: 'new/file.txt', content: 'before' }],
    ['edit', { path: 'new/file.txt', oldText: 'before', newText: 'after' }],
    ['bash', { command: 'cat new/file.txt' }],
  ]
  const last = JSON.stringify(body.messages.at(-1))
  if (last.includes('pause_model')) {
    return new Promise((_, reject) => {
      opts.signal.addEventListener(
        'abort',
        () => {
          interrupted = true
          reject(opts.signal.reason)
        },
        { once: true },
      )
    })
  }
  const first = last.includes('pause_review')
    ? queue[0]
    : last.includes('pause_ssh')
      ? ['bash', { command: 'sleep 30 # fixture_wait' }]
      : queue[calls]
  calls++
  const text = last.includes('fresh_turn')
    ? interrupted &&
      !JSON.stringify(body.messages).includes('REMOTE_OK') &&
      !JSON.stringify(body.messages).includes('pause_model')
      ? 'RESET_OK'
      : 'RESET_FAILED'
    : JSON.stringify(body.messages).includes(
          'hi\\n第二行\\nthird\\n4\\n5\\n6\\n7\\n8\\n9\\nlast!',
        ) &&
        body.model === 'deepseek-flash' &&
        JSON.stringify(body.messages).includes('hello preview') &&
        JSON.stringify(body.messages).includes('exit 0\\nafter') &&
        tools.sort().join() === 'bash,edit,read,write'
      ? '**REMOTE_OK**'
      : 'FAILED ' + body.model + ' ' + tools.join()
  const events = [
    {
      type: 'message_start',
      message: { usage: { input_tokens: 100, output_tokens: 0 } },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: first
        ? {
            type: 'tool_use',
            id: 'test_call' + calls,
            name: first[0],
            input: {},
          }
        : { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: first
        ? {
            type: 'input_json_delta',
            partial_json: JSON.stringify(first[1]),
          }
        : { type: 'text_delta', text },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: first ? 'tool_use' : 'end_turn' },
      usage: { output_tokens: 10 },
    },
    { type: 'message_stop' },
  ]
  return new Response(
    events
      .map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
