/**
 * The dsh terminal workspace.
 *
 * One measured content column carries three layers that share the same left
 * spine and the same right edge: a single-row context rail, the conversation
 * ledger, and a persistent composer. Nothing is boxed, nothing floats in the
 * middle of an empty screen, and nothing stretches to fill a wide terminal — a
 * wider screen buys margin, not line length. The black hole survives only as a
 * small empty-state identity mark, sampled from an accretion-disk field rather
 * than drawn by hand, and it is gone the moment the transcript has content.
 *
 * @module dsh-tui/ui
 */

import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from 'solid-js'
import type { Accessor, Setter } from 'solid-js'
import { render, testRender, useKeyboard, useTerminalDimensions } from '@opentui/solid'
import type { JSX } from '@opentui/solid'
import { BoxRenderable, createCliRenderer, SyntaxStyle } from '@opentui/core'
import type { MarkdownOptions, ScrollBoxRenderable } from '@opentui/core'
import type { StreamItem } from './stream.ts'
import { formatImageBytes, type DraftImageSummary } from './attachments.ts'
import { HOLE, holeHeight, holeWidth } from './hole.ts'
import type { HoleSize } from './hole.ts'
import {
  contextBand,
  EMPTY_TELEMETRY,
  formatContext,
  inventoryChips,
} from './telemetry.ts'
import type { Telemetry } from './telemetry.ts'

export { EMPTY_TELEMETRY } from './telemetry.ts'
export type { Telemetry } from './telemetry.ts'

/**
 * A deliberately small palette. Neutrals do the structural work; the one warm
 * accent is spent only on focus, live state, and the identity mark; the two
 * status hues never appear outside a tool's outcome. Everything else — rails,
 * seams, summaries, shortcuts — is a neutral at one of four weights.
 */
export const palette = {
  /** Canvas. Warm-neutral near-black so the accent sits on it without vibrating. */
  bg: '#0b0a09',
  /** One step off the canvas: the user's message band and the selected picker row. */
  surface: '#141311',
  /**
   * The composer's fill. Deliberately a bigger step than {@link surface}: this
   * is the one solid object on the screen and it has to be findable at a glance
   * on a black terminal, which is exactly what the previous single-rule
   * composer failed to be.
   */
  panel: '#2a251d',
  /** Warm band reserved for a request that blocks the conversation. */
  attention: '#2c2113',
  /** Structural seams: the composer rule and quiet left rules. */
  line: '#2c2823',
  /** Tertiary text: shortcut hints, status words, labels. */
  faint: '#6a635b',
  /** Secondary text: activity summaries, reasoning bodies, arguments. */
  muted: '#948d85',
  /** Primary reading text. */
  text: '#e8e3dc',
  /** The single warm accent: focus, live state, identity. Nothing else. */
  accent: '#e2a24d',
  /** Accent at rest, for the identity mark's lit rim and shell sigils. */
  accentDim: '#98703a',
  /** Cooling gas: the identity mark's mid tones. */
  ember: '#7a4a22',
  /** The rarefied outer gas trailing off the identity mark. */
  emberFaint: '#4a2d16',
  /** The user's own voice. */
  cool: '#7f9cb8',
  /** Succeeded. */
  ok: '#82a67d',
  /** Failed. */
  error: '#d97070',
  /** Literals and inline code inside markdown. */
  code: '#c2a374',
} as const

/** Markdown and fenced-code colors shared by model answers and reasoning. */
const markdownSyntax = SyntaxStyle.fromStyles({
  default: { fg: palette.text },
  text: { fg: palette.text },
  comment: { fg: palette.faint, italic: true },
  string: { fg: palette.ok },
  number: { fg: palette.code },
  boolean: { fg: palette.code },
  keyword: { fg: palette.cool, bold: true },
  function: { fg: palette.text },
  variable: { fg: palette.text },
  type: { fg: palette.code },
  operator: { fg: palette.muted },
  punctuation: { fg: palette.muted },
  'markup.heading': { fg: palette.text, bold: true },
  'markup.strong': { fg: palette.text, bold: true },
  'markup.italic': { fg: palette.muted, italic: true },
  'markup.strikethrough': { fg: palette.faint },
  'markup.quote': { fg: palette.muted, italic: true },
  'markup.list': { fg: palette.accentDim },
  'markup.raw': { fg: palette.code },
  'markup.link': { fg: palette.cool, underline: true },
  'markup.link.label': { fg: palette.cool },
  'markup.link.url': { fg: palette.faint, underline: true },
})

/**
 * Fenced code is the densest thing a model sends. Wrapping the renderer's own
 * code block in a quiet left rule separates it from prose without a full box;
 * the inner margin moves to the frame so the rule stops at the last code line.
 */
const frameCodeBlocks: MarkdownOptions['renderNode'] = (token, context) => {
  if (token.type !== 'code') return undefined
  const inner = context.defaultRender()
  if (inner === null) return undefined
  inner.marginBottom = 0
  // Unhighlighted code (no grammar for the fence's language) otherwise falls
  // back to the text buffer's own white; keep it inside the palette.
  ;(inner as unknown as { fg: string }).fg = palette.text
  const frame = new BoxRenderable(inner.ctx, {
    flexDirection: 'column',
    border: ['left'],
    borderColor: palette.line,
    paddingLeft: 1,
    marginBottom: 1,
  })
  frame.add(inner)
  return frame
}

/** One resumable session offered by the startup picker. */
export interface SessionChoice {
  /** Persisted session id. */
  id: string
  /** Creation time, epoch milliseconds. */
  startedAt: number
}

/** A pending interaction the composer must resolve. */
export type PendingPrompt =
  | { kind: 'approval'; toolName: string; reason?: string }
  | { kind: 'question'; question: string; options: string[]; multiSelect: boolean; index: number; total: number }
  | { kind: 'session-pick'; sessions: SessionChoice[] }

