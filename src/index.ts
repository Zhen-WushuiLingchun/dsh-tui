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
import type {} from '@deepseek-ai/dsh-attachment'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-approval'
import type { AskUserQuestionAnswer, AskUserQuestionOption, AskUserQuestionRequest } from '@deepseek-ai/dsh-user-questions'
// Empty type imports carry the loader Context merge for the settlement await
// and the plugin inventory, the cmdline merge for the appExit host value, and
// the session-projection merge for the token meter's `contextPressure` read.
// All three are read through `ctx.get`, never injected: this bundle mounts over
// whatever a profile happens to load, so an absent service must degrade the
// status strip rather than block the boot.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-session-projection'
import { createHost, renderApp, type PendingPrompt, type UiState } from './ui.tsx'
import { foldEvent, projectTranscript, type StreamItem } from './stream.ts'
import { EMPTY_TELEMETRY, readContextUsage, readInventory, type Telemetry } from './telemetry.ts'
import { HELP_TEXT, parseCommand } from './commands.ts'
import {
  buildPromptContent,
  detachDraft,
  formatDraftList,
  prepareDraftImage,
  summarizeDrafts,
  type DraftImage,
} from './attachments.ts'
import { createExitGate } from './lifecycle.ts'

export { formatContext, formatTokens, readContextUsage, readInventory } from './telemetry.ts'

