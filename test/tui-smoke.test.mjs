// Frame tests for the terminal workspace: mounts the real `App` through
// OpenTUI's test renderer (no TTY required) and asserts against actual
// character frames.
//
// These pin the contracts the redesign exists to satisfy — a composer that is
// a visibly bordered panel and never leaves, a runtime strip carrying real
// harness values (and an honest unknown when it has none), a black hole that
// appears only on an empty session, chrome that uses a wide terminal instead of
// islanding in it — plus the conversation behaviour a regression in
// `src/ui.tsx` would break.
//
// Run with `node --experimental-ffi test/tui-smoke.test.mjs` (node:ffi is a
// transitive OpenTUI dependency under Node 26).

import { strict as assert } from 'node:assert'
import { createHost, testRenderApp } from '../lib/ui.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The three sizes the design is verified at, plus a wall display. */
const WIDE = { width: 160, height: 45 }
const NORMAL = { width: 100, height: 34 }
const COMPACT = { width: 80, height: 24 }
const HUGE = { width: 220, height: 60 }

/** Render until the frame stops being blank, then return it. */
async function settle(app) {
  let frame = ''
  for (let attempt = 0; attempt < 8; attempt++) {
    await app.renderOnce()
    frame = app.captureCharFrame()
    if (frame.trim().length > 0 && attempt > 1) return frame
    await sleep(20)
  }
  return frame
}

/** One entry per terminal row, right-trimmed; the capture's trailing newline is not a row. */
const rows = (frame) => frame.replace(/\n$/, '').split('\n').map(line => line.replace(/\s+$/, ''))

/** Column of the first non-space character, or -1 for a blank row. */
const indent = (line) => (line.trim() === '' ? -1 : line.length - line.trimStart().length)

/** Raw terminal sequences the mock keyboard forwards verbatim. */
const ESC = String.fromCharCode(27)
const PAGE_UP = `${ESC}[5~`
const PAGE_DOWN = `${ESC}[6~`

/** Half-block glyphs only the identity mark and the composer's base ever paint. */
const HOLE_GLYPH = /▀/

const state = (overrides = {}) => ({
  items: [],
  prompt: null,
  cwd: 'D:\\dsh-dev\\dsh-tui',
  model: 'deepseek-official/deepseek-v4-pro',
  session: 'session-d85c3a78-0f7e-57b1-edf6-2c1a4b7d9e30',
  imageInput: 'unsupported',
  draftImages: [],
  telemetry: {
    context: { used: 552_482, window: 1_000_000, source: 'pressure' },
    inventory: { plugins: 47, mcp: 2, known: true },
  },
  notice: '',
  phase: 'idle',
  ...overrides,
})

const conversation = () => [
  { kind: 'user', text: 'Inspect this repository.' },
  { kind: 'thinking', text: 'I should inspect package metadata first.', status: 'done' },
  {
    kind: 'tool',
    callId: 'call-1',
    name: 'bash',
    args: '{"command":"pnpm test"}',
    summary: 'pnpm test',
    output: '17 tests passed',
    status: 'done',
  },
  { kind: 'assistant', text: 'The **focused** suite is green.\n\n```sh\npnpm test\n```' },
]

async function withApp(initial, size, body) {
  const host = createHost(initial)
  const app = await testRenderApp(host, size)
  try {
    return await body(app, host)
  } finally {
    app.renderer.destroy()
  }
}

/** The composer's three panel rows plus its base, located from the bottom. */
function composer(lines) {
  const hintRow = lines.length - 1
  return {
    label: lines[hintRow - 4],
    input: lines[hintRow - 3],
    runtime: lines[hintRow - 2],
    base: lines[hintRow - 1],
    hints: lines[hintRow],
  }
}

// ── The composer is a visible, bordered, persistent panel ────────────────────
for (const size of [WIDE, NORMAL, COMPACT, HUGE]) {
  const label = `${size.width}x${size.height}`
  for (const [scene, items] of [['empty', []], ['chat', conversation()]]) {
    await withApp(state({ items }), size, async (app) => {
      const lines = rows(await settle(app))
      assert.equal(lines.length, size.height, `${label}/${scene}: the frame is exactly the terminal height`)
      const panel = composer(lines)

      assert.match(panel.label, /▌ {2}MESSAGE/, `${label}/${scene}: the panel is labelled and has a solid edge`)
      assert.match(panel.input, /▌ {2}› /, `${label}/${scene}: the input line carries a caret inside the panel`)
      assert.match(panel.input, /ask anything/, `${label}/${scene}: the placeholder is visible`)
      assert.match(panel.runtime, /▌ {2}chat/, `${label}/${scene}: the runtime strip is inside the panel`)
      assert.match(panel.base, /^\s*▝▀+$/, `${label}/${scene}: the panel rests on a half-block base`)
      assert.match(panel.hints, /enter send/, `${label}/${scene}: the hint rail is the last row`)

      // The panel is three content rows, not a four-row form.
      assert.equal(
        [panel.label, panel.input, panel.runtime].filter(line => line.includes('▌')).length,
        3,
        `${label}/${scene}: the composer is exactly three panel rows`,
      )
    })
  }
}