/** One immutable snapshot of the UI state. */
export interface UiState {
  items: StreamItem[]
  prompt: PendingPrompt | null
  /** Working directory this terminal runs in, shown on the context rail. */
  cwd: string
  /** `provider/model` for the runtime strip; empty until a session is live. */
  model: string
  /** Session id for the identity strip; empty until a session is live. */
  session: string
  /** Exact selected-route image capability resolved by the Harness adapter. */
  imageInput: 'supported' | 'unsupported' | 'unknown'
  /** Unsent local images; bytes remain runner-owned and never enter UiState. */
  draftImages: DraftImageSummary[]
  /** Live runtime facts read from the harness; never estimated locally. */
  telemetry: Telemetry
  /** Short transient notice (`starting…`) shown while no turn is running. */
  notice: string
  /** Whether a turn is in flight. */
  phase: 'idle' | 'working'
}

/** Mutable host the runner owns and the App subscribes to. */
export interface Host {
  set(state: UiState): void
  get(): UiState
  subscribe(listener: () => void): () => void
  submit(value: string): void
  /** Tear down the real renderer; a no-op until renderApp binds it. */
  close(): void
}

/** Create a minimal mutable host over an initial snapshot. */
export function createHost(initial: UiState): Host & {
  setSubmit(handler: (value: string) => void): void
  setClose(handler: () => void): void
} {
  let state = initial
  const listeners = new Set<() => void>()
  let submitHandler: (value: string) => void = () => {}
  let closeHandler: () => void = () => {}
  const host: Host = {
    set(next) {
      state = next
      for (const listener of listeners) listener()
    },
    get() {
      return state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    submit(value) {
      submitHandler(value)
    },
    close() {
      closeHandler()
    },
  }
  return Object.assign(host, {
    setSubmit(handler: (value: string) => void): void { submitHandler = handler },
    setClose(handler: () => void): void { closeHandler = handler },
  })
}

/** Shallow equality over the flat, primitive-valued fields of a transcript item. */
function sameItem(left: StreamItem, right: StreamItem): boolean {
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  return keys.every(key => a[key] === b[key])
}

/** One transcript row: a stable identity for `For` plus a signal carrying its item. */
interface Row {
  item: Accessor<StreamItem>
  /** Last snapshot handed to the signal, so untouched rows are skipped. */
  last: StreamItem
  set: Setter<StreamItem>
}

/**
 * `foldEvent` appends to, and mutates inside, one long-lived array — which a
 * plain signal cannot see. Mirroring it as one signal per row keeps both halves
 * of that behavior working: appending swaps the row list, while a streaming
 * answer or a settling tool call only re-pushes its own row, so the transcript
 * repaints in place instead of rebuilding.
 */
function createRowMirror(): { rows: Accessor<Row[]>; sync: (items: readonly StreamItem[]) => void } {
  const [rows, setRows] = createSignal<Row[]>([])
  // Held outside the signal so syncing never reads reactive state.
  let current: Row[] = []
  const sync = (items: readonly StreamItem[]): void => {
    const structural = items.length !== current.length
    const next = structural ? current.slice(0, items.length) : current
    for (const [index, item] of items.entries()) {
      const row = next[index]
      if (row === undefined) {
        const copy = { ...item }
        const [get, set] = createSignal<StreamItem>(copy)
        next.push({ item: get, last: copy, set })
      } else if (!sameItem(row.last, item)) {
        const copy = { ...item }
        row.last = copy
        row.set(() => copy)
      }
    }
    if (structural) {
      current = next
      setRows(next)
    }
  }
  return { rows, sync }
}

/** Terminal size classes the layout adapts to. */
export type Density = 'compact' | 'normal' | 'wide'

/**
 * Everything the layout derives from the terminal size, resolved once per
 * resize.
 *
 * Two widths, not one. Chrome — the identity strip, the composer panel, the
 * hint rail — takes the whole working frame, so a 200-column terminal is used
 * rather than framed by a narrow island. Prose takes `stream`, which stops at a
 * readable measure, and is left-aligned inside that frame so both share an edge.
 */
export interface Metrics {
  density: Density
  /** Columns of terminal left as margin on each side of the frame. */
  margin: number
  /** The working frame: identity strip, composer panel, and hint rail span it. */
  frame: number
  /** Width of the composer panel; the frame, bounded so it never sprawls. */
  panel: number
  /** Reading column for the transcript, left-aligned inside the frame. */
  stream: number
  /** Which black-hole asset the empty state can afford, if any. */
  hole: HoleSize | 'none'
  /** How many starter prompts the empty state has room for. */
  starters: number
  /** Width of the session palette, kept narrower than the reading column. */
  picker: number
  /** Whether the identity strip carries the working directory. */
  place: boolean
  /** Whether the identity strip carries the session id. */
  session: boolean
  /** Whether the identity strip gets a blank row beneath it. */
  breathe: boolean
  /** Character budget for a collapsed activity summary. */
  summary: number
}

/** Widest reading measure for prose; past this, extra width becomes frame, not line. */
const MAX_STREAM = 120

/** Widest session palette: a chooser should read as a list, never as a table. */
const MAX_PICKER = 64

/**
 * Resolve the layout for one terminal size.
 * @param width - terminal columns.
 * @param height - terminal rows.
 */
export function layoutFor(width: number, height: number): Metrics {
  const density: Density = width < 90 ? 'compact' : width < 132 ? 'normal' : 'wide'
  const margin = width >= 100 ? 2 : width >= 60 ? 1 : 0
  const frame = Math.max(16, width - margin * 2)
  const stream = Math.min(frame, MAX_STREAM)
  return {
    density,
    margin,
    frame,
    // Chrome takes the whole frame. A 200-column terminal that renders a
    // 104-column island has wasted half the screen, which is the specific
    // failure this layout exists to fix.
    panel: frame,
    stream,
    // The supplied cinematic frame scales by discrete source-derived tiers.
    // Each tier stays whole: clipping the lensing arc or its gas trail would
    // destroy the composition, so a terminal either gets a complete frame or
    // the next smaller one.
    hole: height >= 52 && frame >= holeWidth('hero') + 8
      ? 'hero'
      : height >= 40 && frame >= holeWidth('wide') + 8
        ? 'wide'
        : height >= 31 && frame >= holeWidth('medium') + 6
          ? 'medium'
          : height >= 23 && frame >= holeWidth('small') + 6 ? 'small' : 'none',
    starters: height >= 30 ? 3 : height >= 23 ? 2 : height >= 17 ? 1 : 0,
    picker: Math.min(frame, MAX_PICKER),
    place: frame >= 56,
    session: frame >= 92,
    breathe: height >= 22,
    summary: Math.max(12, stream - (density === 'compact' ? 26 : 34)),
  }
}

/** Truncate to `max` columns, marking the cut with an ellipsis. */
function clip(value: string, max: number): string {
  if (max <= 0) return ''
  if (value.length <= max) return value
  if (max === 1) return '…'
  return `${value.slice(0, max - 1)}…`
}

/**
 * Join hint segments with a middle dot, dropping trailing segments until the
 * line fits. Callers therefore order segments most-useful first.
 * @param segments - hint fragments, most important first.
 * @param budget - available columns.
 */
export function fitSegments(segments: readonly string[], budget: number): string {
  const kept = [...segments]
  while (kept.length > 0) {
    const line = kept.join(' · ')
    if (line.length <= budget) return line
    kept.pop()
  }
  return clip(segments[0] ?? '', budget)
}

/** One shortcut on the hint rail: a lit key and a quiet label. */
export interface Hint {
  key: string
  label: string
}

/**
 * Keep the hints that fit, dropping from the tail so the most useful shortcut
 * is the last to go. Rendering them as separate lit-key/quiet-label pairs is
 * what makes the row scan as a keymap instead of a run-on sentence, so the fit
 * has to be computed over the pairs rather than over a joined string.
 * @param hints - shortcuts, most important first.
 * @param budget - available columns.
 */
export function fitHints(hints: readonly Hint[], budget: number): Hint[] {
  const width = (kept: readonly Hint[]): number =>
    kept.reduce((total, hint) => total + hint.key.length + 1 + hint.label.length, 0)
    + Math.max(0, kept.length - 1) * 2
  const kept = [...hints]
  while (kept.length > 1 && width(kept) > budget) kept.pop()
  return kept
}

/**
 * Keep the leading parts that fit on one row, dropping from the tail. The first
 * part is never dropped: a strip that has run out of room should shorten, not
 * disappear.
 * @param parts - segments in priority order, most important first.
 * @param width - available columns.
 * @param separator - columns each join costs, including its padding.
 */
export function fitParts<T extends { text: string }>(
  parts: readonly T[],
  width: number,
  separator: number,
): T[] {
  const total = (kept: readonly T[]): number =>
    kept.reduce((sum, part) => sum + part.text.length, 0) + Math.max(0, kept.length - 1) * separator
  const kept = [...parts]
  while (kept.length > 1 && total(kept) > width) kept.pop()
  return kept
}

/** `session-491e9d98-…` → `491e9d98`: the identifying head of a session id. */
export function shortSession(id: string, max = 8): string {
  const body = id.startsWith('session-') ? id.slice('session-'.length) : id
  return body.replace(/-/g, '').slice(0, max)
}

/** `deepseek-official/deepseek-chat` → `deepseek-chat` when the rail is short on room. */
function shortModel(model: string): string {
  const slash = model.lastIndexOf('/')
  return slash === -1 ? model : model.slice(slash + 1)
}

/**
 * Shorten a working directory from the left, dropping whole leading segments so
 * the folder you are actually in always survives. The platform's own separator
 * is preserved, because the rail is quoting a real path back to you.
 * @param path - working directory, in either separator style.
 * @param max - available columns.
 */
export function shortPath(path: string, max: number): string {
  const sep = path.includes('\\') ? '\\' : '/'
  const trimmed = path.replace(/([^\\/])[\\/]+$/, '$1')
  if (trimmed === '' || trimmed.length <= max) return trimmed
  const parts = trimmed.split(/[\\/]/)
  let tail = parts.pop() ?? ''
  while (parts.length > 0 && `…${sep}${parts[parts.length - 1]}${sep}${tail}`.length <= max) {
    tail = `${parts.pop() ?? ''}${sep}${tail}`
  }
  return parts.length === 0 ? clip(tail, max) : clip(`…${sep}${tail}`, max)
}

/** Local `YYYY-MM-DD HH:MM` for a session's creation time. */
function formatStarted(startedAt: number): string {
  const date = new Date(startedAt)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function isShell(name: string): boolean {
  return /(^|[-_/])(bash|shell|powershell|pwsh)([-_/]|$)/i.test(name)
}

/** Lowercase row label for one tool call; shell-alikes collapse to `shell`. */
function toolLabel(name: string): string {
  if (isShell(name)) return 'shell'
  return name === '' ? 'tool' : name.toLowerCase()
}

/** The status word and hue for one tool call. */
function toolTone(status: 'running' | 'done' | 'error'): { word: string; color: string } {
  if (status === 'running') return { word: 'running', color: palette.accent }
  if (status === 'error') return { word: 'failed', color: palette.error }
  return { word: 'ok', color: palette.ok }
}

/** Size hint for a captured reasoning block; 0 when there is nothing to show. */
function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length
}

/** The opening sentence of a reasoning block, so a collapsed thought still says something. */
export function leadSentence(text: string): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  if (flat === '') return ''
  const stop = flat.search(/[.!?](\s|$)/)
  return stop === -1 ? flat : flat.slice(0, stop + 1)
}

