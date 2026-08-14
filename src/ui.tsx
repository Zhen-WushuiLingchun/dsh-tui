/**
 * dsh-tui UI layer: OpenTUI (SolidJS) components in the style of opencode's
 * terminal interface. The message stream renders assistant text as markdown,
 * tool calls as colored rows, and a single `<input>` line collects the next
 * message or prompt answer.
 *
 * @module dsh-tui/ui
 */

import { createSignal, For, Show } from "solid-js"
import { render } from "@opentui/solid"

/** opencode's dark palette (from its error-component fallback). */
export const palette = {
  bg: "#0a0a0a",
  element: "#1e1e1e",
  border: "#3c3c3c",
  text: "#eeeeee",
  muted: "#808080",
  primary: "#fab283",
  error: "#e06c75",
  success: "#7fd88f",
  warning: "#e5c07b",
} as const

/** One entry in the rendered message stream. */
export type StreamItem =
  | { kind: "assistant"; text: string }
  | { kind: "tool"; name: string; args: string; status: "running" | "done" | "error" }
  | { kind: "system"; text: string }

/** A pending interaction the input line must resolve. */
export type PendingPrompt =
  | { kind: "approval"; toolName: string; reason?: string }
  | { kind: "question"; question: string; options: string[]; multiSelect: boolean; index: number; total: number }
  | { kind: "session-pick"; sessions: string[] }

/** One immutable snapshot of the UI state. */
export interface UiState {
  items: StreamItem[]
  prompt: PendingPrompt | null
  statusLine: string
}

/** Mutable host the runner owns and the App subscribes to. */
export interface Host {
  set(state: UiState): void
  get(): UiState
  subscribe(listener: () => void): () => void
  submit(value: string): void
}

/** Create a minimal mutable host over an initial snapshot. */
export function createHost(initial: UiState): Host {
  let state = initial
  const listeners = new Set<() => void>()
  let submitHandler: (value: string) => void = () => {}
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
  }
  return Object.assign(host, {
    setSubmit(handler: (value: string) => void): void { submitHandler = handler },
  })
}

/** One message-stream item rendered in opencode style. */
function StreamRow(props: { item: StreamItem }) {
  const item = () => props.item
  return (
    <Show when={item().kind === "assistant"} fallback={
      <Show when={item().kind === "tool"} fallback={
        <text fg={palette.muted}>{(item() as Extract<StreamItem, { kind: "system" }>).text}</text>
      }>
        {(t) => {
          const tool = t() as Extract<StreamItem, { kind: "tool" }>
          const color = tool.status === "error" ? palette.error : tool.status === "running" ? palette.warning : palette.success
          const marker = tool.status === "running" ? "…" : tool.status === "error" ? "✖" : "⏺"
          return <text fg={color}>  {marker} {tool.name}{tool.args === "" ? "" : ` ${tool.args}`}</text>
        }}
      </Show>
    }>
      {(a) => <markdown content={(a() as Extract<StreamItem, { kind: "assistant" }>).text} />}
    </Show>
  )
}

/** The prompt hint shown above the input line. */
function PromptHint(props: { prompt: PendingPrompt | null }) {
  const prompt = () => props.prompt
  return (
    <Show when={prompt() !== null}>
      <Show when={(prompt()!).kind === "approval"} fallback={
        <Show when={(prompt()!).kind === "question"} fallback={
          <box flexDirection="column">
            <text fg={palette.primary}>{(prompt()! as Extract<PendingPrompt, { kind: "session-pick" }>).sessions.length} previous session(s) in this folder:</text>
            <For each={(prompt()! as Extract<PendingPrompt, { kind: "session-pick" }>).sessions}>
              {(line, i) => <text fg={palette.muted}>  {i() + 1}. {line}</text>}
            </For>
            <text fg={palette.muted}>resume [1-…] / Enter for new / q to quit</text>
          </box>
        }>
          {(q) => {
            const question = q() as Extract<PendingPrompt, { kind: "question" }>
            return (
              <box flexDirection="column">
                <text fg={palette.primary}>? {question.question}  ({question.index}/{question.total})</text>
                <For each={question.options}>
                  {(option, i) => <text fg={palette.muted}>  {i() + 1}. {option}</text>}
                </For>
                <text fg={palette.muted}>
                  {question.options.length > 0 ? `select 1-${question.options.length}${question.multiSelect ? " (comma for multi)" : ""}` : "type your answer"}
                </text>
              </box>
            )
          }}
        </Show>
      }>
        {(a) => {
          const approval = a() as Extract<PendingPrompt, { kind: "approval" }>
          return <text fg={palette.warning}>⏸ approval: {approval.toolName}{approval.reason === undefined ? "" : ` — ${approval.reason}`}  [y/N]</text>
        }}
      </Show>
    </Show>
  )
}

/** The full application surface. */
export function App(props: { host: Host & { setSubmit(handler: (value: string) => void): void } }) {
  const host = props.host
  const [state, setState] = createSignal(host.get())
  const [inputValue, setInputValue] = createSignal("")
  host.subscribe(() => setState(host.get()))

  const submit = (value: string) => {
    setInputValue("")
    host.submit(value)
  }

  const placeholder = () => {
    const p = state().prompt
    if (p === null) return "Type a message, or /help"
    if (p.kind === "approval") return "y / n"
    if (p.kind === "session-pick") return "1-…, Enter for new, q to quit"
    return p.options.length > 0 ? "1-…" : "your answer"
  }

  return (
    <box flexDirection="column" paddingLeft={1} paddingRight={1}>
      <box flexGrow={1} minHeight={0} flexDirection="column" justifyContent="flex-end">
        <For each={state().items}>
          {(item) => <StreamRow item={item} />}
        </For>
        <PromptHint prompt={state().prompt} />
      </box>
      <box flexDirection="row" paddingTop={1}>
        <text fg={palette.success}>❯ </text>
        <box flexGrow={1}>
          <input
            value={inputValue()}
            placeholder={placeholder()}
            fg={palette.text}
            onInput={setInputValue}
            onSubmit={submit}
          />
        </box>
      </box>
      <box paddingTop={1} paddingBottom={1} flexDirection="row" justifyContent="space-between">
        <text fg={palette.muted}>{state().statusLine}</text>
        <text fg={palette.muted}>Ctrl+C to quit</text>
      </box>
    </box>
  )
}

/** Mount the App through OpenTUI's renderer. Hosts in a .ts entry (no JSX) call this. */
export function renderApp(host: Host & { setSubmit(handler: (value: string) => void): void }): Promise<void> {
  return render(() => <App host={host} />)
}
