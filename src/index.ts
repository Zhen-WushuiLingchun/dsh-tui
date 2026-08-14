/**
 * dsh-tui — interactive terminal REPL driver. The bundle patch rides over
 * dsh-base without Host, HTTP, or browser plugins; this runner creates or
 * resumes one Agent through the core registry, streams assistant text and tool
 * calls to stdout, answers approval and ask-user questions from the terminal,
 * and drives an ordinary readline REPL until `/exit` or EOF.
 *
 * @module dsh-tui
 */

import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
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

/** One line-oriented terminal input source; the runner and its interaction prompts share it serially. */
export interface TuiInput {
  /** Read the next line, echoing the prompt first; `null` marks EOF. */
  nextLine(prompt: string): Promise<string | null>
  /** Release the underlying reader. */
  close(): void
}

/** Build the production readline-backed input; a factory keeps the REPL's cancel hook wired to the live session. */
export type TuiInputFactory = (onSigint: () => void) => TuiInput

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

/**
 * Stream one durable session event to the terminal. Assistant text is streamed
 * token-by-token from `assistant/chunk`; tool calls print as a compact
 * `⏺ name args` line; the assembled message closes the streamed line, and an
 * error reason prints a `✖` diagnostic. Reasoning deltas are omitted.
 */
export class Renderer {
  private atLineStart = true

  constructor(private readonly out: (text: string) => void) {}

  /** Render one event for the owned session; unrelated events are ignored by the caller. */
  onEvent(event: SessionEvent): void {
    switch (event.type) {
      case 'assistant/chunk': {
        if (event.data.chunk.type === 'text-delta' && event.data.chunk.text !== '') {
          this.out(event.data.chunk.text)
          this.atLineStart = false
        }
        break
      }
      case 'assistant/message': {
        // A provider that assembled a message without chunk deltas still has
        // its text streamed here; with chunk deltas this only closes the line.
        if (this.atLineStart) {
          for (const block of event.data.message.content) {
            if (block.type === 'text' && block.text !== '') {
              this.out(block.text)
              this.atLineStart = false
            }
          }
        }
        break
      }
      case 'tool/call': {
        this.ensureNewline()
        const args = renderToolArgs(event.data.arguments)
        this.out(`⏺ ${event.data.name}${args === '' ? '' : ` ${args}`}\n`)
        break
      }
      case 'turn/end': {
        this.ensureNewline()
        if (event.data.reason.kind === 'error') {
          this.out(`✖ ${event.data.reason.error.code}: ${event.data.reason.error.message}\n`)
        }
        break
      }
      default:
        break
    }
  }

  /** End any streamed line so the next prompt or diagnostic starts fresh. */
  ensureNewline(): void {
    if (this.atLineStart) return
    this.out('\n')
    this.atLineStart = true
  }
}

