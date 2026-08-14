# dsh-tui — the terminal workspace

Design of record for `src/ui.tsx`, `src/hole.ts`, and `src/telemetry.ts`.
Supersedes the Event Horizon hero-art direction in `docs/plans/2026-08-14-event-horizon-design.md`.

## Two rejected passes, and what each one taught

**Pass 1 — the Event Horizon poster.** A fourteen-row flat-orange ring owned the
middle of the screen, a full-width identity bar and footer floated free of a
centred 108-column body, and the composer was a rounded titled box. Amber
carried the bar, the art, the border, the title, the caret, and the `CHAT`
label, so nothing could stand out by being amber. *Lesson: hero art and
decoration do not survive contact with daily use.*

**Pass 2 — the restrained ledger.** Chrome was reduced to a single one-row rail
and a single hairline rule above a bare `› ask anything`. The black hole became
a 13×5 field sampled onto `░▒▓` shade glyphs. Rendered on a real terminal it
failed in three specific ways, and the corrections below are aimed at each:

1. **The mark read as a cup.** Shade glyphs at ember foregrounds on a black
   canvas dither into brown speckle; at 13×5 the ring's top and right arcs were
   below the visibility floor and only the bottom crescent survived — a `U`.
2. **The composer disappeared.** One `─` rule and one faint line is not an
   object. On a black terminal there was nothing to aim at.
3. **The operational facts were gone.** Model was demoted to a corner, and
   context occupancy, plugin count and MCP count were never there at all.
   Combined with a screen that was ~80% empty, the result read as unfinished
   rather than restrained.

## What the references actually do

Read from source (`D:\dsh-dev\opencode-src`) and from real screenshots, not from
reputation.

**OpenCode** (`packages/tui/src/component/prompt/index.tsx`, `routes/home.tsx`,
`routes/session/footer.tsx`, `component/logo.tsx`):

- The composer is **a filled surface panel behind a coloured left bar** —
  `border={['left']}` with a custom `┃`, wrapping a box whose
  `backgroundColor` is `theme.backgroundElement`, padded `2/2/1`, with a `▀`
  half-block base beneath it. That is what makes it findable on black without
  drawing a rectangle.
- Model identity lives **inside** the composer, on the row under the input:
  agent (accent) · model (bright) · provider (muted) · variant (warning).
- Shortcuts are **lit key + quiet label** pairs (`esc` bright, `interrupt`
  muted), never one uniformly faint sentence.
- The footer is a strip of **chips**: a coloured status glyph, a count, a label
  (`• 3 LSP`, `⊙ 2 MCP`), `gap={2}`, with the cwd on the left.
- The prompt is width-scaled, not fixed: `max(75, floor(width * 0.7))`.
- The logo is a **hand-authored character grid with a marker language** mapping
  each marker to a (glyph, fg, **bg**) triple. Backgrounds carry luminance.

**Gemini CLI** (`packages/cli/src/ui/components/Footer.tsx`): a priority-ordered
field list that drops low-priority columns under width pressure and marks the
truncation with `…`; context renders as `NN% used`; the workspace path shrinks
to a floor before any other field is dropped.

**Claude Code**: the input box itself changes colour (yellow) when a permission
prompt is pending — the box is the state indicator. The status line carries cwd,
branch, model, and context-window usage.

**Crush**: layout mode is switched off terminal dimensions rather than being one
responsive rule; the palette is a small set of named design tokens.

**lazygit**: the focused panel is the one with the accent border — panel
identity is carried by the border, not by a title colour.

## The direction

Two widths, one solid object, chrome that spans the terminal.

**Chrome takes the frame; prose takes a measure.** The identity strip, the
composer panel, its base, and the hint rail all span the full working frame
(`width − margin·2`). Prose stops at 120 columns. A 220-column terminal
therefore gets a 216-column composer and a 120-column reading column, both
flush left — the previous pass's 104-column centred island wasted half of such
a screen, which was the specific complaint.

