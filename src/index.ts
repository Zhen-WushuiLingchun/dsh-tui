/**
 * dsh-tui — interactive terminal REPL driver, rendered with OpenTUI (SolidJS)
 * in the style of opencode. The bundle patch rides over dsh-base without Host,
 * HTTP, or browser plugins; this runner creates or resumes one Agent through
 * the core registry, streams assistant/tool output to a live terminal UI,
 * answers approval and ask-user questions, and drives the REPL until `/exit`.
 *
 * @module dsh-tui
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentSetup, ModelSelection, ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-approval'
import type { AskUserQuestionAnswer, AskUserQuestionOption, AskUserQuestionRequest } from '@deepseek-ai/dsh-user-questions'
// Empty type imports carry the loader Context merge for the settlement await
// and the cmdline Context merge for the appExit host value.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import { createHost, renderApp, type Host, type PendingPrompt, type StreamItem } from './ui.tsx'

/** Stable Cordis plugin name. */
export const name = 'tui-runner'

/** Core services required before the REPL can start. */
export const inject = ['agentDefaultModel', 'agents', 'sessions', 'sessionPersistence', 'userQuestions']

/** Plugin config: the resume target and roster flag resolved from this app's injected provider service. */
export interface Config {
  /** Persisted session id to resume instead of creating a fresh session. */
  resume?: string
  /** Print the persisted session roster and exit without opening a REPL. */
  list: boolean
}

export const Config: z<Config> = z.object({
  resume: z.string(),
  list: z.boolean().default(false),
})

/** Process-facing effects of one run: the input/output streams plus the launcher's bounded exit request. */
export interface TuiIo {
  stdin: NodeJS.ReadableStream
  stdout: NodeJS.WritableStream
  stderr: { write(chunk: string): unknown }
  /** Request process exit with `code` after the tree disposes. */
  exit(code: number): void
}

/** The process streams the runner writes to; tests substitute captures. */
export const internals: { stdin: NodeJS.ReadableStream; stdout: NodeJS.WritableStream; stderr: TuiIo['stderr'] } = {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
}

/**
 * One parsed REPL command. `/`-prefixed commands steer the session; anything
 * else is an ordinary user message (including a bare `/`-less slash typo).
 */
export type TuiCommand =
  | { kind: 'message'; text: string }
  | { kind: 'exit' }
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'resume'; id: string }
  | { kind: 'help' }

/** The slash commands the REPL understands. */
export const HELP_TEXT = [
  '/exit, /quit, /q   leave the REPL (also Ctrl+D)',
  '/list              print the persisted session roster',
  '/new               start a fresh session',
  '/resume <id>       switch to a persisted session',
  '/help              show this help',
  'anything else      send an ordinary message',
].join('\n')

/** A live session the REPL owns; switching disposes the previous handle. */
interface LiveSession {
  agent: Agent
  dispose(): Promise<void>
}

/** Bind a model selection to prompt assembly and request routing for one live agent. */
function makeSetup(selection: ModelSelection): AgentSetup {
  return (agentCtx) => {
    const selected: ModelSelectionRef = { current: selection, assembled: undefined }
    installModelSelection(agentCtx, selected)
  }
}

/** Create a fresh persisted session over the core registry. */
async function createSession(
  ctx: Context,
  selection: ModelSelection,
): Promise<LiveSession> {
  const handle = await ctx.agents.create({
    sessionId: SessionId(`session-${randomUUID()}`),
    meta: { cwd: process.cwd() },
    agentOptions: { provider: selection.provider, model: selection.model },
    setup: makeSetup(selection),
  })
  await handle.agent.whenIdle()
  return { agent: handle.agent, dispose: () => handle.dispose() }
}

/** Resume a persisted session over the core registry. */
async function resumeSession(
  ctx: Context,
  selection: ModelSelection,
  resumeSessionId: string,
): Promise<LiveSession> {
  const handle = await ctx.agents.resume({
    resumeSessionId: SessionId(resumeSessionId),
    agentOptions: { provider: selection.provider, model: selection.model },
    setup: makeSetup(selection),
  })
  await handle.agent.whenIdle()
  return { agent: handle.agent, dispose: () => handle.dispose() }
}