// ---------------------------------------------------------------------------
// The empty state
// ---------------------------------------------------------------------------

/** Example openers, phrased as things this terminal can actually be asked to do. */
const STARTERS = [
  'summarize this repository and how it builds',
  'run the test suite and explain the first failure',
  'review my uncommitted changes for bugs',
] as const

/** Local expand state for one activity row, rebased whenever `Ctrl+O` flips. */
function useDisclosure(expandAll: () => boolean): { open: () => boolean; toggle: () => void } {
  const [override, setOverride] = createSignal<boolean | null>(null)
  createEffect(on(expandAll, () => setOverride(null), { defer: true }))
  const open = (): boolean => override() ?? expandAll()
  return { open, toggle: () => setOverride(!open()) }
}

/**
 * One collapsible activity line: a disclosure header that always stays a single
 * row, plus a body that appears under a quiet left rule when opened. The marker
 * sits in the transcript's two-column gutter and the outcome is right-aligned
 * to the shared edge, so a run of activity reads down the page like a ledger.
 */
function ActivityRow(props: {
  open: boolean
  onToggle: () => void
  label: string
  labelColor: string
  detail: string
  right: string
  rightColor: string
  measure: number
  children?: JSX.Element
}) {
  return (
    <box flexDirection="column" flexShrink={0} width={props.measure} marginBottom={props.open ? 1 : 0}>
      <box flexDirection="row" height={1} justifyContent="space-between" onMouseUp={() => props.onToggle()}>
        <text fg={props.labelColor}>
          {`${props.open ? '▾' : '▸'} ${props.label}`}
          <span style={{ fg: palette.muted }}>{props.detail === '' ? '' : `  ${props.detail}`}</span>
        </text>
        <text fg={props.rightColor}>{props.right}</text>
      </box>
      <Show when={props.open}>
        <box
          flexDirection="column"
          gap={1}
          marginLeft={2}
          border={['left']}
          borderColor={palette.line}
          paddingLeft={1}
        >
          {props.children}
        </box>
      </Show>
    </box>
  )
}