**The composer is the one solid object.** Three rows on a `#2a251d` fill behind
a solid `▌` accent bar, resting on a `▀` half-block base in the fill colour:

```
▌  MESSAGE                                              ctrl+o details
▌  › ask anything · /help for commands
▌  chat · deepseek-v4-pro · 55% ctx · 552k/1.0m · ⊙ 2 mcp · ⚙ 47 plugins
▝▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
enter send  ctrl+o details  pgup/pgdn scroll  /help commands  ctrl+c exit
```

It never leaves, at any size or in any phase. When something is waiting on you
the label changes (`APPROVE`, `ANSWER`, `SESSION`) and the fill warms to
`#2c2113` — the Claude Code lesson that the box is the state indicator.

**Row three is the runtime strip**, and it is where every operational fact
lives, in priority order so the tail is what a narrow terminal drops:

| field | source | notes |
| --- | --- | --- |
| mode | UI phase | `chat`, `working…`, `needs you`, `choose` |
| model | `agentDefaultModel.currentSelection()` | `provider/model` at ≥110 columns, short name below |
| context | `contextPressure` projection | `55% ctx · 552k/1.0m`, banded green/amber/red; the bundled DeepSeek V4 route reports its native 1M window |
| MCP | loader entries | omitted entirely when zero |
| plugins | loader entries | omitted entirely when the loader is unreadable |

Model and context are first, so they survive 80 columns. The identity strip
above the transcript carries the two facts that are about *place* rather than
runtime: `dsh` + the working directory on the left, the session id on the right.

**Hints are lit keys and quiet labels**, `gap={2}`, dropped from the tail —
OpenCode's pattern, Gemini's priority rule.

## Honest telemetry

`src/telemetry.ts` is the only place harness numbers become text, and it is pure
enough to unit-test without a harness.

- **Context** comes from the token meter's `contextPressure` session projection,
  read through `ctx.sessionProjections.snapshot(session).values.contextPressure`.
  `projectedTokens` is preferred over `pressureTokens` because it carries the
  last sampled request's pressure forward over everything appended since;
  `contextWindow` supplies the denominator. **Before the session has completed a
  request none of those fields exist, and the strip says `ctx pending` rather
  than `0%`** — a fabricated zero is a lie about a session that has simply not
  run yet. `contextBand` colours the chip green/amber/red at 70% and 90%.
- **Plugins and MCP** come from `ctx.loader.entries()`: skip `entry.options.group`
  (containers, not plugins), skip `entry.disabled` (the getter already folds in
  a disabled ancestor), count the rest. Every enabled entry whose
  `entry.options.name` is `@deepseek-ai/dsh-mcp-client` is one configured MCP
  server — that is how the harness models them, one loader entry per server.
- **Both services are optional reads** (`ctx.get(...)`, never `inject`): this
  bundle mounts over whatever a profile loads, and a profile without a token
  meter or without a loader must still get a terminal. An unreadable service
  yields `known: false` and the chips are omitted rather than shown as zero.
- The strip refreshes on session activation, on session switch, and on
  `session/event` — context pressure only moves when the session log does — and
  the runner short-circuits the repaint when none of the numbers changed.

## The black hole

**Role.** A cinematic opening image on the empty state only. `EmptyState` is
the only thing that renders it, so the large splash disappears as soon as a
conversation starts and never competes with working content.

**Construction.** The asset is sampled directly from the supplied tilted
2048×963 reference into four responsive frames: 132×62, 108×50, 80×38 and
48×22 source samples. Each frame uses an adaptive 31-colour palette plus a
dedicated canvas index. Near-black neutral pixels become actual terminal
spaces, so the gas dissolves into the canvas instead of arriving in a visible
rectangle.

Each terminal row packs **two source scanlines into one `▀`**: foreground paints
the upper half and background the lower half. The resulting 132×31, 108×25,
80×19 and 48×11 terminal frames retain the reference's cold blue approaching
lens, white-hot diagonal disc, red receding gas and large central event horizon.
The indexed frames are embedded in `src/hole.ts`; the temporary source image is
not required at runtime.

