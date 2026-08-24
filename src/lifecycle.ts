/** Process-exit coordination shared by every terminal shutdown path. @module dsh-tui/lifecycle */

/** Wrap a DSH app-exit callback so concurrent terminal paths can request it only once. */
export function createExitGate(exit: (code: number) => void): (code: number) => void {
  let requested = false
  return (code) => {
    if (requested) return
    requested = true
    exit(code)
  }
}