function UserRow(props: { item: Extract<StreamItem, { kind: 'user' }>; measure: number }) {
  return (
    <box
      flexShrink={0}
      marginTop={1}
      width={props.measure}
      backgroundColor={palette.surface}
      border={['left']}
      borderStyle="heavy"
      borderColor={palette.cool}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={palette.text} wrapMode="word">{props.item.text}</text>
    </box>
  )
}

function AttachmentRow(props: { item: Extract<StreamItem, { kind: 'attachment' }>; measure: number }) {
  const image = (): Extract<StreamItem, { kind: 'attachment' }>['image'] => props.item.image
  const type = (): string => image().mediaType.replace('image/', '').replace('jpeg', 'jpg')
  const label = (): string => image().name ?? 'image'
  return (
    <box
      flexShrink={0}
      marginTop={1}
      width={props.measure}
      border={['left']}
      borderColor={props.item.role === 'user' ? palette.cool : palette.accentDim}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={palette.muted} wrapMode="word">
        <span style={{ fg: props.item.role === 'user' ? palette.cool : palette.accentDim }}>◇ image</span>
        {`  ${label()} · ${image().width}×${image().height} · ${type()} · ${formatImageBytes(image().bytes)}`}
      </text>
    </box>
  )
}

function AssistantRow(props: { item: Extract<StreamItem, { kind: 'assistant' }>; measure: number }) {
  return (
    <box flexShrink={0} marginTop={1} width={props.measure} paddingLeft={2}>
      <markdown
        content={props.item.text}
        syntaxStyle={markdownSyntax}
        renderNode={frameCodeBlocks}
        fg={palette.text}
        bg={palette.bg}
        streaming={true}
      />
    </box>
  )
}

function ThinkingRow(props: {
  item: Extract<StreamItem, { kind: 'thinking' }>
  expandAll: boolean
  metrics: Metrics
}) {
  const disclosure = useDisclosure(() => props.expandAll)
  const running = (): boolean => props.item.status === 'streaming'
  const words = (): number => countWords(props.item.text)
  return (
    <ActivityRow
      open={disclosure.open()}
      onToggle={disclosure.toggle}
      label={running() ? 'thinking…' : 'thought'}
      labelColor={running() ? palette.accent : palette.muted}
      // A collapsed thought still reports what it was about, so the row earns
      // its line without anyone having to open it.
      detail={clip(leadSentence(props.item.text), props.metrics.summary)}
      // A thought still being written has no outcome yet; the warm label is the
      // state, and the ledger's right column stays empty rather than guessing.
      right={running() || words() === 0 ? '' : `${words()} words`}
      rightColor={palette.faint}
      measure={props.metrics.stream}
    >
      <markdown
        content={props.item.text}
        syntaxStyle={markdownSyntax}
        fg={palette.muted}
        bg={palette.bg}
        streaming={true}
      />
    </ActivityRow>
  )
}

function ToolRow(props: { item: Extract<StreamItem, { kind: 'tool' }>; expandAll: boolean; metrics: Metrics }) {
  const disclosure = useDisclosure(() => props.expandAll)
  const tone = (): { word: string; color: string } => toolTone(props.item.status)
  const summary = (): string => props.item.summary === '' ? props.item.name : props.item.summary
  const shell = (): boolean => isShell(props.item.name)
  // A shell card already shows the command in full below; its JSON envelope
  // would only repeat it. Other tools have no such line, so they show theirs.
  const showArgs = (): boolean => props.item.args !== '' && !(shell() && props.item.summary !== '')
  return (
    <ActivityRow
      open={disclosure.open()}
      onToggle={disclosure.toggle}
      label={toolLabel(props.item.name)}
      labelColor={props.item.status === 'running' ? palette.accent : palette.muted}
      detail={clip(summary(), props.metrics.summary)}
      right={tone().word}
      rightColor={tone().color}
      measure={props.metrics.stream}
    >
      <Show when={shell() && props.item.summary !== ''}>
        <text fg={palette.text} wrapMode="word">
          <span style={{ fg: palette.accentDim }}>$ </span>{props.item.summary}
        </text>
      </Show>
      <Show when={showArgs()}>
        <text fg={palette.muted} wrapMode="word">{props.item.args}</text>
      </Show>
      <Show when={props.item.output !== undefined && props.item.output !== ''}>
        <text fg={props.item.status === 'error' ? palette.error : palette.text} wrapMode="word">
          {props.item.output}
        </text>
      </Show>
      <Show when={props.item.status === 'running' && props.item.output === undefined}>
        <text fg={palette.faint}>waiting for the tool result…</text>
      </Show>
    </ActivityRow>
  )
}

function SystemRow(props: { item: Extract<StreamItem, { kind: 'system' }>; measure: number }) {
  const failed = (): boolean => props.item.text.startsWith('✖') || props.item.text.startsWith('dsh:')
  return (
    <box
      flexShrink={0}
      marginTop={1}
      width={props.measure}
      border={['left']}
      borderColor={failed() ? palette.error : palette.line}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={failed() ? palette.error : palette.muted} wrapMode="word">{props.item.text}</text>
    </box>
  )
}