**Verification is on the qualities, not exact pixels** (`test/layout.test.mjs`):
all four dimensions are fixed, painted cells remain half-blocks, each frame
retains at least sixteen colours, cool/warm/white-hot regions all survive,
the central region stays broadly dark, and the gas crosses both sides of the
composition.

**Degradation.** The 220×60, 160×45, 100×34 and 80×24 targets receive hero,
wide, medium and small complete frames respectively. Below the compact frame's
minimum size there is no art, because a clipped orbit is worse than words.

## Responsive behaviour

`layoutFor(width, height)` is the single place a terminal size becomes layout.

| | 220×60 | 160×45 | 100×34 | 80×24 |
| --- | --- | --- | --- | --- |
| margin per side | 2 | 2 | 2 | 1 |
| frame (chrome) | 216 | 156 | 96 | 78 |
| prose measure | 120 | 120 | 96 | 78 |
| composer panel | 216 | 156 | 96 | 78 |
| black hole | hero 132×31 | wide 108×25 | medium 80×19 | small 48×11 |
| starters | 3 | 3 | 3 | 2 |
| model shown | `provider/model` | `provider/model` | short name | short name |
| session on strip | yes | yes | yes | no |
| session palette | 64 | 64 | 64 | 64 |

Given up in order of least value: the session id from the identity strip (below
92 frame columns), the blank row under it (below 22 rows), starter prompts
(3 → 2 → 1 → 0 at 30, 23 and 17 rows), each splash tier for the next smaller one, the mark
entirely, the working directory (below 56 columns), then hint-rail entries from
the tail. The composer, its label, its input, its runtime strip, the transcript
and the activity summaries are never given up.

## The conversation

Unchanged from the previous pass and still the main surface: a two-column
gutter spine (`┃` your turn on a tinted band, nothing for the answer, `▸`/`▾`
for activity, `│` for system), outcomes right-aligned to the prose measure so a
run of activity reads as a ledger, fenced code under a quiet left rule,
reasoning and tool calls collapsed by default with a visible disclosure marker
and a first-sentence preview, `Ctrl+O` for all and a click for one.

## Verification

- `test/layout.test.mjs` — pure contracts: the responsive table, the frame/prose
  split swept across widths 10–400, hint fitting, path and session shortening,
  every telemetry formatter and reader (including the projected-over-pressure
  preference, the pending state, and the loader's group/disabled/MCP rules), and
  the identity mark's visual qualities.
- `test/tui-smoke.test.mjs` — real character frames at 220×60, 160×45, 100×34
  and 80×24: the composer is a labelled three-row panel with a solid edge and a
  half-block base in every scene and at every size; the runtime strip carries
  model, context, MCP and plugins, and says `ctx pending` instead of `0%` with
  no sample; the black hole renders only on an empty session; chrome spans a
  wide terminal while prose stays measured; approvals relabel and recolour the
  panel; disclosure, streaming repaints, the picker, resize and scrolling.
- `test/event-fold.test.mjs`, `test/startup-picker.test.mjs` — unchanged.
- `npm run preview [scene]` prints real frames for every scene at all four
  sizes; `captureSpans()` plus an out-of-repo rasterizer was used to review the
  actual colours, which is how the "brown cup" was caught in the first place.

## Limits

The mark and the composer edge use half-block and box-drawing characters; both
are ubiquitous but a font without them will show replacement glyphs. Frame tests
assert characters, not colour, so the palette is guarded by review and by span
inspection. Mouse toggles need a mouse-capable terminal; `Ctrl+O` always works.
The transcript scrollbar is suppressed to keep the ledger's right edge fixed —
`PageUp`/`PageDown` and the wheel still scroll, and the hint rail names them.
Context occupancy is only as good as the provider's usage reporting: a provider
that reports no usage leaves the chip pending indefinitely, which is truthful
but not useful.
