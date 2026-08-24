import { strict as assert } from 'node:assert'
import { createExitGate } from '../lib/lifecycle.mjs'

const exits = []
const requestExit = createExitGate(code => exits.push(code))
requestExit(0)
requestExit(1)
requestExit(0)
assert.deepEqual(exits, [0], 'renderer, command, and failure races request DSH shutdown once')

console.log('lifecycle: all assertions passed')
