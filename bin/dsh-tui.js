#!/usr/bin/env node
/**
 * dsh-tui — launch the interactive terminal bundle.
 *
 * A thin wrapper over the `dsh` CLI: it runs `dsh --profile tui <args...>`,
 * passing every argument through so `--resume <id>` and `--list` work exactly
 * as documented. `dsh` must be on PATH (installed via npm or linked from a
 * source checkout); the `tui` profile must already exist (see README).
 */

import { spawn } from 'node:child_process'

const child = spawn('dsh', ['--profile', 'tui', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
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
