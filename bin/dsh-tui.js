#!/usr/bin/env node
/**
 * dsh-tui — launch the interactive terminal bundle.
 *
 * A thin wrapper over the `dsh` CLI: it runs `dsh --profile tui <args...>`,
 * passing every argument through so `--resume <id>` and `--list` work exactly
 * as documented. The interactive UI is rendered with OpenTUI (opencode's
 * framework), whose native render library needs Node 26's experimental
 * `node:ffi`; this wrapper injects `--experimental-ffi` for that.
 *
 * `dsh` must be on PATH; the `tui` profile must already exist (see README).
 */

import { spawn } from 'node:child_process'

// OpenTUI's native render library requires node:ffi, available behind
// --experimental-ffi on Node 26.1+. Inject it without clobbering an existing
// NODE_OPTIONS.
const ffiFlag = '--experimental-ffi'
const inherited = process.env.NODE_OPTIONS ?? ''
const nodeOptions = inherited.split(/\s+/).filter(Boolean).includes(ffiFlag)
  ? inherited
  : [inherited, ffiFlag].filter(Boolean).join(' ')

const args = ['--profile', 'tui', ...process.argv.slice(2)]
const command = process.platform === 'win32' ? 'cmd.exe' : 'dsh'
const argv = process.platform === 'win32'
  ? ['/d', '/s', '/c', 'dsh', ...args]
  : args
const child = spawn(command, argv, {
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
})
child.on('error', (error) => {
  const code = /** @type {NodeJS.ErrnoException} */ (error).code
  if (code === 'ENOENT') {
    process.stderr.write('dsh-tui: `dsh` was not found on PATH — install @deepseek-ai/dsh first\n')
    process.exit(127)
  }
  process.stderr.write(`dsh-tui: failed to launch dsh: ${String(error)}\n`)
  process.exit(1)
})
child.on('exit', (code, signal) => {
  if (signal !== null) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})