// ── The runtime strip carries real values, and says so honestly ──────────────
await withApp(state(), NORMAL, async (app) => {
  const panel = composer(rows(await settle(app)))
  assert.match(panel.runtime, /deepseek-v4-pro/, 'the selected model is named')
  assert.match(panel.runtime, /55% ctx/, 'context occupancy is a percentage of the real window')
  assert.match(panel.runtime, /552k\/1\.0m/, 'and shows the tokens it was computed from')
  assert.match(panel.runtime, /⊙ 2 mcp/, 'enabled MCP servers are counted')
  assert.match(panel.runtime, /⚙ 47 plugins/, 'enabled plugins are counted')
})

await withApp(state(), WIDE, async (app) => {
  const panel = composer(rows(await settle(app)))
  assert.match(panel.runtime, /deepseek-official\/deepseek-v4-pro/, 'a wide panel names the provider too')
})

await withApp(
  state({
    model: 'deepseek-official/deepseek-v4-flash-vision-exp',
    imageInput: 'supported',
    draftImages: [{ name: 'black-hole.jpg', bytes: 42_000 }],
  }),
  NORMAL,
  async (app) => {
    const panel = composer(rows(await settle(app)))
    assert.match(panel.label, /1 image · \/detach/, 'image drafts are visible without adding a composer row')
    assert.match(panel.input, /describe the attached image/, 'the image-aware placeholder explains image-only sends')
    assert.match(panel.runtime, /◇ vision/, 'the exact adapter capability appears as a low-priority runtime chip')
    assert.equal(
      [panel.label, panel.input, panel.runtime].filter(line => line.includes('▌')).length,
      3,
      'image drafts keep the permanent composer at exactly three panel rows',
    )
  },
)

// Model and context survive every width, including a pathological model id,
// and the strip degrades instead of clipping.
for (const size of [COMPACT, { width: 64, height: 20 }, { width: 50, height: 18 }, { width: 40, height: 14 }]) {
  const label = `${size.width}x${size.height}`
  await withApp(state({ items: [{ kind: 'user', text: 'hi' }], model: 'deepseek-official/deepseek-v4-pro-with-a-very-long-name' }), size, async (app) => {
    const lines = rows(await settle(app))
    const panel = composer(lines)
    assert.match(panel.runtime, /deepseek-v4/, `${label}: the model survives`)
    assert.match(panel.runtime, /55% ctx/, `${label}: so does context occupancy`)
    assert.ok(lines.every(line => line.length <= size.width), `${label}: nothing overflows the terminal`)
  })
}

// No sample yet must never be dressed up as a number.
await withApp(
  state({ telemetry: { context: { source: 'none' }, inventory: { plugins: 12, mcp: 0, known: true } } }),
  NORMAL,
  async (app) => {
    const panel = composer(rows(await settle(app)))
    assert.match(panel.runtime, /ctx pending/, 'an unsampled context says pending')
    assert.doesNotMatch(panel.runtime, /0% ctx/, 'and never claims zero percent')
    assert.match(panel.runtime, /⚙ 12 plugins/, 'plugins are still reported')
    assert.match(panel.runtime, /0 mcp/, 'a known zero MCP count remains explicit')
  },
)

// An unreadable loader prints nothing rather than a fabricated zero.
await withApp(
  state({ telemetry: { context: { source: 'none' }, inventory: { plugins: 0, mcp: 0, known: false } } }),
  NORMAL,
  async (app) => {
    const panel = composer(rows(await settle(app)))
    assert.doesNotMatch(panel.runtime, /plugins/, 'an unknown inventory reports no plugin count')
    assert.doesNotMatch(panel.runtime, /\b0\b/, 'and invents no zero')
  },
)

