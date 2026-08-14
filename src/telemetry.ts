/**
 * Runtime telemetry for the status strip: which model is selected, how full the
 * context is, and how much of the harness is actually mounted.
 *
 * Every number here comes from a real DeepSeek Harness service. Nothing is
 * estimated locally and nothing is invented — when a service is absent or has
 * not produced a sample yet, the reader returns an explicit unknown and the UI
 * says so rather than printing a plausible zero.
 *
 * The readers are deliberately structural: `dsh-tui` mounts over whatever the
 * profile happens to load, so a missing `sessionProjections` or `loader` must
 * degrade the strip, never the boot.
 *
 * @module dsh-tui/telemetry
 */

/**
 * Context occupancy as the harness reports it.
 *
 * `projectedTokens` is the honest user-facing number — the pressure of the last
 * sampled request carried forward over everything added to the surface since —
 * so it is preferred over the bare `pressureTokens` sample. Both are absent
 * until the session has completed one request, which is a real state, not zero.
 */
export interface ContextUsage {
  /** Tokens currently occupying the window; absent before the first sample. */
  used?: number
  /** The model's context window, when the provider reported one. */
  window?: number
  /** Which harness field `used` came from, so the UI can label it honestly. */
  source: 'projected' | 'pressure' | 'none'
}

/** What the profile actually mounted. */
export interface Inventory {
  /** Enabled, non-group loader entries. */
  plugins: number
  /** Enabled loader entries that are MCP client instances — one per server. */
  mcp: number
  /** False when the loader was unavailable, so the UI can stay silent. */
  known: boolean
}

/** Everything the status strip renders. */
export interface Telemetry {
  context: ContextUsage
  inventory: Inventory
}

/** The module specifier every configured MCP server instance is loaded from. */
export const MCP_CLIENT_MODULE = '@deepseek-ai/dsh-mcp-client'

/** Telemetry before anything has been read; the strip renders this as pending. */
export const EMPTY_TELEMETRY: Telemetry = {
  context: { source: 'none' },
  inventory: { plugins: 0, mcp: 0, known: false },
}

/** The shape this module needs from one loader entry, and nothing more. */
interface LoaderEntryLike {
  disabled?: unknown
  options?: { name?: unknown; group?: unknown }
}

/** The shape this module needs from the loader service. */
interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>
}

function isLoader(value: unknown): value is LoaderLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { entries?: unknown }).entries === 'function'
}

/**
 * Count what the profile mounted.
 *
 * Group entries are containers, not plugins, and an entry is enabled exactly
 * when `entry.disabled` is false — the getter already folds in any disabled
 * ancestor. Each enabled entry loaded from {@link MCP_CLIENT_MODULE} is one
 * configured MCP server.
 *
 * @param loader - `ctx.loader`, or undefined when the profile has no loader.
 * @returns the counts, marked unknown when there was nothing to read.
 */
export function readInventory(loader: unknown): Inventory {
  if (!isLoader(loader)) return { plugins: 0, mcp: 0, known: false }
  let plugins = 0
  let mcp = 0
  try {
    for (const entry of loader.entries()) {
      if (entry.options?.group === true) continue
      if (entry.disabled === true) continue
      plugins += 1
      if (entry.options?.name === MCP_CLIENT_MODULE) mcp += 1
    }
  } catch {
    // A loader mid-reload can throw while iterating; a stale count is worse
    // than an honest unknown.
    return { plugins: 0, mcp: 0, known: false }
  }
  return { plugins, mcp, known: true }
}

/** The `contextPressure` projection's wire shape. */
interface PressureValue {
  pressureTokens?: unknown
  projectedTokens?: unknown
  contextWindow?: unknown
}

/** The shape this module needs from the session-projection registry. */
interface ProjectionsLike {
  snapshot(session: unknown): { values?: Record<string, unknown> }
}

