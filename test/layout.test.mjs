// Pure contracts for the terminal workspace. `layoutFor` is the single place
// the UI decides what a terminal size can afford, `fitHints`/`fitSegments` are
// the single place a rail decides what to drop, the telemetry module is the
// single place harness numbers become text, and `hole.ts` is the single place
// the identity mark is built — pinning them here keeps the responsive rules,
// the honesty of the status strip, and the mark's visual qualities verifiable
// without rendering a frame.

import { strict as assert } from 'node:assert'
import { fitHints, fitParts, fitSegments, layoutFor, leadSentence, shortPath, shortSession } from '../lib/ui.mjs'
import { HOLE, holeHeight, holeWidth } from '../lib/hole.mjs'
import {
  contextBand,
  EMPTY_TELEMETRY,
  formatContext,
  formatTokens,
  inventoryChips,
  MCP_CLIENT_MODULE,
  readContextUsage,
  readInventory,
} from '../lib/telemetry.mjs'

// Three reference terminals plus the wall-display case the redesign has to stop
// wasting.
const wide = layoutFor(160, 45)
const normal = layoutFor(100, 34)
const compact = layoutFor(80, 24)
const huge = layoutFor(220, 60)

assert.equal(wide.density, 'wide')
assert.equal(normal.density, 'normal')
assert.equal(compact.density, 'compact')

// ── Two widths: chrome takes the terminal, prose takes a readable measure ────
assert.equal(wide.frame, 156, 'a 160-column terminal keeps a 2-column margin and uses the rest')
assert.equal(normal.frame, 96, 'a 100-column terminal keeps a 2-column margin')
assert.equal(compact.frame, 78, 'an 80-column terminal keeps a 1-column margin')
assert.equal(huge.frame, 216, 'a 220-column terminal is not framed into an island')

assert.equal(wide.panel, 156, 'the composer spans the frame at 160 columns')
assert.equal(huge.panel, 216, 'and spans it on a wall display too, rather than islanding')
assert.equal(compact.panel, 78, 'the composer spans everything a compact terminal has')
for (const metrics of [wide, normal, compact, huge]) {
  assert.equal(metrics.panel, metrics.frame, 'chrome always takes the whole frame')
}

assert.equal(wide.stream, 120, 'prose stops at a readable measure')
assert.equal(huge.stream, 120, 'prose stops there however wide the terminal is')
assert.equal(compact.stream, 78, 'a compact terminal gives prose everything it has')
for (const metrics of [wide, normal, compact, huge]) {
  assert.ok(metrics.stream <= metrics.frame, 'prose never exceeds the frame')
  assert.ok(metrics.panel <= metrics.frame, 'the composer never exceeds the frame')
  assert.ok(metrics.stream <= metrics.panel, 'the composer is never narrower than the prose measure')
}

// The frame never exceeds the terminal, at any size, including absurd ones.
for (let width = 10; width <= 400; width += 1) {
  const metrics = layoutFor(width, 30)
  assert.ok(metrics.frame + metrics.margin * 2 <= Math.max(width, 16), `frame fits width ${width}`)
  assert.ok(metrics.picker <= metrics.frame, `the palette fits the frame at width ${width}`)
  assert.ok(metrics.summary >= 12, `summary budget stays usable at width ${width}`)
}

// ── The identity mark degrades before content does ──────────────────────────
assert.equal(huge.hole, 'hero', 'a 220x60 terminal gets the full cinematic splash')
assert.equal(wide.hole, 'wide', 'a 160x45 terminal gets the wide splash')
assert.equal(normal.hole, 'medium', 'a 100x34 terminal gets the medium splash')
assert.equal(compact.hole, 'small', 'an 80x24 terminal gets the compact source-derived splash')
assert.equal(layoutFor(80, 18).hole, 'none', 'a short terminal shows no mark at all')
assert.equal(layoutFor(60, 24).hole, 'small', 'a narrow terminal drops to the small mark')
assert.equal(layoutFor(52, 24).hole, 'none', 'a terminal that cannot hold the full small frame shows none')

