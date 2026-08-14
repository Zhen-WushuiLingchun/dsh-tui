// Smoke test for the OpenTUI UI layer: mounts the real `App` through OpenTUI's
// test renderer (no terminal required) and drives the arrow-key session picker
// via mock input. This pins the picker's key handling and rendering without a
// live TTY, so a regression in `src/ui.tsx` fails here instead of in a terminal.
//
// Run with `node --experimental-ffi test/tui-smoke.test.mjs` (node:ffi is a
// transitive OpenTUI dependency under Node 26).

import { strict as assert } from 'node:assert'
import { createHost, testRenderApp } from '../lib/ui.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function settle(app) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    if (frame.trim().length > 0) return frame
    await sleep(20)
  }
  return app.captureCharFrame()
}

const sessions = [
  'session-a  2026-08-14T03:43:54.355Z',
  'session-b  2026-08-14T03:20:32.686Z',
]

const host = createHost({
  items: [],
  prompt: { kind: 'session-pick', sessions },
  statusLine: 'pick',
})

let submitted = null
host.setSubmit((value) => { submitted = value })

const app = await testRenderApp(host)
try {
  const frame = await settle(app)
  assert.match(frame, /2 previous session\(s\) in this folder/, 'picker header renders')

  // Arrow down to the second session, then Enter: submits its 1-based index.
  app.mockInput.pressArrow('down')
  app.mockInput.pressEnter()
  await settle(app)
  assert.equal(submitted, '2', 'down + enter submits session 2')

  // One more down lands on the trailing "New session" entry: Enter submits "n".
  submitted = null
  app.mockInput.pressArrow('down')
  app.mockInput.pressEnter()
  await settle(app)
  assert.equal(submitted, 'n', 'down + enter on new session submits n')

  // "q" quits.
  submitted = null
  app.mockInput.pressKey('q')
  await settle(app)
  assert.equal(submitted, 'q', 'q submits quit')
} finally {
  app.renderer.destroy()
}

console.log('tui-smoke: all assertions passed')
