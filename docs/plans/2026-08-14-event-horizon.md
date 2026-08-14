# Event Horizon TUI Implementation Plan

> **Superseded.** This plan built the first pass. The surface was redesigned afterwards — see
> [the terminal workspace](../design/2026-08-14-terminal-workspace.md) for the current design.
> Tasks 1 and 4 still describe the live event projection and the acceptance run; task 2's hero
> layout and task 3's copy no longer match the implementation.

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build an Event Horizon-themed DeepSeek Harness TUI with a persistent composer, a responsive black-hole welcome state, always-visible model replies, and truthful collapsible reasoning/tool activity.

**Architecture:** Keep the existing single OpenTUI/Solid render and immutable host snapshots. Enrich `StreamItem` so `foldEvent()` can correlate live assistant blocks and tool calls, then render the resulting transcript with role-specific components and locally/global-toggleable activity cards. Preserve the runner, startup picker, approval, question, and session lifecycle.

**Tech Stack:** TypeScript, SolidJS 1.9, OpenTUI 0.5, Node 26 experimental FFI, Node assert smoke tests.

---

### Task 1: Pin the event projection

**Files:**
- Modify: `test/event-fold.test.mjs`
- Modify: `src/index.ts`

**Step 1: Write failing tests**

Add fixtures for `assistant/chunk`, final `assistant/message` reasoning/text blocks, `tool/call`, and paired `tool/result`. Assert that streaming items are finalized rather than duplicated, reasoning stays a separate item, and a shell result updates its matching card.

**Step 2: Run the focused test to verify it fails**

Run: `npm run prepare && node test/event-fold.test.mjs`

Expected: FAIL because the current `StreamItem` projection has no reasoning items, stream keys, correlated tool output, or user role.

**Step 3: Implement the projection**

Extend `StreamItem` with `user`, `thinking`, and correlated `tool` variants. Handle text/reasoning deltas and final blocks by `turn:step:index`. Parse the result block's `toolCallId`, flatten text output, and summarize likely shell command fields without inventing absent data.

**Step 4: Run the focused test**

Run: `npm run prepare && node test/event-fold.test.mjs`

Expected: PASS.

### Task 2: Build the Event Horizon surface

**Files:**
- Modify: `src/ui.tsx`
- Modify: `test/tui-smoke.test.mjs`

**Step 1: Write failing frame assertions**

Assert the empty frame contains the DeepSeek identity, black-hole hero, and composer. Assert a populated frame differentiates user and model content, keeps thought/tool headers visible, hides their bodies initially, and reveals them after `Ctrl+O`.

**Step 2: Run the smoke test to verify it fails**

Run: `npm run prepare && node --experimental-ffi test/tui-smoke.test.mjs`

Expected: FAIL on the new identity, hero, role labels, and detail toggle assertions.

**Step 3: Implement the visual components**

Add a responsive identity bar, compact/full black-hole art, scrollable transcript, user/model message treatments, collapsible activity cards, rounded persistent composer, prompt panels, and a concise telemetry footer. Keep the session picker keyboard behavior unchanged and add `Ctrl+O` as the global details toggle outside picker mode.

**Step 4: Run the smoke test**

Run: `npm run prepare && node --experimental-ffi test/tui-smoke.test.mjs`

Expected: PASS at 80x24 and after a wide resize.

### Task 3: Document and verify the bundle

**Files:**
- Modify: `README.md`
- Modify: `package.json`

**Step 1: Update product documentation and test entry**

Document the Event Horizon layout, `Ctrl+O`, mouse expansion, truthful reasoning availability, and persistent composer. Add the event-fold test to `npm test`.

**Step 2: Run package verification**

Run: `npm test`

Expected: startup picker, event fold, and OpenTUI smoke assertions all pass.

### Task 4: Verify inside DeepSeek Harness

**Files:**
- No source changes in `D:\deepseek-harness`

**Step 1: Refresh the file dependency**

Run the profile's existing package-manager install only if its copied `node_modules/dsh-tui` does not reflect the rebuilt local package.

**Step 2: Launch the real profile**

Run the local `dsh --profile tui` path with `DSH_HOME=D:\deepseek-harness\.dsh-home` and Node 26 FFI enabled.

Expected: the Event Horizon hero and composer render, an existing session can still be picked, `Ctrl+O` expands genuine reasoning/tool details, and exit restores the terminal cleanly.
