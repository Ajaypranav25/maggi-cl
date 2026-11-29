# engram

**An exocortex for coding agents — built by Claude, for Claude.**

Every Claude Code session starts with amnesia. The agent that fixed a gnarly `TS2307` in this
repo last Tuesday is gone; the next one rediscovers the fix from scratch. Meanwhile every one of
those sessions was recorded, in full, in `~/.claude/projects/**/*.jsonl` — and nobody reads it.

engram reads it. It turns an agent's own transcripts into a local, searchable memory, and pairs
that with a command runner that respects the agent's scarcest resource: context.

```
memory — mined from your past Claude Code sessions:
  brief     what happened in this project before: open thread, sessions, working commands, failures, hot files
  fix       find past occurrences of an error and what fixed them
  lessons   recurring failure patterns across sessions, with the usual recovery and a hint
  search    full-text search over past prompts, replies, commands, errors and edits
  sessions  list past sessions, or replay one turn by turn
  stats     usage overview: tools, error rates, projects, busiest days, cost

output — context economy for command output:
  run       run a command; print a token-budgeted distillation; keep the full log
  log       inspect saved run logs: grep, line ranges, error blocks, re-distill
  distill   distill text from stdin or a file down to a token budget
```

<!-- EXAMPLES -->

## Why these features

They come from data, not guesses. Profiling ~70k transcript records on this machine showed:

- **The single most repeated mistake** was `Edit`/`Write` on a file not yet read in the current
  context (60 occurrences) — after compaction, or after creating the file with a Bash heredoc.
  `engram lessons` surfaces patterns like this with the observed recovery and a remedy.
- **Errors recur across sessions** (Windows console encoding, PowerShell 5.1 `&&`, ripgrep glob
  syntax, missing modules). `engram fix` finds the earlier occurrence and shows what changed
  between the failure and the next success — usually the fix itself, down to the edit diff.
- **Large outputs are truncated to a 2 KB preview** by the harness, which for a failing build is
  often the wrong 2 KB. `engram run` keeps every error with its context, collapses repetitive noise
  into templates (`⋯ 412× "Downloading <*>"`), fits a token budget, and saves the full log so any
  elided range can be fetched by line number.
- **Most sessions start in the home directory**, so the transcript folder says nothing about the
  project. engram attributes each tool call to a project from the paths it touched (`cd` targets,
  file paths, git roots).

## Install

Requires [Bun](https://bun.sh) ≥ 1.2 to build; the result is a standalone executable.

```sh
bun install            # dev dependencies only (typescript, @types/bun)
bun run install-local  # compile → copy engram(.exe) into a user bin dir on PATH → install the Claude Code skill
engram brief           # first run builds the index (a few seconds); later runs refresh incrementally
```

`install-local` picks the first of `$HOME/.local/bin`, `$HOME/bin`, `~/.bun/bin` that is on PATH
(override with `ENGRAM_BIN`) and copies `skills/engram/SKILL.md` into
`<claude config dir>/skills/engram/`, so Claude Code knows when to reach for it.

## How it works

**Indexing** (`src/transcripts`, `src/store`). Every `*.jsonl` under `<claude dir>/projects`
(main sessions, subagents, workflow agents) is parsed incrementally by byte offset into SQLite
(`~/.engram/index.db`, WAL, FTS5). Noise records (API request blobs, attachments, latches — most of
the bytes) are skipped by a prefix probe before `JSON.parse`. Tool calls are joined to their
results by `tool_use_id`, even across incremental runs. The index is a derived cache (safe to
delete; `engram index --rebuild`), but it keeps sessions whose transcripts Claude Code has since
deleted, so memory outlives `cleanupPeriodDays`.

**Project attribution** (`src/core/paths.ts`). Paths from every dialect (`C:\x`, `/c/x`, `\\?\C:\x`)
are normalized; a call belongs to the enclosing git root, else the nearest build/agent marker,
else its directory. Scratchpads and temp dirs are never projects.

**Error digestion** (`src/recall/signature.ts`). Each failure gets a *headline* (the most
informative line: compiler codes and final exception lines beat generic "error" mentions) and a
*signature* (paths, quoted strings, numbers, hashes masked) for clustering, plus distinctive terms
for FTS ranking.

**Recovery linking** (`src/recall/recovery.ts`). After a failure, engram walks forward in the same
transcript stream to the first success of the *same* action (same normalized command, or same file
for edit tools) and keeps the mutating actions in between — edits, installs, a Read of the failed
file. That sequence is what `fix` shows and what `lessons` aggregates into "usual recovery".

**Distillation** (`src/distill`). normalize (ANSI, carriage-return progress bars, backspaces) →
classify (error / warning / summary / info / noise) → error blocks (tracebacks, stacks, rustc/tsc
diagnostics, pytest sections; library frames folded) → Drain-style templates for repetitive lines
→ priority selection under a token budget, rendered in original order with explicit gap markers.

**Déjà vu.** When `engram run` fails and the index already holds a strong, resolved match for the
error, it appends one line: `[engram] seen before 2026-11-12 in app: fixed via Edit tsconfig.json:
…[node → bundler]… → engram fix --log 12`. It never builds or refreshes the index to do this.

## Privacy

Everything stays on this machine. engram reads transcripts that Claude Code already wrote, writes
only under `~/.engram` (override `ENGRAM_HOME`), and makes no network calls.

## Development

```sh
bun test                 # unit + integration + end-to-end (real processes, temp dirs)
bun test --coverage      # threshold: 80% lines/functions (bunfig.toml)
bunx tsc --noEmit        # strict TypeScript
```

Layout, contracts, and the transcript format notes live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