assert.equal(wide.starters, 3)
assert.equal(compact.starters, 2)
assert.equal(layoutFor(80, 18).starters, 1)
assert.equal(layoutFor(80, 12).starters, 0)

// ── Status degradation order ────────────────────────────────────────────────
assert.equal(wide.place, true)
assert.equal(wide.session, true)
assert.equal(compact.place, true, 'the working directory survives at 80 columns')
assert.equal(compact.session, false, 'the session id is the first thing the strip gives up')
assert.equal(layoutFor(50, 24).place, false, 'a very narrow strip keeps only the name')

// ── Hints: lit keys, quiet labels, dropped from the tail ────────────────────
const hints = [
  { key: 'enter', label: 'send' },
  { key: 'ctrl+o', label: 'details' },
  { key: 'pgup/pgdn', label: 'scroll' },
  { key: '/help', label: 'commands' },
]
assert.equal(fitHints(hints, 80).length, 4, 'a wide rail keeps every shortcut')
assert.equal(fitHints(hints, 30).length, 2, 'a narrow rail drops the tail')
assert.deepEqual(fitHints(hints, 30).map(hint => hint.key), ['enter', 'ctrl+o'], 'and keeps the most useful')
assert.equal(fitHints(hints, 2).length, 1, 'the first shortcut is never dropped')
assert.equal(fitHints([], 40).length, 0)
for (const budget of [4, 12, 30, 64, 120]) {
  const kept = fitHints(hints, budget)
  const width = kept.reduce((total, hint) => total + hint.key.length + 1 + hint.label.length, 0)
    + Math.max(0, kept.length - 1) * 2
  assert.ok(kept.length === 1 || width <= budget, `fitHints respects budget ${budget}`)
}

// The runtime strip drops from the tail too, and never drops everything.
const parts = [{ text: 'chat' }, { text: 'deepseek-v4-pro' }, { text: '32% ctx' }, { text: '47 plugins' }]
assert.equal(fitParts(parts, 60, 3).length, 4, 'a wide strip keeps every field')
assert.deepEqual(
  fitParts(parts, 32, 3).map(part => part.text),
  ['chat', 'deepseek-v4-pro', '32% ctx'],
  'a narrow strip keeps mode, model and context',
)
assert.equal(fitParts(parts, 1, 3).length, 1, 'the strip shortens rather than vanishing')
for (const budget of [4, 10, 26, 40, 80]) {
  const kept = fitParts(parts, budget, 3)
  const width = kept.reduce((sum, part) => sum + part.text.length, 0) + Math.max(0, kept.length - 1) * 3
  assert.ok(kept.length === 1 || width <= budget, `fitParts respects budget ${budget}`)
}

const segments = ['enter send', 'ctrl+o details', '/help', 'pgup/pgdn scroll']
assert.equal(fitSegments(segments, 40), 'enter send · ctrl+o details · /help')
assert.equal(fitSegments(segments, 6), 'enter…')
assert.equal(fitSegments([], 10), '')

// ── Session ids and paths ───────────────────────────────────────────────────
assert.equal(shortSession('session-491e9d98-0f7e-57b1-edf6-2c1a4b7d9e30'), '491e9d98')
assert.equal(shortSession('short'), 'short')
assert.equal(shortPath('D:\\dsh-dev\\dsh-tui', 40), 'D:\\dsh-dev\\dsh-tui')
assert.equal(shortPath('D:\\a\\b\\c\\dsh-tui', 12), '…\\c\\dsh-tui')
assert.equal(shortPath('/home/me/work/dsh-tui', 14), '…/work/dsh-tui')
assert.equal(shortPath('', 20), '')

assert.equal(leadSentence('First one. Second one.'), 'First one.')
assert.equal(leadSentence('   '), '')

// ── Telemetry: real numbers, or an honest unknown ───────────────────────────
assert.equal(formatTokens(0), '0')
assert.equal(formatTokens(950), '950')
assert.equal(formatTokens(1_500), '1.5k')
assert.equal(formatTokens(41_180), '41k')
assert.equal(formatTokens(2_400_000), '2.4m')

