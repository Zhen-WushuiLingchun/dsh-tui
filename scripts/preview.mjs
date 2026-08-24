// Print real OpenTUI character frames for the sizes the layout targets, so a
// design change can be judged against actual terminal output instead of a
// mental model. Run: `node --experimental-ffi scripts/preview.mjs [scene]`
//
// Scenes: empty (default), chat, expanded, picker, approval, question, working.

import { pathToFileURL } from 'node:url'
import { createHost, testRenderApp } from '../lib/ui.mjs'

export const SIZES = [
  { label: 'huge 220x60', width: 220, height: 60 },
  { label: 'wide 160x45', width: 160, height: 45 },
  { label: 'normal 100x34', width: 100, height: 34 },
  { label: 'compact 80x24', width: 80, height: 24 },
]

const base = {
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
}

const transcript = [
  { kind: 'user', text: 'Inspect this repository and tell me how the terminal UI is built.' },
  {
    kind: 'thinking',
    text: 'The package builds with tsdown and a Babel Solid transform, so the UI is OpenTUI plus SolidJS.',
    status: 'done',
  },
  {
    kind: 'tool',
    callId: 'call-1',
    name: 'bash',
    args: '{"command":"pnpm test"}',
    summary: 'pnpm test',
    output: 'startup-picker: all assertions passed\nevent-fold: all assertions passed',
    status: 'done',
  },
  {
    kind: 'assistant',
    text: 'The UI is **OpenTUI + SolidJS**, compiled by `tsdown`.\n\n```sh\npnpm test\n```\n\nThe transcript, prompts, and composer share one measured column.',
  },
]

export const scenes = {
  empty: () => ({ ...base }),
  chat: () => ({ ...base, items: transcript.map(item => ({ ...item })) }),
  expanded: () => ({ ...base, items: transcript.map(item => ({ ...item })) }),
  working: () => ({
    ...base,
    phase: 'working',
    items: [
      { kind: 'user', text: 'Run the tests.' },
      { kind: 'thinking', text: 'Start with the focused suite.', status: 'streaming' },
      {
        kind: 'tool',
        callId: 'call-2',
        name: 'bash',
        args: '{"command":"pnpm test"}',
        summary: 'pnpm test',
        status: 'running',
      },
    ],
  }),
  // No session is live at the picker, so there is no model and no context
  // sample yet — the strip has to say so rather than borrow the last one.
  picker: () => ({
    ...base,
    model: '',
    session: '',
    telemetry: { context: { source: 'none' }, inventory: { plugins: 47, mcp: 2, known: true } },
    prompt: {
      kind: 'session-pick',
      sessions: [
        { id: 'session-491e9d98-0f7e-57b1-edf6-2c1a4b7d9e30', startedAt: 1_755_100_000_000 },
        { id: 'session-7c21ab04-52aa-4f0b-9d31-77c0e2a1b8f4', startedAt: 1_755_000_000_000 },
      ],
    },
  }),
  approval: () => ({
    ...base,
    items: transcript.slice(0, 1).map(item => ({ ...item })),
    prompt: { kind: 'approval', toolName: 'bash', reason: 'runs `rm -rf build` in this folder' },
  }),
  question: () => ({
    ...base,
    items: transcript.slice(0, 1).map(item => ({ ...item })),
    prompt: {
      kind: 'question',
      question: 'Which package manager should the workspace use?',
      options: ['pnpm', 'npm', 'yarn'],
      multiSelect: false,
      index: 1,
      total: 1,
    },
  }),
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Mount one scene at one size and let it settle, then hand the live test
 * renderer to `visit` before tearing it down.
 */
export async function withScene(name, size, visit) {
  const scene = scenes[name]
  if (scene === undefined) throw new Error(`unknown scene: ${name}. try: ${Object.keys(scenes).join(', ')}`)
  const app = await testRenderApp(createHost(scene()), { width: size.width, height: size.height })
  try {
    if (name === 'expanded') app.mockInput.pressKey('o', { ctrl: true })
    for (let attempt = 0; attempt < 8; attempt++) {
      await app.renderOnce()
      await sleep(25)
    }
    return await visit(app)
  } finally {
    app.renderer.destroy()
  }
}

// Only the direct CLI run prints frames; span-dumping tools import `withScene`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '.').href) {
  const name = process.argv[2] ?? 'empty'
  if (scenes[name] === undefined) {
    console.error(`unknown scene: ${name}. try: ${Object.keys(scenes).join(', ')}`)
    process.exit(1)
  }
  for (const size of SIZES) {
    const frame = await withScene(name, size, app => app.captureCharFrame())
    const rule = '═'.repeat(size.width)
    console.log(`\n${size.label}  ·  scene: ${name}\n${rule}`)
    console.log(frame.replace(/ +$/gm, ''))
    console.log(rule)
  }
}