function StreamRow(props: { item: StreamItem; expandAll: boolean; metrics: Metrics }) {
  return (
    <Switch>
      <Match when={props.item.kind === 'user'}>
        <UserRow item={props.item as Extract<StreamItem, { kind: 'user' }>} measure={props.metrics.stream} />
      </Match>
      <Match when={props.item.kind === 'assistant'}>
        <AssistantRow
          item={props.item as Extract<StreamItem, { kind: 'assistant' }>}
          measure={props.metrics.stream}
        />
      </Match>
      <Match when={props.item.kind === 'attachment'}>
        <AttachmentRow
          item={props.item as Extract<StreamItem, { kind: 'attachment' }>}
          measure={props.metrics.stream}
        />
      </Match>
      <Match when={props.item.kind === 'thinking'}>
        <ThinkingRow
          item={props.item as Extract<StreamItem, { kind: 'thinking' }>}
          expandAll={props.expandAll}
          metrics={props.metrics}
        />
      </Match>
      <Match when={props.item.kind === 'tool'}>
        <ToolRow
          item={props.item as Extract<StreamItem, { kind: 'tool' }>}
          expandAll={props.expandAll}
          metrics={props.metrics}
        />
      </Match>
      <Match when={props.item.kind === 'system'}>
        <SystemRow item={props.item as Extract<StreamItem, { kind: 'system' }>} measure={props.metrics.stream} />
      </Match>
    </Switch>
  )
}

/** Width of the starter block: the longest opener it will actually show. */
function starterWidth(metrics: Metrics): number {
  const shown = STARTERS.slice(0, metrics.starters)
  const longest = shown.reduce((widest, starter) => Math.max(widest, starter.length), 0)
  return Math.min(metrics.frame, longest + 2)
}

/**
 * The black hole, painted with half-blocks: each cell's foreground is the upper
 * half of the image and its background is the lower half, which is what gives
 * the disk continuous light and shade instead of dithered speckle.
 */
function Hole(props: { size: HoleSize }) {
  return (
    <box flexDirection="column" flexShrink={0} width={holeWidth(props.size)}>
      <For each={HOLE[props.size]}>
        {row => (
          <text selectable={false}>
            <For each={row}>
              {cell => <span style={{ fg: cell.fg, bg: cell.bg }}>{cell.glyph}</span>}
            </For>
          </text>
        )}
      </For>
    </box>
  )
}

/**
 * The first screen.
 *
 * The mark sits centred over a short identity line and a few openers, and the
 * whole block rests just above the composer, so the bottom of the terminal is
 * dense and the empty space is one contiguous region at the top — where the
 * conversation will actually appear. It is gone the instant an item exists.
 */