// ── The identity strip ──────────────────────────────────────────────────────
await withApp(state(), NORMAL, async (app) => {
  const lines = rows(await settle(app))
  assert.match(lines[0], /^\s*dsh {2}D:\\dsh-dev\\dsh-tui/, 'the strip says where you are')
  assert.match(lines[0], /d85c3a78$/, 'and which session this is')
})
await withApp(state(), COMPACT, async (app) => {
  const lines = rows(await settle(app))
  assert.match(lines[0], /D:\\dsh-dev\\dsh-tui/, 'the working directory survives at 80 columns')
})

// ── A wide terminal is used, not framed into an island ──────────────────────
await withApp(state({ items: conversation() }), HUGE, async (app) => {
  const lines = rows(await settle(app))
  const panel = composer(lines)
  assert.ok(panel.base.length >= 160, `the composer spans the terminal (${panel.base.length} of 220 columns)`)
  assert.ok(indent(lines[0]) <= 2, 'the identity strip starts at the left margin, not centred')
  const answer = lines.find(line => line.includes('suite is green'))
  assert.ok(indent(answer) <= 4, 'prose is left-aligned with the chrome, not centred in the frame')
  assert.ok(answer.length < 130, 'prose still stops at a readable measure')
})

// ── The cinematic black hole is empty-state only ───────────────────────────
const splashFrames = [
  { size: HUGE, minRows: 24, maxRows: 31, minWidth: 100, maxWidth: 132 },
  { size: WIDE, minRows: 20, maxRows: 25, minWidth: 82, maxWidth: 108 },
  { size: NORMAL, minRows: 15, maxRows: 19, minWidth: 60, maxWidth: 80 },
  { size: COMPACT, minRows: 9, maxRows: 11, minWidth: 34, maxWidth: 48 },
]
for (const { size, minRows, maxRows, minWidth, maxWidth } of splashFrames) {
  const label = `${size.width}x${size.height}`
  await withApp(state(), size, async (app) => {
    const lines = rows(await settle(app))
    // The panel base is also a half-block row, so the mark is looked for above it.
    const art = lines.slice(0, lines.length - 5).filter(line => HOLE_GLYPH.test(line))
    assert.ok(art.length >= minRows, `${label}: the large splash renders (${art.length} rows of it)`)
    assert.ok(art.length <= maxRows, `${label}: the selected source tier stays whole (${art.length} rows)`)
    const widest = art.reduce((most, line) => Math.max(most, line.trimEnd().length - indent(line)), 0)
    assert.ok(widest >= minWidth && widest <= maxWidth, `${label}: the splash is ${widest} visible columns`)
    assert.match(lines.join('\n'), /deepseek harness/, `${label}: the empty state names the product`)
    assert.match(lines.join('\n'), /summarize this repository/, `${label}: and offers real work`)
  })

  await withApp(state({ items: conversation() }), size, async (app) => {
    const lines = rows(await settle(app))
    const art = lines.slice(0, lines.length - 5).filter(line => HOLE_GLYPH.test(line))
    assert.equal(art.length, 0, `${label}: no hero art once the transcript has content`)
    assert.doesNotMatch(lines.join('\n'), /deepseek harness/, `${label}: nor the welcome lockup`)
  })
}

// ── The conversation is the main surface ────────────────────────────────────
for (const size of [WIDE, NORMAL, COMPACT]) {
  const label = `${size.width}x${size.height}`
  await withApp(state({ items: conversation() }), size, async (app) => {
    const frame = await settle(app)
    assert.match(frame, /Inspect this repository\./, `${label}: the user message renders`)
    assert.match(frame, /suite is green/, `${label}: the model answer renders`)
    assert.match(frame, /▸ thought/, `${label}: reasoning keeps a disclosure marker when collapsed`)
    assert.match(frame, /▸ shell {2}pnpm test/, `${label}: the parsed command stays visible`)
    assert.match(frame, /\bok\b/, `${label}: the tool outcome is reported`)
    assert.doesNotMatch(frame, /17 tests passed/, `${label}: tool output starts collapsed`)
    assert.match(frame, /ctrl\+o details/, `${label}: the disclosure shortcut is discoverable`)
  })
}

await withApp(
  state({
    items: [{
      kind: 'attachment',
      role: 'user',
      image: { name: 'black-hole.jpg', mediaType: 'image/jpeg', bytes: 42_000, width: 1920, height: 1080 },
    }],
  }),
  NORMAL,
  async (app) => {
    const frame = await settle(app)
    assert.match(frame, /◇ image {2}black-hole\.jpg · 1920×1080 · jpg · 41 KiB/, 'durable image metadata renders as a transcript row')
    assert.doesNotMatch(frame, /deepseek harness/, 'an image-only message dismisses the empty-state splash')
  },
)