function isProjections(value: unknown): value is ProjectionsLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { snapshot?: unknown }).snapshot === 'function'
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Read context occupancy from the token meter's `contextPressure` projection.
 *
 * `projectedTokens` wins because it accounts for everything appended since the
 * last provider sample; `pressureTokens` is the fallback when the projection
 * has a sample but could not project it. Neither existing means the session has
 * not made a request yet.
 *
 * @param projections - `ctx.sessionProjections`, or undefined when unregistered.
 * @param session - the live session to snapshot.
 * @returns the occupancy, with `source: 'none'` when nothing is known yet.
 */
export function readContextUsage(projections: unknown, session: unknown): ContextUsage {
  if (!isProjections(projections) || session === undefined) return { source: 'none' }
  let value: PressureValue | undefined
  try {
    value = projections.snapshot(session).values?.contextPressure as PressureValue | undefined
  } catch {
    return { source: 'none' }
  }
  if (value === undefined) return { source: 'none' }
  const window = positive(value.contextWindow)
  const projected = positive(value.projectedTokens)
  const pressure = positive(value.pressureTokens)
  const used = projected ?? pressure
  if (used === undefined) return { ...window === undefined ? {} : { window }, source: 'none' }
  return {
    used,
    ...window === undefined ? {} : { window },
    source: projected === undefined ? 'pressure' : 'projected',
  }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** `18342` → `18.3k`; small counts stay exact because they are still readable. */
export function formatTokens(tokens: number): string {
  if (tokens < 1_000) return String(tokens)
  if (tokens < 1_000_000) {
    const thousands = tokens / 1_000
    return `${thousands < 10 ? thousands.toFixed(1) : Math.round(thousands)}k`
  }
  return `${(tokens / 1_000_000).toFixed(1)}m`
}

/**
 * The context chip's text.
 *
 * With both numbers it reads `34% · 41.2k/120k`; with only a sample it reports
 * the tokens alone; with no sample at all it says so, because "0%" would be a
 * lie about a session that simply has not run a request yet.
 *
 * @param usage - the occupancy read from the harness.
 * @param width - how much room the chip has, in columns.
 */
export function formatContext(usage: ContextUsage, width: number): string {
  if (usage.used === undefined) return width >= 12 ? 'ctx pending' : 'ctx —'
  const tokens = formatTokens(usage.used)
  if (usage.window === undefined || usage.window <= 0) {
    return width >= 12 ? `${tokens} ctx` : tokens
  }
  const percent = Math.min(999, Math.round((usage.used / usage.window) * 100))
  if (width >= 20) return `${percent}% ctx · ${tokens}/${formatTokens(usage.window)}`
  if (width >= 13) return `${percent}% ctx · ${tokens}`
  return `${percent}% ctx`
}

/** Context occupancy bands, so the chip can warn before the window is gone. */
export type ContextBand = 'unknown' | 'calm' | 'high' | 'critical'

/** Which band an occupancy falls in; unknown until both numbers exist. */
export function contextBand(usage: ContextUsage): ContextBand {
  if (usage.used === undefined || usage.window === undefined || usage.window <= 0) return 'unknown'
  const ratio = usage.used / usage.window
  if (ratio >= 0.9) return 'critical'
  if (ratio >= 0.7) return 'high'
  return 'calm'
}

/** One chip on the status strip: a marker, a value, and how eagerly it is dropped. */
export interface Chip {
  /** Leading glyph, coloured by the chip's own meaning. */
  mark: string
  /** The chip's text. */
  text: string
  /** Lower survives longer when the strip runs out of room. */
  priority: number
}

/**
 * Build the inventory chips. Counts are omitted entirely when the loader could
 * not be read. Once the loader is known, both counts remain explicit — `0 mcp`
 * is useful operational information and must not look like missing telemetry.
 *
 * @param inventory - the counts read from the loader.
 * @param compact - whether to drop the words and keep the numbers.
 */
export function inventoryChips(inventory: Inventory, compact: boolean): Chip[] {
  if (!inventory.known) return []
  const chips: Chip[] = [
    { mark: '⊙', text: compact ? String(inventory.mcp) : `${inventory.mcp} mcp`, priority: 2 },
  ]
  chips.push({
    mark: '⚙',
    text: compact ? String(inventory.plugins) : `${inventory.plugins} plugins`,
    priority: 3,
  })
  return chips
}
