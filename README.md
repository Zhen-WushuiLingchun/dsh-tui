# dsh-tui

An interactive terminal (TUI) bundle for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). It turns a plain terminal into a chat REPL that drives the same agent, tools, and persistence the browser GUI uses — no browser required. The interface is rendered with [OpenTUI](https://github.com/sst/opentui) (the SolidJS terminal UI used by opencode), giving it colored status, structured tool-call rows, markdown rendering, and a live input line.

What you get:

- **Colored terminal UI** — assistant text, tool calls (`⏺ name args`), errors (`✖`), and the input line render as a live OpenTUI/SolidJS interface with a status bar showing the model and session.
- **Session persistence** — every session lands in the normal `$DSH_HOME/sessions` store, so `--list` and `--resume` reopen prior conversations, with an arrow-key startup picker to resume a session in the current folder.
- **Approval & questions in the terminal** — `approval/request` prompts (`[y/N]`) and `ask_user` questions (numbered single/multi-select, or free text) answer right in the REPL.
- **Full tool surface** — mounts over `@deepseek-ai/dsh-base`, so shell, filesystem, skills, subagents, workflows, goals, and every other base tool stay available.

## Requirements

- A DeepSeek Harness installation whose `dsh` CLI is on `PATH`. The bundle resolves its `@deepseek-ai/dsh-*` imports from that installation at runtime through the profile module fallback, so it needs no monorepo checkout.
- pnpm (for `dsh plugin add`).
- **Node ≥ 26.1** with `node:ffi` available (OpenTUI's native backend). The shipped `dsh-tui` bin injects `NODE_OPTIONS=--experimental-ffi` automatically; if you run `dsh --profile tui` directly, set it yourself:

```sh
NODE_OPTIONS=--experimental-ffi dsh --profile tui
```

The `--experimental-ffi` flag prints a harmless `ExperimentalWarning` on startup. Older Node (e.g. 24) has no `node:ffi`, so OpenTUI cannot render.

## Install

Install straight from a git host into a profile (the profile is created on first use):

```sh
dsh plugin --profile tui add github:you/dsh-tui
```

Or install a local checkout / packed tarball:

```sh
dsh plugin --profile tui add ./dsh-tui
dsh plugin --profile tui add ./dsh-tui-0.1.0.tgz
```

A git install fetches sources, so pnpm ≥10 blocks the package's `prepare` build script until you allowlist it. The first `add` fails with pnpm's `allowBuilds` hint and a dsh pointer at the profile's `pnpm-workspace.yaml`; copy the printed key there and re-run:

```yaml
allowBuilds:
  dsh-tui: true
```

That allowance is permission to run this package's code at install time. Only allow packages whose source you trust, and pin a commit (`github:you/dsh-tui#<sha>`) so a later push cannot silently change what runs. Publishing to npm (prebuilt `lib/`) or shipping a tarball avoids the allowance entirely.

## Run

```sh
dsh --profile tui               # start a fresh session (or pick a past one, below)
dsh --profile tui --resume <id> # resume a specific session, skipping the picker
dsh --profile tui --list        # list persisted sessions and exit
dsh --profile tui --help        # this app's flags
```

### Startup session picker

With no `--resume`, the REPL first lists the persisted sessions created in the **current working directory** and lets you pick one with the arrow keys — the `cd`-into-a-folder-and-pick-up-where-you-left-off habit:

```
2 previous session(s) in this folder:
❯ 1. session-…  2026-08-14T03:43:54.355Z
  2. session-…  2026-08-14T03:20:32.686Z
  n. New session
↑/↓ move · Enter resume · n new · q quit
```

- `↑`/`↓` move the highlight (wrapping around);
- `Enter` resumes the highlighted session;
- `n` (or highlighting the `New session` row and pressing Enter) starts a fresh session;
- `q` (or `Esc`) quits.

Sessions from other directories are hidden — each folder has its own list, so `cd D:\project && dsh-tui` resumes that project's own conversations.

### In-REPL commands

```
/exit, /quit, /q   leave the REPL (also Ctrl+D)
/list              print the persisted session roster
/new               start a fresh session
/resume <id>       switch to a persisted session
/help              show this help
anything else      send an ordinary message
```

### The `dsh-tui` shortcut

The package ships a `dsh-tui` bin that just runs `dsh --profile tui <args...>`. After a global link it is available directly:

```sh
pnpm link --global   # inside this repository
dsh-tui              # same as: dsh --profile tui
dsh-tui --resume <id>
```

## Model Experience

None, as the runner submits each line as an ordinary user message; prompts and tools belong to `@deepseek-ai/dsh-base` and this bundle's rows.

#### KV Cache effect

None; the runner adds nothing to the request prefix.

## Known Limitations and Deferred Work

- **One session at a time** — the REPL switches sessions only via `/new` or `/resume <id>`; there is no multi-pane view of several sessions at once.
- **OpenTUI requires a real TTY** — the interactive UI needs a real terminal (a TTY stdin/stdout). Under piped input or some CI runners it loads but cannot render input; `--list` and `--help` still work there.
- **`dsh-tui` requires `dsh` on `PATH`** — the shortcut is a launcher, not a self-contained binary; it forwards to the installed `dsh`.
- **Subagent answers surface on one terminal** — owned child agents' approval and ask-user prompts print in the same stream as the root session; there is no per-session prompt routing.
- **Pre-release coupling** — the bundle imports `@deepseek-ai/dsh-*` APIs that may change while DeepSeek Harness is unreleased. Reinstall (or re-resolve) this bundle after upgrading the harness if a row fails to mount.
