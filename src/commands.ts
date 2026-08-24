/** Pure slash-command vocabulary for the terminal composer. @module dsh-tui/commands */

/** One parsed REPL command. */
export type TuiCommand =
  | { kind: 'message'; text: string }
  | { kind: 'exit' }
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'resume'; id: string }
  | { kind: 'attach'; path: string }
  | { kind: 'attachments' }
  | { kind: 'detach'; target: string }
  | { kind: 'help' }

/** The slash commands the REPL understands. */
export const HELP_TEXT = [
  '/exit, /quit, /q   leave the REPL (also Ctrl+D)',
  '/list              print the persisted session roster',
  '/new               start a fresh session',
  '/resume <id>       switch to a persisted session',
  '/attach <path>     add a PNG, JPEG, WebP, or GIF draft',
  '/attachments       list image drafts waiting to send',
  '/detach <n|all>    remove one or all image drafts',
  '/help              show this help',
  'anything else      send an ordinary message',
].join('\n')

/** Resolve one slash command from a raw input line. */
export function parseCommand(line: string): TuiCommand {
  const trimmed = line.trim()
  if (trimmed === '/exit' || trimmed === '/quit' || trimmed === '/q') return { kind: 'exit' }
  if (trimmed === '/list' || trimmed === '/sessions') return { kind: 'list' }
  if (trimmed === '/new') return { kind: 'new' }
  if (trimmed === '/help' || trimmed === '/h') return { kind: 'help' }
  if (trimmed === '/attachments') return { kind: 'attachments' }
  if (trimmed === '/attach') return { kind: 'attach', path: '' }
  if (trimmed.startsWith('/attach ')) return { kind: 'attach', path: trimmed.slice('/attach '.length).trim() }
  if (trimmed === '/detach') return { kind: 'detach', target: '' }
  if (trimmed.startsWith('/detach ')) return { kind: 'detach', target: trimmed.slice('/detach '.length).trim() }
  if (trimmed.startsWith('/resume ')) {
    const id = trimmed.slice('/resume '.length).trim()
    if (id !== '') return { kind: 'resume', id }
  }
  return { kind: 'message', text: line }
}
