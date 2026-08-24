import { strict as assert } from 'node:assert'
import { HELP_TEXT, parseCommand } from '../lib/commands.mjs'

assert.deepEqual(parseCommand('/attach "D:\\images\\event horizon.jpg"'), {
  kind: 'attach', path: '"D:\\images\\event horizon.jpg"',
})
assert.deepEqual(parseCommand('/attachments'), { kind: 'attachments' })
assert.deepEqual(parseCommand('/detach 2'), { kind: 'detach', target: '2' })
assert.deepEqual(parseCommand('/detach all'), { kind: 'detach', target: 'all' })
assert.deepEqual(parseCommand('/attach'), { kind: 'attach', path: '' })
assert.deepEqual(parseCommand('/resume session-1'), { kind: 'resume', id: 'session-1' })
assert.deepEqual(parseCommand('/unknown'), { kind: 'message', text: '/unknown' })
assert.match(HELP_TEXT, /\/attach <path>/)
assert.match(HELP_TEXT, /\/detach <n\|all>/)

console.log('command: all assertions passed')
