// Event projection tests for the terminal transcript. These fixtures mirror
// DeepSeek Harness SessionEvent fields while loading only dsh-tui's pure
// stream module, so the package remains testable outside the host monorepo.

import { strict as assert } from 'node:assert'
import { foldEvent, summarizeToolCall } from '../lib/stream.mjs'

const event = (type, seq, data) => ({ type, seq, time: 1_700_000_000_000 + seq, data })

const items = []

foldEvent(items, event('assistant/chunk', 1, {
  turn: 1,
  step: 0,
  chunk: { type: 'block-start', index: 0, blockType: 'reasoning' },
}))
foldEvent(items, event('assistant/chunk', 2, {
  turn: 1,
  step: 0,
  chunk: { type: 'reasoning-delta', index: 0, text: 'Inspect the ' },
}))
foldEvent(items, event('assistant/chunk', 3, {
  turn: 1,
  step: 0,
  chunk: { type: 'reasoning-delta', index: 0, text: 'workspace.' },
}))
foldEvent(items, event('assistant/chunk', 4, {
  turn: 1,
  step: 0,
  chunk: { type: 'block-start', index: 1, blockType: 'text' },
}))
foldEvent(items, event('assistant/chunk', 5, {
  turn: 1,
  step: 0,
  chunk: { type: 'text-delta', index: 1, text: 'I found it.' },
}))

assert.deepEqual(items.map(item => item.kind), ['thinking', 'assistant'])
assert.equal(items[0].text, 'Inspect the workspace.')
assert.equal(items[0].status, 'streaming')
assert.equal(items[1].text, 'I found it.')

foldEvent(items, event('assistant/message', 6, {
  turn: 1,
  step: 0,
  message: {
    role: 'assistant',
    content: [
      { type: 'reasoning', text: 'Inspect the workspace.' },
      { type: 'text', text: 'I found it.' },
    ],
    source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
  },
}))

assert.equal(items.length, 2, 'the final assistant message must finalize streamed blocks without duplicates')
assert.equal(items[0].status, 'done')
assert.equal(items[1].text, 'I found it.')

const commandArgs = JSON.stringify({ command: 'pnpm test', description: 'run the focused suite' })
foldEvent(items, event('tool/call', 7, {
  turn: 1,
  step: 0,
  callId: 'call-shell',
  name: 'bash',
  arguments: commandArgs,
}))

const tool = items.at(-1)
assert.equal(tool.kind, 'tool')
assert.equal(tool.status, 'running')
assert.equal(tool.summary, 'pnpm test')
assert.equal(summarizeToolCall('powershell', '{"script":"Get-ChildItem"}'), 'Get-ChildItem')
assert.equal(summarizeToolCall('read', '{"path":"D:/deepseek-harness/README.md"}'), 'D:/deepseek-harness/README.md')

foldEvent(items, event('tool/result', 8, {
  turn: 1,
  step: 0,
  message: {
    role: 'user',
    source: { kind: 'tool', callId: 'call-shell' },
    content: [{
      type: 'tool-result',
      toolCallId: 'call-shell',
      content: [{ type: 'text', text: '17 tests passed' }],
    }],
  },
}))

assert.equal(items.length, 3, 'tool results update the matching call card')
assert.equal(tool.status, 'done')
assert.equal(tool.output, '17 tests passed')

foldEvent(items, event('tool/call', 9, {
  turn: 1,
  step: 1,
  callId: 'call-fail',
  name: 'shell',
  arguments: '{"command":"exit 1"}',
}))
foldEvent(items, event('tool/result', 10, {
  turn: 1,
  step: 1,
  error: { name: 'ShellError', code: 'EXIT_1' },
  message: {
    role: 'user',
    source: { kind: 'tool', callId: 'call-fail' },
    content: [{
      type: 'tool-result',
      toolCallId: 'call-fail',
      content: [{ type: 'text', text: 'command failed' }],
      isError: true,
    }],
  },
}))

assert.equal(items.at(-1).status, 'error')
assert.equal(items.at(-1).output, 'command failed')

console.log('event-fold: all assertions passed')