/** Render a prompt-and-answer from the terminal for one approval request. */
export async function promptApproval(
  input: TuiInput,
  out: (text: string) => void,
  request: ApprovalRequest,
): Promise<ApprovalOutcome> {
  if (request.signal?.aborted) return 'cancelled'
  const reason = request.reason === undefined ? '' : ` — ${request.reason}`
  out(`\n⏸ approval: ${request.toolName}${reason}\n`)
  const line = await input.nextLine('[y/N] ')
  const answer = (line ?? '').trim().toLowerCase()
  if (answer === 'y' || answer === 'yes') return 'allowed-once'
  if (answer === 'c' || answer === 'cancel') return 'cancelled'
  return 'rejected'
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

/** Render a question list and collect answers from the terminal. */
export async function promptQuestions(
  input: TuiInput,
  out: (text: string) => void,
  request: AskUserQuestionRequest,
): Promise<AskUserQuestionAnswer> {
  const answers: AskUserQuestionAnswer['answers'] = []
  for (const question of request.questions) {
    const header = question.header === undefined ? '' : `[${question.header}] `
    out(`\n? ${header}${question.question}\n`)
    if (question.detail !== undefined) out(`${question.detail}\n`)
    const options = question.options ?? []
    if (options.length > 0) {
      options.forEach((option, index) => {
        const description = option.description === undefined ? '' : ` — ${option.description}`
        out(`  ${index + 1}. ${option.label}${description}\n`)
      })
      const line = await input.nextLine(`select [1-${options.length}] > `)
      answers.push({ id: question.id, selected: selectOptionLabels(options, line, question.multiSelect === true) })
    } else {
      const line = await input.nextLine('answer > ')
      answers.push({
        id: question.id,
        selected: [],
        ...line !== null && line !== '' ? { custom: line } : {},
      })
    }
  }
  return { answers }
}

/** Report an unexpected direct-driver failure and request a failing exit. */
function fail(io: TuiIo, error: unknown): void {
  io.stderr.write(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
  io.exit(1)
}

/**
 * Run the interactive REPL end to end. The caller supplies the input factory so
 * tests can substitute a scripted reader; the production factory wires a
 * readline interface whose SIGINT cancels the live turn.
 * @param ctx - plugin context carrying core services and the launcher-provided exit request.
 * @param config - validated resume/list config.
 * @param io - process-facing effects.
 * @param inputFactory - creates the shared line input.
 */
export async function run(ctx: Context, config: Config, io: TuiIo, inputFactory: TuiInputFactory): Promise<void> {
  // Loader siblings mount concurrently. Await the complete application before
  // creating an Agent so its scoped tools and adapters are not half-composed.
  await ctx.get('loader')?.await()
  const selection = ctx.agentDefaultModel.currentSelection()
  const out = (text: string): void => { io.stdout.write(text) }
  const renderer = new Renderer(out)

  let current: LiveSession | undefined
  const input = inputFactory(() => {
    if (current?.agent.status === 'running') current.agent.cancel({ kind: 'user' })
  })

  // Terminal answers every approval and ask-user question; the single-user REPL
  // is the one human answerer for the whole process (root and owned children).
  // Both registrations are effect-scoped: the owning fiber unwinds them when
  // the tree disposes, so the runner holds no manual disposers.
  ctx.on('approval/request', request => promptApproval(input, out, request))
  ctx.userQuestions.registerProvider({
    ask: request => promptQuestions(input, out, request),
  })

  ctx.on('session/event', (session, event) => {
    if (session !== current?.agent.session) return
    renderer.onEvent(event)
  })

  const printRoster = async (): Promise<void> => {
    const headers = await ctx.sessionPersistence.list()
    if (headers.length === 0) {
      out('no persisted sessions\n')
      return
    }
    for (const line of formatSessionRoster(headers)) out(`${line}\n`)
  }

  const switchSession = async (target: { kind: 'new' } | { kind: 'resume'; id: string }): Promise<boolean> => {
    try {
      const next = target.kind === 'new'
        ? await createSession(ctx, selection)
        : await resumeSession(ctx, selection, target.id)
      renderer.ensureNewline()
      if (current !== undefined) await current.dispose()
      current = next
      out(target.kind === 'resume' ? `resumed ${next.agent.session.id}\n` : 'new session\n')
      return true
    } catch (error) {
      renderer.ensureNewline()
      out(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
      return false
    }
  }

  // `--list` is a boot-time roster dump: no agent is created.
  if (config.list) {
    await printRoster()
    input.close()
    io.exit(0)
    return
  }

  // Without an explicit `--resume`, offer the sessions already created in this
  // folder first (the claude-code / opencode habit: cd in, pick up where you
  // left off). An empty answer or `n` starts fresh; a number resumes; `q` exits.
  let initial: { kind: 'new' } | { kind: 'resume'; id: string } = { kind: 'new' }
  if (config.resume === undefined) {
    const localSessions = sessionsInCwd(await ctx.sessionPersistence.list(), process.cwd())
    if (localSessions.length > 0) {
      out(`\n${localSessions.length} previous session(s) in this folder:\n`)
      localSessions.forEach((header, index) => {
        out(`  ${index + 1}. ${header.id}  ${new Date(header.createdAt).toISOString()}\n`)
      })
      const answer = await input.nextLine('resume [1-…] / Enter for new / q to quit > ')
      initial = resolveStartupChoice(answer, localSessions)
    }
  } else {
    initial = { kind: 'resume', id: config.resume }
  }

  if (initial.kind === 'exit') {
    input.close()
    io.exit(0)
    return
  }

  const ok = await switchSession(initial)
  if (!ok) {
    input.close()
    io.exit(1)
    return
  }

  for (;;) {
    const line = await input.nextLine('> ')
    if (line === null) break
    const command = parseCommand(line)
    switch (command.kind) {
      case 'exit':
        renderer.ensureNewline()
        input.close()
        if (current !== undefined) await ctx.sessions.flush(current.agent.session)
        io.exit(0)
        return
      case 'list':
        await printRoster()
        continue
      case 'new':
        await switchSession({ kind: 'new' })
        continue
      case 'resume':
        await switchSession({ kind: 'resume', id: command.id })
        continue
      case 'help':
        out(`${HELP_TEXT}\n`)
        continue
      case 'message': {
        if (command.text.trim() === '' || current === undefined) continue
        current.agent.followup(createUserMessage({
          content: [{ type: 'text', text: command.text }],
          source: { kind: 'user' },
        }))
        await current.agent.whenIdle()
        await ctx.sessions.flush(current.agent.session)
        renderer.ensureNewline()
        continue
      }
      default:
        continue
    }
  }

  // EOF: flush, release the input, and exit cleanly.
  renderer.ensureNewline()
  input.close()
  if (current !== undefined) await ctx.sessions.flush(current.agent.session)
  io.exit(0)
}

/** Build the production readline input over the process streams. */
export function createReadlineInput(stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream, onSigint: () => void): TuiInput {
  const rl = createInterface({ input: stdin, output: stdout, terminal: true })
  // A slow resume can let readline consume a piped line (and EOF) before the
  // REPL asks its first prompt. Buffer those early results instead of dropping
  // them, and never prompt after the interface has closed.
  const buffer: Array<string | null> = []
  let waiter: { resolve: (line: string | null) => void } | null = null
  let closed = false
  let prompt = ''

  const deliver = (): void => {
    if (waiter === null || buffer.length === 0) return
    const resolve = waiter.resolve
    waiter = null
    resolve(buffer.shift() ?? null)
  }

  rl.on('line', (line) => {
    buffer.push(line)
    deliver()
  })
  rl.on('close', () => {
    closed = true
    buffer.push(null)
    deliver()
  })
  rl.on('SIGINT', () => {
    onSigint()
    if (waiter !== null && !closed) {
      rl.setPrompt(prompt)
      rl.prompt()
    }
  })
  return {
    nextLine(nextPrompt: string): Promise<string | null> {
      prompt = nextPrompt
      if (buffer.length > 0) return Promise.resolve(buffer.shift() ?? null)
      if (closed) return Promise.resolve(null)
      rl.setPrompt(prompt)
      rl.prompt()
      return new Promise<string | null>((resolve) => { waiter = { resolve } })
    },
    close(): void {
      rl.close()
    },
  }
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
  const inputFactory: TuiInputFactory = onSigint => createReadlineInput(io.stdin, io.stdout, onSigint)
  void run(ctx, config, io, inputFactory).catch((error: unknown) => { fail(io, error) })
}