/** Resolve one slash-command from a raw line. */
export function parseCommand(line: string): TuiCommand {
  const trimmed = line.trim()
  if (trimmed === '/exit' || trimmed === '/quit' || trimmed === '/q') return { kind: 'exit' }
  if (trimmed === '/list' || trimmed === '/sessions') return { kind: 'list' }
  if (trimmed === '/new') return { kind: 'new' }
  if (trimmed === '/help' || trimmed === '/h') return { kind: 'help' }
  if (trimmed.startsWith('/resume ')) {
    const id = trimmed.slice('/resume '.length).trim()
    if (id !== '') return { kind: 'resume', id }
  }
  return { kind: 'message', text: line }
}

/** Flatten and bound one tool-call arguments string for a single terminal line. */
export function renderToolArgs(raw: string): string {
  const single = raw.trim().replace(/\s+/g, ' ')
  if (single === '') return ''
  const max = 200
  return single.length > max ? `${single.slice(0, max)}…` : single
}

/** One persisted session rendered as one roster line, newest first. */
export function formatSessionRoster(headers: readonly SessionHeader[]): string[] {
  return [...headers]
    .sort((left, right) => right.createdAt - left.createdAt)
    .map(header => `${header.id}  ${new Date(header.createdAt).toISOString()}  ${header.cwd ?? '<no cwd>'}`)
}