// ── Activity expands globally or one row at a time ──────────────────────────
await withApp(state({ items: conversation() }), NORMAL, async (app) => {
  const collapsed = await settle(app)
  assert.match(collapsed, /▸ thought {2}I should inspect package metadata first\./, 'a collapsed thought previews itself')

  app.mockInput.pressKey('o', { ctrl: true })
  const expanded = await settle(app)
  assert.match(expanded, /▾ thought/, 'Ctrl+O turns the disclosure marker')
  assert.match(expanded, /17 tests passed/, 'Ctrl+O expands tool output')
  assert.match(expanded, /\$ pnpm test/, 'an expanded shell card shows the full command')
  assert.doesNotMatch(expanded, /\{"command"/, 'a shell card does not repeat its JSON envelope')

  const shellRow = rows(expanded).findIndex(line => line.includes('▾ shell'))
  assert.ok(shellRow > 0, 'the expanded shell header is on screen')
  await app.mockMouse.click(rows(expanded)[shellRow].indexOf('▾') + 1, shellRow)
  const single = await settle(app)
  assert.doesNotMatch(single, /17 tests passed/, 'clicking a row header collapses that row')
  assert.match(single, /▾ thought/, 'other rows keep their expanded state')

  app.mockInput.pressKey('o', { ctrl: true })
  assert.match(await settle(app), /▸ thought/, 'Ctrl+O collapses everything again')
})

// ── Streaming updates repaint the row that changed ──────────────────────────
await withApp(state(), NORMAL, async (app, host) => {
  const items = host.get().items
  items.push({ kind: 'assistant', text: 'Reading', streamKey: '1:0:0' })
  host.set({ ...host.get(), items })
  const first = await settle(app)
  assert.match(first, /Reading/, 'an appended item renders')
  assert.equal(
    rows(first).slice(0, rows(first).length - 5).filter(line => HOLE_GLYPH.test(line)).length,
    0,
    'the mark leaves as soon as the first item lands',
  )

  items[0].text = 'Reading the manifest now.'
  host.set({ ...host.get(), items })
  assert.match(await settle(app), /the manifest now/, 'a streamed delta repaints its row')

  items.push({ kind: 'thinking', text: 'Start with the focused suite.', streamKey: '1:0:1', status: 'streaming' })
  items.push({ kind: 'tool', callId: 'c1', name: 'bash', args: '{}', summary: 'pnpm test', status: 'running' })
  host.set({ ...host.get(), items, phase: 'working' })
  const running = await settle(app)
  assert.match(running, /▸ thinking… {2}Start with the focused suite\./, 'a streaming thought labels itself')
  assert.match(running, /▸ shell {2}pnpm test/, 'a running tool call renders')
  assert.match(running, /running/, 'a running tool call reports its status')
  assert.match(composer(rows(running)).runtime, /working…/, 'the runtime strip reports the turn in flight')
  assert.match(composer(rows(running)).runtime, /deepseek-v4-pro/, 'without losing the model')

  const call = items.find(item => item.kind === 'tool')
  call.status = 'done'
  call.output = '17 tests passed'
  items.find(item => item.kind === 'thinking').status = 'done'
  host.set({ ...host.get(), items, phase: 'idle' })
  const settled = await settle(app)
  assert.match(settled, /\bok\b/, 'a correlated tool result settles the row in place')
  assert.doesNotMatch(settled, /17 tests passed/, 'the settled result stays collapsed')
  assert.match(composer(rows(settled)).runtime, /chat/, 'the strip returns to rest when the turn ends')
})

// ── Approvals and questions light the panel ─────────────────────────────────
await withApp(
  state({ items: conversation(), prompt: { kind: 'approval', toolName: 'bash', reason: 'runs pnpm test' } }),
  NORMAL,
  async (app) => {
    const frame = await settle(app)
    const panel = composer(rows(frame))
    assert.match(frame, /approve bash — runs pnpm test/, 'the approval names the tool and its reason')
    assert.match(panel.label, /▌ {2}APPROVE/, 'the panel relabels itself for what it is asking')
    assert.match(panel.runtime, /needs you/, 'the runtime strip escalates to the human')
    assert.match(panel.input, /y allow once/, 'the composer prompts for the answer it accepts')
    assert.match(panel.hints, /y allow once/, 'and the hint rail spells the keys out')
  },
)

await withApp(
  state({
    items: conversation(),
    prompt: {
      kind: 'question',
      question: 'Which package manager?',
      options: ['pnpm', 'npm'],
      multiSelect: true,
      index: 2,
      total: 3,
    },
  }),
  NORMAL,
  async (app) => {
    const frame = await settle(app)
    assert.match(frame, /question 2\/3 Which package manager\?/, 'a multi-question run shows its position')
    assert.match(frame, /1 {2}pnpm/, 'options are numbered as they are answered')
    assert.match(composer(rows(frame)).label, /ANSWER/, 'the panel says it wants an answer')
  },
)

// ── The startup picker ──────────────────────────────────────────────────────
const pickerPrompt = {
  kind: 'session-pick',
  sessions: [
    { id: 'session-491e9d98-0f7e-57b1-edf6-2c1a4b7d9e30', startedAt: 1_755_100_000_000 },
    { id: 'session-7c21ab04-52aa-4f0b-9d31-77c0e2a1b8f4', startedAt: 1_755_000_000_000 },
  ],
}

await withApp(state({ model: '', session: '', prompt: pickerPrompt }), WIDE, async (app) => {
  const lines = rows(await settle(app))
  const sessionRow = lines.find(line => line.includes('491e9d98'))
  assert.ok(sessionRow.length < 80, `the palette reads as a list, not a table (${sessionRow.length} columns)`)
  assert.match(composer(lines).label, /SESSION/, 'the panel names the choice it is waiting on')
})

await withApp(state({ model: '', session: '', prompt: pickerPrompt }), NORMAL, async (app, host) => {
  let submitted = null
  host.setSubmit((value) => { submitted = value })

  const frame = await settle(app)
  assert.match(frame, /resume a session in this folder/, 'the picker explains itself')
  assert.match(frame, /2 found/, 'the picker counts what it found')
  assert.match(frame, /❯ 1 {2}491e9d98/, 'sessions are listed by their identifying head')
  assert.match(frame, /n {2}new session/, 'starting fresh is an explicit choice')
  assert.match(composer(rows(frame)).hints, /↑↓ move/, 'picker keys are spelled out')

  app.mockInput.pressArrow('down')
  app.mockInput.pressEnter()
  await settle(app)
  assert.equal(submitted, '2', 'down + enter resumes the second session')

  submitted = null
  app.mockInput.pressArrow('down')
  app.mockInput.pressEnter()
  await settle(app)
  assert.equal(submitted, 'n', 'down + enter on the new-session row starts fresh')

  submitted = null
  app.mockInput.pressKey('q')
  await settle(app)
  assert.equal(submitted, 'q', 'q quits')
})

// ── Resize reflows both ways, and the composer survives it ──────────────────
await withApp(state({ items: conversation() }), WIDE, async (app) => {
  assert.ok(composer(rows(await settle(app))).base.length >= 150, 'the wide composer spans the frame')

  app.resize(80, 24)
  const compact = rows(await settle(app))
  assert.equal(compact.length, 24, 'the frame follows the new height')
  assert.match(composer(compact).label, /MESSAGE/, 'the composer survives a shrink')
  assert.ok(compact.every(line => line.length <= 80), 'nothing overflows the narrower terminal')

  app.resize(160, 45)
  assert.ok(composer(rows(await settle(app))).base.length >= 150, 'growing back restores the wide composer')
})

// ── A long transcript never pushes the composer off screen ──────────────────
await withApp(
  state({ items: Array.from({ length: 60 }, (_, index) => ({ kind: 'user', text: `message ${index}` })) }),
  NORMAL,
  async (app) => {
    const bottom = await settle(app)
    assert.match(bottom, /message 59/, 'a long transcript sticks to the newest message')
    assert.match(composer(rows(bottom)).label, /MESSAGE/, 'and the composer is still there')

    app.mockInput.pressKey(PAGE_UP)
    const scrolled = await settle(app)
    assert.doesNotMatch(scrolled, /message 59/, 'PageUp scrolls back through history')
    assert.match(composer(rows(scrolled)).label, /MESSAGE/, 'the composer does not scroll with it')

    app.mockInput.pressKey(PAGE_DOWN)
    app.mockInput.pressKey(PAGE_DOWN)
    assert.match(await settle(app), /message 59/, 'PageDown returns to the newest message')
  },
)

console.log('tui-smoke: all assertions passed')