export { foldEvent, renderToolArgs, summarizeToolCall } from './stream.ts'
export { HELP_TEXT, parseCommand } from './commands.ts'
export { createExitGate } from './lifecycle.ts'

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
  const requestExit = createExitGate(io.exit)
  // Loader siblings mount concurrently. Await the complete application before
  // creating an Agent so its scoped tools and adapters are not half-composed.
  await ctx.get('loader')?.await()
  const selection = ctx.agentDefaultModel.currentSelection()
  const attachments = ctx.get('attachments')
  const llm = ctx.get('llm')
  let imageInput: UiState['imageInput'] = attachments === undefined ? 'unsupported' : 'unknown'
  if (attachments !== undefined && llm !== undefined) {
    try {
      const info = await llm.resolveModelInfo(selection.provider, selection.model)
      imageInput = info.inputModalities?.includes('image') === true ? 'supported' : 'unsupported'
    } catch {
      imageInput = 'unknown'
    }
  }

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
    requestExit(0)
    return
  }

  // One host, one render. The startup picker and the main loop are phases of
  // the same mounted App, so OpenTUI owns stdin exactly once.
  const host = createHost({
    items: [],
    prompt: null,
    cwd: process.cwd(),
    model: '',
    session: '',
    imageInput,
    draftImages: [],
    telemetry: EMPTY_TELEMETRY,
    notice: 'starting…',
    phase: 'idle',
  })
  let current: LiveSession | undefined
  const drafts: DraftImage[] = []
  let desiredExitCode = 0
  let closeRequested = false

  /** Stop OpenTUI first; appExit runs after its destroy callback restores the terminal. */
  const closeUi = (code: number): void => {
    if (code !== 0) desiredExitCode = code
    if (closeRequested) return
    closeRequested = true
    host.close()
  }

  /**
   * Re-read the runtime facts the status strip shows.
   *
   * Both services are optional reads rather than injected dependencies: this
   * bundle mounts over whatever a profile happens to load, and a profile
   * without a token meter or without a loader must still get a terminal. The
   * inventory is loader state (cheap, and only changes on a config reload);
   * the context projection is folded by the harness, so reading it is a
   * snapshot, not a measurement.
   */
  const refreshTelemetry = (): void => {
    const next: Telemetry = {
      context: readContextUsage(ctx.get('sessionProjections'), current?.agent.session),
      inventory: readInventory(ctx.get('loader')),
    }
    const state = host.get()
    const previous = state.telemetry
    // Repainting on every session event would be wasteful; the strip only moves
    // when one of these four numbers does.
    if (
      previous.context.used === next.context.used
      && previous.context.window === next.context.window
      && previous.context.source === next.context.source
      && previous.inventory.plugins === next.inventory.plugins
      && previous.inventory.mcp === next.inventory.mcp
      && previous.inventory.known === next.inventory.known
    ) return
    host.set({ ...state, telemetry: next })
  }

  const pushItem = (item: StreamItem): void => {
    const state = host.get()
    host.set({ ...state, items: [...state.items, item] })
  }

  const setPrompt = (prompt: PendingPrompt | null): void => {
    const state = host.get()
    host.set({ ...state, prompt })
  }

  const setPhase = (phase: UiState['phase']): void => {
    const state = host.get()
    host.set({ ...state, phase })
  }

  const syncDrafts = (): void => {
    const state = host.get()
    host.set({ ...state, draftImages: summarizeDrafts(drafts) })
  }

  const switchSession = async (target: { kind: 'new' } | { kind: 'resume'; id: string }): Promise<boolean> => {
    try {
      const next = target.kind === 'new'
        ? await createSession(ctx, selection)
        : await resumeSession(ctx, selection, target.id)
      if (current !== undefined) await current.dispose()
      current = next
      drafts.splice(0, drafts.length)
      const state = host.get()
      host.set({
        ...state,
        items: projectTranscript(next.agent.session.events),
        model: `${selection.provider}/${selection.model}`,
        session: next.agent.session.id,
        draftImages: [],
        notice: '',
      })
      // A resumed session already carries context pressure, and the plugin
      // inventory is only knowable once the tree has settled.
      refreshTelemetry()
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
      closeUi(1)
      return false
    }
    return true
  }

  // The main input loop: submit parses the line as a command or a message.
  const mainSubmit = (line: string): void => {
    if (closeRequested) return
    const command = parseCommand(line)
    void (async () => {
      switch (command.kind) {
        case 'exit': {
          if (current !== undefined) await ctx.sessions.flush(current.agent.session)
          closeUi(0)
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
        case 'attach': {
          if (imageInput === 'unsupported') {
            pushItem({ kind: 'system', text: `dsh: ${selection.model} does not declare image input` })
            return
          }
          if (imageInput === 'unknown' || attachments === undefined) {
            pushItem({ kind: 'system', text: 'dsh: image input could not be verified for the selected model route' })
            return
          }
          try {
            const draft = await prepareDraftImage(command.path, process.cwd(), drafts, attachments)
            drafts.push(draft)
            syncDrafts()
            pushItem({ kind: 'system', text: `attached ${draft.name} · ${drafts.length} image${drafts.length === 1 ? '' : 's'} ready` })
          } catch (error: unknown) {
            pushItem({ kind: 'system', text: `dsh: ${error instanceof Error ? error.message : String(error)}` })
          }
          return
        }
        case 'attachments':
          pushItem({ kind: 'system', text: formatDraftList(drafts) })
          return
        case 'detach': {
          try {
            pushItem({ kind: 'system', text: detachDraft(drafts, command.target) })
            syncDrafts()
          } catch (error: unknown) {
            pushItem({ kind: 'system', text: `dsh: ${error instanceof Error ? error.message : String(error)}` })
          }
          return
        }
        case 'message': {
          if ((command.text.trim() === '' && drafts.length === 0) || current === undefined) return
          const live = current
          // The rail reports the turn as in flight until the agent settles, so
          // a long silent tool step never looks like a hang.
          setPhase('working')
          try {
            if (drafts.length > 0 && attachments === undefined) {
              throw new Error('no DSH attachment store is mounted')
            }
            const content = drafts.length === 0
              ? [{ type: 'text' as const, text: command.text }]
              : await buildPromptContent(attachments, drafts, command.text)
            live.agent.followup(createUserMessage({
              content,
              source: { kind: 'user' },
            }))
            if (drafts.length > 0) {
              drafts.splice(0, drafts.length)
              syncDrafts()
            }
            await live.agent.whenIdle()
            await ctx.sessions.flush(live.agent.session)
          } catch (error: unknown) {
            pushItem({ kind: 'system', text: `dsh: ${error instanceof Error ? error.message : String(error)}` })
          } finally {
            setPhase('idle')
          }
          return
        }
        default:
          return
      }
    })().catch((error: unknown) => {
      io.stderr.write(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
      closeUi(1)
    })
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
    // Context pressure only moves when the session log does, so the strip is
    // refreshed here rather than on a timer.
    refreshTelemetry()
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
          closeUi(0)
          return
        }
        setPrompt(null)
        host.set({ ...host.get(), notice: 'starting…' })
        submitHandler = () => {}
        void activate(choice).then((ready) => {
          if (ready) submitHandler = mainSubmit
        })
      }
      setPrompt({
        kind: 'session-pick',
        sessions: localSessions.map(header => ({ id: header.id, startedAt: header.createdAt })),
      })
      host.set({ ...host.get(), notice: '' })
    } else {
      await activate({ kind: 'new' })
    }
  }

  // An explicit pre-render activation can fail before a renderer exists to
  // close. Exit directly in that one path; picker failures happen after mount.
  if (closeRequested) {
    requestExit(desiredExitCode)
    return
  }

  // The picker path activates after the UI mounts, so seed the inventory now:
  // the loader has settled by here even when no session exists yet.
  refreshTelemetry()

  await renderApp(host)
  // OpenTUI resolves when Ctrl+C/Ctrl+D tears down the renderer. The Harness
  // profile still owns services at that point, so request its normal shutdown
  // instead of leaving the root Node process listening in the background.
  requestExit(desiredExitCode)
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
  const io: TuiIo = {
    stdin: internals.stdin,
    stdout: internals.stdout,
    stderr: internals.stderr,
    exit: createExitGate(exit),
  }
  void run(ctx, config, io).catch((error: unknown) => { fail(io, error) })
}