/** Normalize an absolute path for stable comparison across case and separator differences. */
function normalizeCwd(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Return sessions created in `cwd`, newest first. */
export function sessionsInCwd(headers: readonly SessionHeader[], cwd: string): SessionHeader[] {
  const target = normalizeCwd(cwd)
  return headers
    .filter(header => header.cwd !== undefined && normalizeCwd(header.cwd) === target)
    .sort((left, right) => right.createdAt - left.createdAt)
}

/** Resolve a startup-selection answer to a resume id, a fresh session, or exit. */
export function resolveStartupChoice(
  answer: string | null,
  sessions: readonly SessionHeader[],
): { kind: 'resume'; id: string } | { kind: 'new' } | { kind: 'exit' } {
  const trimmed = (answer ?? '').trim()
  if (trimmed === '') return { kind: 'new' }
  if (trimmed === 'q' || trimmed === 'quit') return { kind: 'exit' }
  const index = Number(trimmed)
  if (Number.isInteger(index) && index >= 1 && index <= sessions.length) {
    const session = sessions[index - 1]
    if (session !== undefined) return { kind: 'resume', id: session.id }
  }
  return { kind: 'new' }
}

/** Fold one session event into stream items, appending to the given array. */
export function foldEvent(items: StreamItem[], event: SessionEvent): void {
  switch (event.type) {
    case 'assistant/message': {
      for (const block of event.data.message.content) {
        if (block.type === 'text' && block.text !== '') {
          items.push({ kind: 'assistant', text: block.text })
        }
      }
      break
    }
    case 'tool/call':
      items.push({ kind: 'tool', name: event.data.name, args: renderToolArgs(event.data.arguments), status: 'running' })
      break
    case 'tool/result':
      items.push({ kind: 'tool', name: 'result', args: '', status: event.data.error === undefined ? 'done' : 'error' })
      break
    case 'turn/end':
      if (event.data.reason.kind === 'error') {
        items.push({ kind: 'system', text: `✖ ${event.data.reason.error.code}: ${event.data.reason.error.message}` })
      }
      break
    default:
      break
  }
}

/** Resolve one numeric (or comma-separated) answer against an option list. */
function selectOptionLabels(
  options: readonly AskUserQuestionOption[],
  line: string | null,
  multiSelect: boolean,
): string[] {
  if (line === null || line.trim() === '') return []
  const parts = multiSelect ? line.trim().split(/[,\s]+/) : [line.trim()]
  const labels: string[] = []
  for (const part of parts) {
    const index = Number(part)
    if (!Number.isInteger(index) || index < 1 || index > options.length) continue
    const option = options[index - 1]
    if (option !== undefined && !labels.includes(option.label)) labels.push(option.label)
  }
  return labels
}

/** Report an unexpected direct-driver failure and request a failing exit. */
function fail(io: TuiIo, error: unknown): void {
  io.stderr.write(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
  io.exit(1)
}

/**
 * Run the interactive REPL end to end, rendering through OpenTUI exactly once.
 * @param ctx - plugin context carrying core services and the launcher-provided exit request.
 * @param config - validated resume/list config.
 * @param io - process-facing effects.
 */
export async function run(ctx: Context, config: Config, io: TuiIo): Promise<void> {
  // Loader siblings mount concurrently. Await the complete application before
  // creating an Agent so its scoped tools and adapters are not half-composed.
  await ctx.get('loader')?.await()
  const selection = ctx.agentDefaultModel.currentSelection()

  const printRoster = async (): Promise<void> => {
    const headers = await ctx.sessionPersistence.list()
    if (headers.length === 0) {
      io.stdout.write('no persisted sessions\n')
      return
    }
    for (const line of formatSessionRoster(headers)) io.stdout.write(`${line}\n`)
  }

  // `--list` is a boot-time roster dump: no agent is created and no TUI mounts.
  if (config.list) {
    await printRoster()
    io.exit(0)
    return
  }

  // One host, one render. The startup picker and the main loop are phases of
  // the same mounted App, so OpenTUI owns stdin exactly once.
  const host = createHost({ items: [], prompt: null, statusLine: 'starting…' })
  let current: LiveSession | undefined

  const pushItem = (item: StreamItem): void => {
    const state = host.get()
    host.set({ ...state, items: [...state.items, item] })
  }

  const setPrompt = (prompt: PendingPrompt | null): void => {
    const state = host.get()
    host.set({ ...state, prompt })
  }

  const switchSession = async (target: { kind: 'new' } | { kind: 'resume'; id: string }): Promise<boolean> => {
    try {
      const next = target.kind === 'new'
        ? await createSession(ctx, selection)
        : await resumeSession(ctx, selection, target.id)
      if (current !== undefined) await current.dispose()
      current = next
      const state = host.get()
      host.set({
        ...state,
        statusLine: `${selection.provider}/${selection.model}  ${next.agent.session.id}`,
      })
      return true
    } catch (error) {
      pushItem({ kind: 'system', text: `dsh: ${error instanceof Error ? error.message : String(error)}` })
      return false
    }
  }

  /** Activate one startup target and report readiness through the system stream. */
  const activate = async (target: { kind: 'new' } | { kind: 'resume'; id: string }): Promise<boolean> => {
    const ok = await switchSession(target)
    if (!ok || current === undefined) {
      io.exit(1)
      return false
    }
    pushItem({ kind: 'system', text: `resumed ${current.agent.session.id}` })
    return true
  }

  // The main input loop: submit parses the line as a command or a message.
  const mainSubmit = (line: string): void => {
    const command = parseCommand(line)
    void (async () => {
      switch (command.kind) {
        case 'exit': {
          if (current !== undefined) await ctx.sessions.flush(current.agent.session)
          io.exit(0)
          return
        }
        case 'list': {
          await printRoster()
          return
        }
        case 'new':
          await switchSession({ kind: 'new' })
          return
        case 'resume':
          await switchSession({ kind: 'resume', id: command.id })
          return
        case 'help':
          pushItem({ kind: 'system', text: HELP_TEXT })
          return
        case 'message': {
          if (command.text.trim() === '' || current === undefined) return
          pushItem({ kind: 'system', text: `> ${command.text}` })
          current.agent.followup(createUserMessage({
            content: [{ type: 'text', text: command.text }],
            source: { kind: 'user' },
          }))
          await current.agent.whenIdle()
          await ctx.sessions.flush(current.agent.session)
          return
        }
        default:
          return
      }
    })().catch((error: unknown) => { fail(io, error) })
  }

  // The one active submit handler, routed per phase. The main loop is the
  // default; `ask` and the startup picker swap it temporarily and restore it.
  let submitHandler: (value: string) => void = mainSubmit
  host.setSubmit((value) => { submitHandler(value) })

  /** Show a prompt and wait for the submitted answer, or null on EOF. */
  const ask = (prompt: PendingPrompt): Promise<string | null> =>
    new Promise((resolve) => {
      const finish = (value: string): void => {
        submitHandler = mainSubmit
        setPrompt(null)
        resolve(value)
      }
      submitHandler = finish
      setPrompt(prompt)
    })

  // Terminal answers every approval and ask-user question; the single-user REPL
  // is the one human answerer for the whole process (root and owned children).
  // Both registrations are effect-scoped: the owning fiber unwinds them when
  // the tree disposes, so the runner holds no manual disposers.

  ctx.on('approval/request', async (request) => {
    if (request.signal?.aborted) return 'cancelled'
    const answer = await ask({
      kind: 'approval',
      toolName: request.toolName,
      ...request.reason === undefined ? {} : { reason: request.reason },
    })
    const normalized = (answer ?? '').trim().toLowerCase()
    if (normalized === 'y' || normalized === 'yes') return 'allowed-once'
    if (normalized === 'c' || normalized === 'cancel') return 'cancelled'
    return 'rejected'
  })

  ctx.userQuestions.registerProvider({
    async ask(request) {
      const answers: AskUserQuestionAnswer['answers'] = []
      for (const [index, question] of request.questions.entries()) {
        const options = question.options ?? []
        const answer = await ask({
          kind: 'question',
          question: question.question,
          options: options.map(option => option.label),
          multiSelect: question.multiSelect === true,
          index: index + 1,
          total: request.questions.length,
        })
        const selected = options.length > 0 ? selectOptionLabels(options, answer, question.multiSelect === true) : []
        answers.push({
          id: question.id,
          selected,
          ...options.length === 0 && answer !== null && answer !== '' ? { custom: answer } : {},
        })
      }
      return { answers }
    },
  })

  ctx.on('session/event', (session, event) => {
    if (session !== current?.agent.session) return
    const items = host.get().items
    foldEvent(items, event)
    host.set({ ...host.get(), items })
  })

  // Resolve the startup session. With an explicit `--resume`, activate it
  // directly; without one, offer this folder's sessions through the arrow-key
  // picker when any exist, otherwise start fresh.
  if (config.resume !== undefined) {
    await activate({ kind: 'resume', id: config.resume })
  } else {
    const localSessions = sessionsInCwd(await ctx.sessionPersistence.list(), process.cwd())
    if (localSessions.length > 0) {
      submitHandler = (value) => {
        const choice = resolveStartupChoice(value, localSessions)
        if (choice.kind === 'exit') {
          io.exit(0)
          return
        }
        setPrompt(null)
        host.set({ ...host.get(), statusLine: 'starting…' })
        submitHandler = () => {}
        void activate(choice).then((ready) => {
          if (ready) submitHandler = mainSubmit
        })
      }
      setPrompt({
        kind: 'session-pick',
        sessions: localSessions.map(header => `${header.id}  ${new Date(header.createdAt).toISOString()}`),
      })
      host.set({ ...host.get(), statusLine: 'pick a session to resume, or start fresh' })
    } else {
      await activate({ kind: 'new' })
    }
  }

  await renderApp(host)
}

/**
 * Mount the interactive terminal driver.
 * @param ctx - plugin context carrying core services and the launcher-provided exit request.
 * @param config - validated resume/list config.
 */
export function apply(ctx: Context, config: Config): void {
  // Read through the global service store, not the property proxy: appExit is
  // an optional host value, never an injected dependency.
  const exit = ctx.get('appExit')
  if (exit === undefined) {
    throw new Error('tui-runner: the launcher must provide ctx.appExit before the tree mounts')
  }
  const io: TuiIo = { stdin: internals.stdin, stdout: internals.stdout, stderr: internals.stderr, exit }
  void run(ctx, config, io).catch((error: unknown) => { fail(io, error) })
}
