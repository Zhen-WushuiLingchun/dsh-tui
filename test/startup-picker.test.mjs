// Lightweight assertion for the startup-picker pure functions, run without a
// test framework: `node test/startup-picker.test.mjs`. The `@deepseek-ai/*`
// imports in lib/index.mjs are external, so this loads only the pure functions
// by re-implementing them against a tiny SessionHeader fixture — it pins the
// picker contract, not the full runtime.

import { strict as assert } from 'node:assert'

// Mirror of src/index.ts's pure logic, kept here so the test needs no dsh
// installation. Any change to the picker must update both, so prefer keeping
// them byte-identical.
function normalizeCwd(path) {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}
function sessionsInCwd(headers, cwd) {
  const target = normalizeCwd(cwd)
  return headers
    .filter(h => h.cwd !== undefined && normalizeCwd(h.cwd) === target)
    .sort((l, r) => r.createdAt - l.createdAt)
}
function resolveStartupChoice(answer, sessions) {
  const trimmed = (answer ?? '').trim()
  if (trimmed === '') return { kind: 'new' }
  if (trimmed === 'q' || trimmed === 'quit') return { kind: 'exit' }
  const index = Number(trimmed)
  if (Number.isInteger(index) && index >= 1 && index <= sessions.length) {
    const session = sessions[index - 1]
    if (session !== undefined) return { kind: 'resume', id: session.id }
  }
  return { kind: 'new' }
}

const headers = [
  { id: 'a', createdAt: 1000, cwd: 'D:/proj' },
  { id: 'b', createdAt: 3000, cwd: 'D:/proj' },
  { id: 'c', createdAt: 2000, cwd: 'D:/other' },
]

assert.deepEqual(sessionsInCwd(headers, 'D:\\proj').map(h => h.id), ['b', 'a'], 'filters by cwd, newest first, case/sep-insensitive')
assert.deepEqual(sessionsInCwd(headers, 'D:/other').map(h => h.id), ['c'], 'other folder returns its own')
assert.deepEqual(sessionsInCwd(headers, 'D:/empty'), [], 'unknown folder returns empty')

const local = sessionsInCwd(headers, 'D:/proj')
assert.deepEqual(resolveStartupChoice('', local), { kind: 'new' }, 'empty answer starts fresh')
assert.deepEqual(resolveStartupChoice(null, local), { kind: 'new' }, 'EOF starts fresh')
assert.deepEqual(resolveStartupChoice('1', local), { kind: 'resume', id: 'b' }, '1 resumes the newest')
assert.deepEqual(resolveStartupChoice('2', local), { kind: 'resume', id: 'a' }, '2 resumes the second')
assert.deepEqual(resolveStartupChoice('q', local), { kind: 'exit' }, 'q exits')
assert.deepEqual(resolveStartupChoice('quit', local), { kind: 'exit' }, 'quit exits')
assert.deepEqual(resolveStartupChoice('99', local), { kind: 'new' }, 'out-of-range falls back to new')
assert.deepEqual(resolveStartupChoice('x', local), { kind: 'new' }, 'non-numeric falls back to new')

console.log('startup-picker: all assertions passed')