// No sample yet is a real state, and it must not be dressed up as 0%.
const pending = { source: 'none' }
assert.equal(formatContext(pending, 24), 'ctx pending')
assert.equal(formatContext(pending, 8), 'ctx —')
assert.doesNotMatch(formatContext(pending, 24), /\d/, 'a pending context reports no number at all')
assert.equal(contextBand(pending), 'unknown')

const full = { used: 552_482, window: 1_000_000, source: 'pressure' }
assert.equal(formatContext(full, 24), '55% ctx · 552k/1.0m')
assert.equal(formatContext(full, 16), '55% ctx · 552k')
assert.equal(formatContext(full, 10), '55% ctx')
assert.equal(contextBand(full), 'calm')
assert.equal(contextBand({ used: 750_000, window: 1_000_000, source: 'projected' }), 'high')
assert.equal(contextBand({ used: 950_000, window: 1_000_000, source: 'projected' }), 'critical')

// A sample with no advertised window still reports what it knows.
const windowless = { used: 8_200, source: 'pressure' }
assert.equal(formatContext(windowless, 24), '8.2k ctx')
assert.equal(contextBand(windowless), 'unknown')

// ── The projection read: projected wins, pressure is the fallback ───────────
const projections = (values) => ({ snapshot: () => ({ values }) })
assert.deepEqual(
  readContextUsage(projections({ contextPressure: { projectedTokens: 900, pressureTokens: 700, contextWindow: 4_000 } }), {}),
  { used: 900, window: 4_000, source: 'projected' },
  'projectedTokens is preferred over the bare sample',
)
assert.deepEqual(
  readContextUsage(projections({ contextPressure: { pressureTokens: 700, contextWindow: 4_000 } }), {}),
  { used: 700, window: 4_000, source: 'pressure' },
  'pressureTokens is the fallback',
)
assert.deepEqual(
  readContextUsage(projections({ contextPressure: { contextWindow: 4_000 } }), {}),
  { window: 4_000, source: 'none' },
  'a window with no sample is still unknown occupancy',
)
assert.deepEqual(readContextUsage(projections({}), {}), { source: 'none' }, 'an unregistered projection is unknown')
assert.deepEqual(readContextUsage(undefined, {}), { source: 'none' }, 'an absent service is unknown, not zero')
assert.deepEqual(readContextUsage(projections({}), undefined), { source: 'none' }, 'no session is unknown too')
assert.deepEqual(
  readContextUsage({ snapshot() { throw new Error('mid-reload') } }, {}),
  { source: 'none' },
  'a throwing registry degrades to unknown',
)

// ── The loader read: enabled non-group entries, MCP by module specifier ─────
const loader = (entries) => ({ entries: () => entries })
assert.deepEqual(
  readInventory(loader([
    { options: { name: '@deepseek-ai/dsh-base' } },
    { options: { name: 'group-a', group: true } },
    { options: { name: '@deepseek-ai/dsh-shell' }, disabled: true },
    { options: { name: MCP_CLIENT_MODULE } },
    { options: { name: MCP_CLIENT_MODULE } },
    { options: { name: MCP_CLIENT_MODULE }, disabled: true },
  ])),
  { plugins: 3, mcp: 2, known: true },
  'groups and disabled entries are excluded; each enabled mcp-client entry is one server',
)
assert.deepEqual(readInventory(undefined), { plugins: 0, mcp: 0, known: false }, 'no loader is unknown, not zero')
assert.deepEqual(readInventory({}), { plugins: 0, mcp: 0, known: false }, 'a non-loader is unknown too')
assert.deepEqual(
  readInventory({ *entries() { throw new Error('mid-reload') } }),
  { plugins: 0, mcp: 0, known: false },
  'a loader that throws mid-iteration degrades to unknown',
)

