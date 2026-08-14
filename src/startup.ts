/**
 * The terminal app's command-line provider: it parses the `dsh --profile tui`
 * flag family (`--resume`, `--list`) and its `--help` text, then provides the
 * immutable values as {@link TUI_STARTUP_SERVICE}. Ordinary rows inject that
 * service before reading it from lazy config.
 * @module dsh-tui/startup
 */

import { Command } from 'commander'
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'

/** Stable Cordis plugin name. */
export const name = 'tui-startup'

/** Services required before the flags can be resolved. */
export const inject = ['cmdlineArgs']

/** Service provided by this ordinary plugin and injected by flag-configured rows. */
export const TUI_STARTUP_SERVICE = 'tuiStartup'

/** What the terminal rows read from {@link TUI_STARTUP_SERVICE}. */
export interface TuiStartupValues {
  /** The persisted session id to resume, absent when the invocation did not name one. */
  resume?: string
  /** `--list` prints the persisted session roster and exits instead of opening a REPL. */
  list: boolean
}

/** The terminal flag family, as commander parsed it. */
interface TuiOptions {
  resume?: string
  list?: boolean
}

/**
 * This app's command: its flags, its description, and its help text.
 * @returns a fresh program, so one process can parse more than once (tests).
 */
function tuiCommand(): Command {
  return new Command()
    .name('dsh --profile tui')
    .description('Open an interactive terminal chat over the DeepSeek Harness.')
    .helpOption('-h, --help', 'show this help')
    .option('--resume <id>', 'resume the persisted session with this id')
    .option('--list', 'print the persisted session roster and exit')
    .addHelpText('after', `
Examples:
  dsh --profile tui                    start a fresh session
  dsh --profile tui --resume <id>      resume a persisted session
  dsh --profile tui --list             list persisted sessions and exit
`)
}

/**
 * Parse and provide the terminal invocation as an ordinary Cordis service. The
 * command's action publishes the flags this invocation named; a blank
 * `--resume` is a usage error, so on rejection (and on `--help`) nothing is
 * provided.
 * @param ctx - plugin context carrying the command line.
 */
export function apply(ctx: Context): void {
  const program = tuiCommand()
  program.action(() => {
    const options = program.opts<TuiOptions>()
    if (options.resume !== undefined && options.resume.trim() === '') {
      program.error('error: --resume needs a session id')
    }
    ctx.provide(TUI_STARTUP_SERVICE, {
      ...options.resume !== undefined && options.resume.trim() !== '' ? { resume: options.resume } : {},
      list: options.list === true,
    } satisfies TuiStartupValues)
  })
  parseCmdline(ctx, program)
}