function EmptyState(props: { metrics: Metrics }) {
  const blurb = (): string => props.metrics.frame < 70
    ? "the agent, its tools, and this folder's sessions"
    : "one window for the agent, its tools, and this folder's sessions"
  return (
    <box
      flexGrow={1}
      flexDirection="column"
      justifyContent="flex-end"
      alignItems="center"
      paddingBottom={1}
      width={props.metrics.frame}
    >
      <Show when={props.metrics.hole !== 'none'}>
        <Hole size={props.metrics.hole === 'none' ? 'small' : props.metrics.hole} />
        <box height={1} flexShrink={0} />
      </Show>
      <box flexDirection="column" flexShrink={0} alignItems="center">
        <text fg={palette.text} attributes={1}>deepseek harness</text>
        <text fg={palette.muted}>{blurb()}</text>
      </box>
      <Show when={props.metrics.starters > 0}>
        <box height={1} flexShrink={0} />
        {/* Centred as a block, left-aligned inside it: three ragged centred
            lines read as a poster, one flush column reads as a menu. */}
        <box flexDirection="column" flexShrink={0} width={starterWidth(props.metrics)}>
          <For each={STARTERS.slice(0, props.metrics.starters)}>
            {starter => (
              <text fg={palette.faint}>
                <span style={{ fg: palette.accentDim }}>{'› '}</span>{starter}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}

/**
 * The startup picker, anchored to the composer like a command palette so the
 * choice appears where the eye already is, and held to a palette measure so a
 * wide terminal does not stretch two facts across a hundred columns.
 */
function SessionPalette(props: { sessions: SessionChoice[]; selected: number; metrics: Metrics }) {
  const row = (index: number): { marker: string; fg: string; bg: string } => {
    const active = index === props.selected
    return {
      marker: active ? '❯' : ' ',
      fg: active ? palette.text : palette.muted,
      bg: active ? palette.surface : palette.bg,
    }
  }
  return (
    <box
      flexGrow={1}
      flexDirection="column"
      justifyContent="flex-end"
      paddingBottom={1}
      width={props.metrics.stream}
    >
      <box flexDirection="column" flexShrink={0} width={props.metrics.picker}>
        <box flexDirection="row" height={1} justifyContent="space-between" paddingLeft={2}>
          <text fg={palette.text}>resume a session in this folder</text>
          <text fg={palette.faint}>{`${props.sessions.length} found`}</text>
        </box>
        <box height={1} flexShrink={0} />
        <For each={props.sessions}>
          {(session, index) => (
            <box flexDirection="row" height={1} backgroundColor={row(index()).bg} paddingRight={1}>
              <text fg={palette.accent}>{`${row(index()).marker} `}</text>
              <text fg={row(index()).fg}>{`${index() + 1}  ${shortSession(session.id)}`}</text>
              <box flexGrow={1} />
              <Show when={props.metrics.density !== 'compact'}>
                <text fg={palette.faint}>{formatStarted(session.startedAt)}</text>
              </Show>
            </box>
          )}
        </For>
        <box flexDirection="row" height={1} backgroundColor={row(props.sessions.length).bg} paddingRight={1}>
          <text fg={palette.accent}>{`${row(props.sessions.length).marker} `}</text>
          <text fg={row(props.sessions.length).fg}>{'n  new session'}</text>
        </box>
      </box>
    </box>
  )
}

/** An approval or question that blocks the turn until the composer answers it. */
function PromptPanel(props: { prompt: PendingPrompt | null; measure: number }) {
  const approval = (): Extract<PendingPrompt, { kind: 'approval' }> | null =>
    props.prompt?.kind === 'approval' ? props.prompt : null
  const question = (): Extract<PendingPrompt, { kind: 'question' }> | null =>
    props.prompt?.kind === 'question' ? props.prompt : null
  return (
    <Show when={approval() !== null || question() !== null}>
      <box
        flexDirection="column"
        flexShrink={0}
        width={props.measure}
        marginBottom={1}
        backgroundColor={palette.attention}
        border={['left']}
        borderStyle="heavy"
        borderColor={palette.accent}
        paddingLeft={1}
        paddingRight={1}
      >
        <Show when={approval()}>
          {value => (
            <text fg={palette.text} wrapMode="word">
              <span style={{ fg: palette.accent }}>approve </span>
              {value().toolName}{value().reason === undefined ? '' : ` — ${value().reason}`}
            </text>
          )}
        </Show>
        <Show when={question()}>
          {value => (
            <box flexDirection="column">
              <text fg={palette.text} wrapMode="word">
                <span style={{ fg: palette.accent }}>
                  {value().total > 1 ? `question ${value().index}/${value().total} ` : 'question '}
                </span>
                {value().question}
              </text>
              <For each={value().options}>
                {(option, index) => (
                  <text fg={palette.muted} wrapMode="word">{`  ${index() + 1}  ${option}`}</text>
                )}
              </For>
            </box>
          )}
        </Show>
      </box>
    </Show>
  )
}

/**
 * The identity strip: one row above the transcript saying where you are and
 * which session this is. It spans the whole working frame, so the surface has a
 * top edge instead of floating in the terminal.
 */
function IdentityStrip(props: { frame: number; place: string; session: string }) {
  return (
    <box flexDirection="row" flexShrink={0} height={1} width={props.frame} justifyContent="space-between">
      <text fg={palette.faint}>
        <span style={{ fg: palette.text, bold: true }}>dsh</span>
        {props.place === '' ? '' : `  ${props.place}`}
      </text>
      <text fg={palette.faint}>{props.session}</text>
    </box>
  )
}

/**
 * The composer panel's edge: a solid left bar and nothing else. Every other
 * slot is blank so the panel gains an edge without gaining a box.
 */
const PANEL_EDGE = {
  topLeft: '', topRight: '', bottomLeft: '', bottomRight: '',
  horizontal: ' ', vertical: '▌',
  topT: '', bottomT: '', leftT: '', rightT: '', cross: '',
} as const

/** The colours one context band paints its chip with. */
function bandColor(band: ReturnType<typeof contextBand>): string {
  if (band === 'critical') return palette.error
  if (band === 'high') return palette.accent
  if (band === 'calm') return palette.ok
  return palette.faint
}

/**
 * The runtime strip that lives on the composer's last row: what the terminal is
 * doing, which model is answering, how full its context is, and how much of the
 * harness is mounted. Every value is read from a real service — an absent
 * service prints nothing rather than a plausible zero.
 */
function RuntimeStrip(props: {
  mode: { text: string; color: string }
  model: string
  telemetry: Telemetry
  imageInput: UiState['imageInput']
  width: number
  compact: boolean
}) {
  /**
   * The strip in priority order. Mode, model and context lead, so a narrow
   * terminal loses the inventory chips and keeps the two facts that matter;
   * `fitParts` then drops from the tail rather than letting the row clip.
   */
  const parts = createMemo(() => {
    const usage = props.telemetry.context
    const all = [
      { text: props.mode.text, color: props.mode.color, mark: '' },
      ...props.model === '' ? [] : [{ text: props.model, color: palette.text, mark: '' }],
      { text: formatContext(usage, props.compact ? 12 : 22), color: bandColor(contextBand(usage)), mark: '' },
      ...props.model !== '' && props.imageInput === 'supported'
        ? [{ text: 'vision', color: palette.cool, mark: '◇' }]
        : [],
      ...inventoryChips(props.telemetry.inventory, props.compact)
        .map(chip => ({ text: chip.text, color: palette.muted, mark: chip.mark })),
    ]
    // Each join costs ` · `, and a marked chip costs its glyph and a space.
    return fitParts(all.map(part => ({ ...part, text: part.mark === '' ? part.text : `${part.mark} ${part.text}` })), props.width, 3)
  })
  return (
    <box flexDirection="row" height={1} width={props.width} gap={1}>
      <For each={parts()}>
        {(part, index) => (
          <box flexDirection="row" gap={1} flexShrink={0}>
            <Show when={index() > 0}><text fg={palette.faint}>·</text></Show>
            <text fg={part.color}>
              <Show when={part.mark !== ''}>
                <span style={{ fg: palette.accentDim }}>{`${part.mark} `}</span>
              </Show>
              {part.mark === '' ? part.text : part.text.slice(part.mark.length + 1)}
            </text>
          </box>
        )}
      </For>
    </box>
  )
}

/**
 * The persistent composer: a filled panel behind a heavy accent bar, carrying a
 * label, the input line, and the runtime strip, with a half-block base beneath
 * it. It is the one solid object on the screen, which is what makes it findable
 * on a black terminal, and it never leaves — only its bar colour and its label
 * change when something is waiting on you.
 */
function Composer(props: {
  metrics: Metrics
  label: string
  showInput: boolean
  attention: boolean
  value: string
  placeholder: string
  mode: { text: string; color: string }
  model: string
  telemetry: Telemetry
  imageInput: UiState['imageInput']
  note: string
  hints: Hint[]
  onInput: (value: string) => void
  onSubmit: (value: string) => void
}) {
  const edge = (): string => palette.accent
  const fill = (): string => props.attention ? palette.attention : palette.panel
  const inner = (): number => Math.max(4, props.metrics.panel - 4)
  return (
    <box flexDirection="column" flexShrink={0} width={props.metrics.panel}>
      <box
        flexDirection="column"
        flexShrink={0}
        width={props.metrics.panel}
        border={['left']}
        borderColor={edge()}
        // A solid half-block, not a box-drawing rule: the composer's edge has to
        // be visible at a glance on a black terminal, which a hairline is not.
        customBorderChars={PANEL_EDGE}
      >
        <box
          flexDirection="column"
          flexShrink={0}
          backgroundColor={fill()}
          paddingLeft={2}
          paddingRight={1}
        >
          <box flexDirection="row" height={1} justifyContent="space-between">
            <text fg={edge()} attributes={1}>{props.label}</text>
            <text fg={palette.faint}>{props.note}</text>
          </box>
          <box flexDirection="row" height={1}>
            <Show
              when={props.showInput}
              fallback={<text fg={palette.faint}>{props.placeholder}</text>}
            >
              <text fg={edge()} selectable={false}>›</text>
              <box flexGrow={1} minWidth={0} paddingLeft={1}>
                <input
                  focused={true}
                  value={props.value}
                  placeholder={props.placeholder}
                  placeholderColor={palette.faint}
                  fg={palette.text}
                  onInput={props.onInput}
                  onSubmit={props.onSubmit}
                />
              </box>
            </Show>
          </box>
          <RuntimeStrip
            mode={props.mode}
            model={props.model}
            telemetry={props.telemetry}
            imageInput={props.imageInput}
            width={inner()}
            compact={props.metrics.frame < 76}
          />
        </box>
      </box>
      {/* The panel's base: a half-block in the surface colour, so the box reads
          as a solid object resting on the canvas rather than a floating band. */}
      <box flexDirection="row" height={1} flexShrink={0}>
        <text fg={edge()} selectable={false}>▝</text>
        <text fg={fill()} selectable={false}>
          {'▀'.repeat(Math.max(0, props.metrics.panel - 1))}
        </text>
      </box>
      {/* Shortcuts sit outside the panel, keys lit and labels quiet, so the row
          scans as a keymap rather than as a sentence. */}
      <box flexDirection="row" height={1} flexShrink={0} width={props.metrics.frame} gap={2}>
        <For each={props.hints}>
          {hint => (
            <text fg={palette.faint} flexShrink={0}>
              <span style={{ fg: palette.muted }}>{hint.key}</span>{` ${hint.label}`}
            </text>
          )}
        </For>
      </box>
    </box>
  )
}

/** The full application surface. */
export function App(props: { host: Host & { setSubmit(handler: (value: string) => void): void } }) {
  const host = props.host
  const dimensions = useTerminalDimensions()
  const [state, setState] = createSignal(host.get())
  const [inputValue, setInputValue] = createSignal('')
  const [selectedIndex, setSelectedIndex] = createSignal(0)
  const [expandAll, setExpandAll] = createSignal(false)
  const transcriptRows = createRowMirror()
  let transcript: ScrollBoxRenderable | undefined
  transcriptRows.sync(host.get().items)
  const unsubscribe = host.subscribe(() => {
    const next = host.get()
    transcriptRows.sync(next.items)
    setState(next)
  })
  onCleanup(unsubscribe)

  const metrics = createMemo(() => layoutFor(dimensions().width, dimensions().height))
  const prompt = (): PendingPrompt | null => state().prompt
  const isPick = (): boolean => prompt()?.kind === 'session-pick'
  const choices = (): SessionChoice[] => {
    const current = prompt()
    return current?.kind === 'session-pick' ? current.sessions : []
  }

  createEffect(() => {
    if (prompt() !== null) setSelectedIndex(0)
  })

  const submit = (value: string): void => {
    setInputValue('')
    host.submit(value)
  }

  const submitPick = (): void => {
    if (selectedIndex() < choices().length) submit(String(selectedIndex() + 1))
    else submit('n')
  }

  useKeyboard((event) => {
    const name = event.name.toLowerCase()
    const plain = event.ctrl && !event.meta && !event.shift
    if (!isPick()) {
      if (plain && name === 'o') {
        event.preventDefault()
        setExpandAll(value => !value)
        return
      }
      // Scroll the transcript without stealing the composer's cursor keys.
      if (name === 'pageup' || name === 'pagedown') {
        event.preventDefault()
        transcript?.scrollBy(name === 'pageup' ? -0.5 : 0.5, 'viewport')
        return
      }
      return
    }
    const total = choices().length + 1
    if (name === 'up' || (plain && name === 'p')) {
      event.preventDefault()
      setSelectedIndex(index => (index - 1 + total) % total)
    } else if (name === 'down' || (plain && name === 'n')) {
      event.preventDefault()
      setSelectedIndex(index => (index + 1) % total)
    } else if (name === 'return') {
      event.preventDefault()
      submitPick()
    } else if (name === 'escape' || name === 'q') {
      event.preventDefault()
      submit('q')
    } else if (name === 'n') {
      event.preventDefault()
      submit('n')
    }
  })

  const placeholder = (): string => {
    const current = prompt()
    if (current === null) {
      if (state().draftImages.length > 0) {
        return metrics().frame < 76 ? 'describe image…' : 'describe the attached image · empty sends image-only'
      }
      return metrics().frame < 76 ? 'ask anything…' : 'ask anything · /help for commands'
    }
    if (current.kind === 'approval') return 'y allow once · n reject · c cancel'
    if (current.kind === 'session-pick') return 'pick a session above, or press n for a new one'
    return current.options.length > 0 ? 'choose an option…' : 'type your answer…'
  }

  /** Where you are, shortened from the left so the current folder always survives. */
  const place = createMemo(() => {
    const size = metrics()
    if (!size.place) return ''
    return shortPath(state().cwd ?? '', Math.max(0, Math.floor(size.frame * 0.42)))
  })

  /** The session id, on the identity strip only when the frame can spare it. */
  const session = createMemo(() => {
    const size = metrics()
    const id = state().session ?? ''
    return size.session && id !== '' ? shortSession(id) : ''
  })

  /** The composer's label, which names what the panel is asking of you. */
  const label = createMemo(() => {
    const current = prompt()
    if (current?.kind === 'approval') return 'APPROVE'
    if (current?.kind === 'question') return 'ANSWER'
    if (current?.kind === 'session-pick') return 'SESSION'
    return 'MESSAGE'
  })

  /**
   * What the terminal is doing, in one word, at the head of the runtime strip.
   * `chat` is the resting state — the strip always says something, so the row
   * never collapses to a lone separator.
   */
  const mode = createMemo<{ text: string; color: string }>(() => {
    const current = prompt()
    if (current?.kind === 'approval' || current?.kind === 'question') {
      return { text: 'needs you', color: palette.accent }
    }
    if (current?.kind === 'session-pick') return { text: 'choose', color: palette.accent }
    if (state().phase === 'working') return { text: 'working…', color: palette.accent }
    const notice = state().notice ?? ''
    if (notice !== '') return { text: notice, color: palette.faint }
    return { text: 'chat', color: palette.cool }
  })

  /**
   * The model, at whatever length the panel can carry. It is capped to a share
   * of the strip so that an unusually long model id cannot crowd out context
   * occupancy — the two facts that must survive a narrow terminal are the model
   * *and* how full its window is.
   */
  const model = createMemo(() => {
    const size = metrics()
    const value = state().model ?? ''
    if (value === '') return ''
    const full = size.frame >= 110 ? value : shortModel(value)
    return clip(full, Math.max(10, Math.floor(size.frame * 0.3)))
  })

  /** The right-hand note inside the panel's label row. */
  const note = createMemo(() => {
    if (isPick()) return 'enter to resume'
    const count = state().draftImages.length
    if (count > 0) return metrics().frame >= 64 ? `${count} image${count === 1 ? '' : 's'} · /detach` : `${count} image${count === 1 ? '' : 's'}`
    return metrics().frame >= 64 ? 'ctrl+o details' : ''
  })

  /** Shortcuts for the current phase, most useful first; the tail drops when it will not fit. */
  const hints = createMemo<Hint[]>(() => {
    const current = prompt()
    const all: Hint[] = current === null
      ? [
        { key: 'enter', label: 'send' },
        { key: 'ctrl+o', label: 'details' },
        ...state().imageInput === 'supported' ? [{ key: '/attach', label: 'image' }] : [],
        { key: 'pgup/pgdn', label: 'scroll' },
        { key: '/help', label: 'commands' },
        { key: 'ctrl+c', label: 'exit' },
      ]
      : current.kind === 'session-pick'
        ? [
          { key: '↑↓', label: 'move' },
          { key: 'enter', label: 'resume' },
          { key: 'n', label: 'new session' },
          { key: 'q', label: 'quit' },
        ]
        : current.kind === 'approval'
          ? [
            { key: 'y', label: 'allow once' },
            { key: 'n', label: 'reject' },
            { key: 'c', label: 'cancel' },
          ]
          : current.options.length > 0
            ? [
              { key: `1-${current.options.length}`, label: 'choose' },
              ...current.multiSelect ? [{ key: ',', label: 'several' }] : [],
              { key: 'enter', label: 'send' },
            ]
            : [{ key: 'enter', label: 'send answer' }]
    return fitHints(all, metrics().frame)
  })

  /** Whether a prompt is holding the composer open for an answer. */
  const blocked = (): boolean => prompt() !== null && !isPick()

  return (
    <box
      flexGrow={1}
      flexDirection="column"
      alignItems="center"
      backgroundColor={palette.bg}
      paddingLeft={metrics().margin}
      paddingRight={metrics().margin}
    >
      <box width={metrics().frame} height="100%" flexDirection="column">
        <IdentityStrip frame={metrics().frame} place={place()} session={session()} />
        <Show when={metrics().breathe}><box height={1} flexShrink={0} /></Show>

        <box flexGrow={1} minHeight={0} flexDirection="column">
          <Switch
            fallback={
              <scrollbox
                ref={(element: ScrollBoxRenderable) => { transcript = element }}
                width="100%"
                height="100%"
                stickyScroll={true}
                stickyStart="bottom"
                // Rows carry their own measure, so the viewport must not steal a
                // column for a scrollbar: the ledger's right edge has to stay put
                // whether or not the transcript happens to overflow.
                scrollbarOptions={{ visible: false }}
                contentOptions={{ minHeight: '100%', justifyContent: 'flex-end', paddingBottom: 1 }}
              >
                <For each={transcriptRows.rows()}>
                  {row => <StreamRow item={row.item()} expandAll={expandAll()} metrics={metrics()} />}
                </For>
              </scrollbox>
            }
          >
            <Match when={isPick()}>
              <SessionPalette sessions={choices()} selected={selectedIndex()} metrics={metrics()} />
            </Match>
            <Match when={transcriptRows.rows().length === 0}>
              <EmptyState metrics={metrics()} />
            </Match>
          </Switch>
        </box>

        <PromptPanel prompt={prompt()} measure={metrics().stream} />

        <Composer
          metrics={metrics()}
          label={label()}
          showInput={!isPick()}
          attention={blocked()}
          value={inputValue()}
          placeholder={placeholder()}
          mode={mode()}
          model={model()}
          telemetry={state().telemetry ?? EMPTY_TELEMETRY}
          imageInput={state().imageInput}
          note={note()}
          hints={hints()}
          onInput={setInputValue}
          onSubmit={submit}
        />
      </box>
    </box>
  )
}

/** Mount the App through OpenTUI's renderer. */
export async function renderApp(host: Host & {
  setSubmit(handler: (value: string) => void): void
  setClose(handler: () => void): void
}): Promise<void> {
  let resolveDestroyed: () => void = () => {}
  const destroyed = new Promise<void>((resolve) => { resolveDestroyed = resolve })
  const renderer = await createCliRenderer({ onDestroy: resolveDestroyed })
  host.setClose(() => { renderer.destroy() })
  try {
    await render(() => <App host={host} />, renderer)
    await destroyed
  } catch (error: unknown) {
    renderer.destroy()
    throw error
  } finally {
    host.setClose(() => {})
  }
}

/** Mount the App through OpenTUI's test renderer without a TTY. */
export function testRenderApp(
  host: Host & { setSubmit(handler: (value: string) => void): void },
  options: { width?: number; height?: number } = {},
) {
  return testRender(() => <App host={host} />, options)
}