// An unknown inventory prints nothing at all rather than a fabricated zero.
assert.deepEqual(inventoryChips({ plugins: 0, mcp: 0, known: false }, false), [])
assert.deepEqual(EMPTY_TELEMETRY.inventory, { plugins: 0, mcp: 0, known: false })
assert.equal(EMPTY_TELEMETRY.context.source, 'none')

const chips = inventoryChips({ plugins: 47, mcp: 2, known: true }, false)
assert.deepEqual(chips.map(chip => chip.text), ['2 mcp', '47 plugins'])
assert.deepEqual(inventoryChips({ plugins: 47, mcp: 2, known: true }, true).map(chip => chip.text), ['2', '47'])
assert.deepEqual(
  inventoryChips({ plugins: 12, mcp: 0, known: true }, false).map(chip => chip.text),
  ['0 mcp', '12 plugins'],
  'a known zero remains visible rather than looking like missing telemetry',
)

// ── The identity mark is a cinematic black-hole splash ─────────────────────
const splashSizes = {
  hero: [132, 31],
  wide: [108, 25],
  medium: [80, 19],
  small: [48, 11],
}

const rgb = (hex) => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
]
const luminance = (hex) => {
  const [red, green, blue] = rgb(hex)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

for (const [size, expected] of Object.entries(splashSizes)) {
  const rows = HOLE[size]
  const width = holeWidth(size)
  const height = holeHeight(size)
  assert.deepEqual([width, height], expected, `${size}: the generated frame keeps its intended dimensions`)
  assert.ok(rows.every(row => row.length === width), `${size}: every row is the same width`)

  // Half-block painting preserves two vertical source samples per terminal row.
  const painted = rows.flat().filter(cell => cell.glyph !== ' ')
  assert.ok(painted.every(cell => cell.glyph === '▀'), `${size}: painted cells are half-blocks`)
  assert.ok(painted.length > width * height * 0.2, `${size}: the splash materially occupies its frame`)

  // The new source is not an amber ramp: it must preserve the reference's
  // cold blue lens, white-hot disc, and red receding gas simultaneously.
  const tones = new Set(painted.flatMap(cell => [cell.fg, cell.bg]))
  assert.ok(tones.size >= 16, `${size}: adaptive colour retains photographic depth`)
  assert.ok([...tones].some((hex) => {
    const [red, green, blue] = rgb(hex)
    return blue > red * 1.2 && blue > green * 1.05 && blue > 40
  }), `${size}: the cool blue approaching side survives quantization`)
  assert.ok([...tones].some((hex) => {
    const [red, green, blue] = rgb(hex)
    return red > blue * 1.35 && red > green * 1.05 && red > 45
  }), `${size}: the red receding gas survives quantization`)
  assert.ok([...tones].some(hex => luminance(hex) > 225), `${size}: the disc keeps a white-hot highlight`)

  // The central region remains mostly dark inside a luminous frame: this is
  // the event horizon, not a generic bright spiral or filled ellipse.
  const center = rows
    .slice(Math.floor(height * 0.22), Math.ceil(height * 0.8))
    .flatMap(row => row.slice(Math.floor(width * 0.38), Math.ceil(width * 0.7)))
  const darkCenter = center.filter(cell => cell.glyph === ' '
    || Math.max(luminance(cell.fg), luminance(cell.bg)) < 32)
  assert.ok(darkCenter.length > center.length * 0.35, `${size}: a broad dark event horizon remains in the centre`)

  // Gas crosses the tilted composition instead of stopping at a circular logo.
  const leftGas = rows.some(row => row.slice(0, Math.ceil(width * 0.12)).some(cell => cell.glyph !== ' '))
  const rightGas = rows.some(row => row.slice(Math.floor(width * 0.72)).some(cell => cell.glyph !== ' '))
  assert.ok(leftGas && rightGas, `${size}: the accretion flow extends across both sides`)
}
assert.ok(holeWidth('hero') > holeWidth('wide'))
assert.ok(holeWidth('wide') > holeWidth('medium'))
assert.ok(holeWidth('medium') > holeWidth('small'))

console.log('layout: all assertions passed')
