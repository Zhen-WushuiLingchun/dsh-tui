/**
 * dsh-tui UI layer: Ink (React-for-CLI) components rendering the message
 * stream, the input line, tool-call panels, and the approval / ask-user
 * prompts, in the style of opencode's terminal UI.
 *
 * The App subscribes to a mutable {@link Host} via `useSyncExternalStore`, so
 * the command-driven runner can push stream items and pending prompts without
 * threading React state through the agent loop.
 *
 * @module dsh-tui/ui
 */

import React, { useSyncExternalStore } from 'react'
import { Box, Text, useInput } from 'ink'

/** One entry in the rendered message stream. */
export type StreamItem =
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; name: string; args: string; status?: 'running' | 'done' | 'error' }
  | { kind: 'system'; text: string }

/** A pending interaction the input line must resolve. */
export type PendingPrompt =
  | { kind: 'approval'; toolName: string; reason?: string }
  | { kind: 'question'; question: string; options: string[]; multiSelect: boolean; index: number; total: number }
  | { kind: 'session-pick'; sessions: string[] }

/** One immutable snapshot of the UI state, published by the runner. */
export interface UiState {
  items: StreamItem[]
  prompt: PendingPrompt | null
  inputValue: string
  statusLine: string
}

/** Mutable host the runner owns and the App subscribes to. */
export interface Host {
  /** Replace the snapshot and notify subscribers. */
  set(state: UiState): void
  /** Read the current snapshot. */
  get(): UiState
  /** Subscribe to snapshot changes; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
  /** Called by the input line when the user submits the current text. */
  submit(): void
  /** Overwrite the submit handler (the runner re-wires it per prompt). */
  setSubmit(handler: () => void): void
  /** Called by the input line on every keystroke edit. */
  onInput(value: string): void
}

/**
 * Create a minimal mutable host over an initial snapshot. `submit` is wired by
 * the runner after construction; the App only reads and edits.
 */
export function createHost(initial: UiState): Host {
  let state = initial
  const listeners = new Set<() => void>()
  let submitHandler: (() => void) = () => {}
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
    submit() {
      submitHandler()
    },
    setSubmit(handler) {
      submitHandler = handler
    },
    onInput(value) {
      host.set({ ...state, inputValue: value })
    },
  }
  return host
}

/** One message-stream item. */
function StreamRow({ item }: { item: StreamItem }): React.ReactElement {
  switch (item.kind) {
    case 'assistant':
      return React.createElement(Text, null, item.text)
    case 'tool': {
      const color = item.status === 'error' ? 'red' : item.status === 'running' ? 'yellow' : 'green'
      const marker = item.status === 'running' ? '…' : item.status === 'error' ? '✖' : '⏺'
      const args = item.args === '' ? '' : ` ${item.args}`
      return React.createElement(Text, { color }, `  ${marker} ${item.name}${args}`)
    }
    case 'system':
      return React.createElement(Text, { dimColor: true }, item.text)
    default:
      return React.createElement(Text, null)
  }
}

/** Render the pending prompt description above the input line. */
function PromptHint({ prompt }: { prompt: PendingPrompt | null }): React.ReactElement | null {
  if (prompt === null) return null
  switch (prompt.kind) {
    case 'approval':
      return React.createElement(Text, { color: 'yellow' },
        `⏸ approval: ${prompt.toolName}${prompt.reason === undefined ? '' : ` — ${prompt.reason}`}  [y/N]`)
    case 'question': {
      const label = prompt.options.length > 0
        ? `select 1-${prompt.options.length}${prompt.multiSelect ? ' (comma for multi)' : ''}`
        : 'type your answer'
      return React.createElement(
        Box,
        { flexDirection: 'column' },
        React.createElement(Text, { color: 'cyan' }, `? ${prompt.question}  (${prompt.index}/${prompt.total})`),
        ...prompt.options.map((option, index) =>
          React.createElement(Text, { dimColor: true }, `  ${index + 1}. ${option}`)),
        React.createElement(Text, { dimColor: true }, `  ${label}`),
      )
    }
    case 'session-pick':
      return React.createElement(
        Box,
        { flexDirection: 'column' },
        React.createElement(Text, { color: 'cyan' }, `${prompt.sessions.length} previous session(s) in this folder:`),
        ...prompt.sessions.map((line, index) =>
          React.createElement(Text, { dimColor: true }, `  ${index + 1}. ${line}`)),
        React.createElement(Text, null, 'resume [1-…] / Enter for new / q to quit'),
      )
    default:
      return null
  }
}

/** The full application surface. */
export function App({ host }: { host: Host }): React.ReactElement {
  const state = useSyncExternalStore(
    host.subscribe,
    host.get,
    host.get,
  )
  useInput((input, key) => {
    if (key.return) {
      host.submit()
      return
    }
    if (key.backspace || key.delete) {
      host.onInput(state.inputValue.slice(0, -1))
      return
    }
    if (key.escape) return
    if (input !== '' && !key.ctrl && !key.meta) {
      host.onInput(state.inputValue + input)
    }
  })
  return React.createElement(
    Box,
    { flexDirection: 'column', height: '100%' },
    React.createElement(
      Box,
      { flexDirection: 'column', flexGrow: 1, overflow: 'hidden' },
      ...state.items.map((item, index) =>
        React.createElement(StreamRow, { key: index, item })),
      React.createElement(PromptHint, { prompt: state.prompt }),
    ),
    React.createElement(
      Box,
      { flexDirection: 'column' },
      React.createElement(
        Box,
        null,
        React.createElement(Text, { color: 'green' }, '> '),
        React.createElement(Text, null, state.inputValue),
      ),
      React.createElement(Text, { color: 'gray' }, state.statusLine),
    ),
  )
}
