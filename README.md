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

context economy — command output and file reading:
  run       run a command; print a token-budgeted distillation; keep the full log
  log       inspect saved run logs: grep, line ranges, error blocks, re-distill
  distill   distill text from stdin or a file down to a token budget
  outline   structure of a file (or a directory map) with exact line ranges, to Read only what you need
```

## What it looks like

A failing build with 3,010 lines of output, as the agent sees it:

```
$ engram run -- npm run build
[engram #1] exit 1 ✗ · 4.3s · 3,010 lines → 15 shown · engram log 1 --lines A:B | --grep PAT
> app@1.0.0 build
> vite build
transforming (1) src/components/Widget1.tsx
⋯ [lines 6–2402 · 2,397× "transforming (<*>) <*>"]
warning: "useMemo" is imported from external module "react" but never used in src/hooks/useThing.ts
⋯ [lines 2404–2998 · 595× "rendering chunks (<*>)..."]
error during build:
TypeError: Cannot read properties of undefined (reading 'map')
    at buildRoutes (C:/code/app/src/router/routes.ts:42:17)
    … 3 library frames
✗ Build failed in 4.21s
```

The agent's own recurring mistakes, mined from every failed tool call on this machine:

```
$ engram lessons
engram lessons · all projects · 286 failed tool calls in 19 sessions · 2026-09-20 → 2026-11-29
28 recurring patterns; top 3:

 1. 66× Edit/Write · File has not been read yet. Read it first before writing to it.
    6 sessions · last today · recovered 6 of 6 sampled · usual: Read same file → retry (6/6)
    → Read the file in this context before Edit/Write — also after compaction or after creating it via Bash.
 2. 26× shell · /usr/bin/bash: -c: line 48: unexpected EOF while looking for matching `''
    6 sessions · last today · recovered 1 of 6 sampled · usual: no recovery in view (5/6)
    → Unbalanced quote in a shell command — usually an apostrophe inside a single-quoted script …
 3. 10× Edit/Write · File has been modified since read, either by the user or by a linter. …
    4 sessions · last today · recovered 6 of 6 sampled · usual: Read same file → retry (6/6)
    → Re-Read before editing: a formatter, linter, or the user changed it.
```

"I've seen this before":

```
$ engram fix "error TS2307: Cannot find module './lexer.js'"
engram fix · error TS2307: Cannot find module './lexer.js'
1 best of 2 similar past failures

1. ✓ resolved · 100% match · 2026-11-10 · app · 11111111 "Set up app build"
   $ bun run build → exit 2
   src/main.ts(3,20): error TS2307: Cannot find module './lexer.js' or its corresponding type declarations.
   succeeded 2 calls later: $ bun run build
   changes in between:
     Edit tsconfig.json: "moduleResolution": "[node → bundler]",
```

Returning to a repo (names changed):

```
$ engram brief orbit
engram brief · orbit · C:/code/orbit
1 sessions · 268 tool calls · 4 errors · 2026-11-03 → 2026-11-04 (3w ago)

open thread — 2026-11-04 · e47c2020 "Cinematic 3D timeline":
  last ask:   deploy it to vercel
  last reply: … now live at https://orbit.example.app and pushed to GitHub. Next, open it on your phone to confirm it works there.

commands that worked here:
  tsc             ✓8  3w ago  e.g. ./node_modules/.bin/tsc --noEmit -p .
  vite build      ✓4  3w ago  e.g. ./node_modules/.bin/vite build
  npx vitest run  ✓4  3w ago

hot files: src/scenes/geometry.ts ×4 · src/scenes/liquidGlass.ts ×3 · src/styles.css ×3
```

Reading only the part of a file you need (a 743-line test file: ~7,950 tokens to read, ~1,270 as an outline):

```
$ engram outline src/studio/state/store.test.ts --depth 1
src/studio/state/store.test.ts · 743 lines · ts
    1–19   imports (11)
   21–38   const EXAMPLES
   40–49   function setup(options)
   51–86   describe "initial state"
   88–203  describe "running"
  205–359  describe "navigation"
  361–535  describe "keeping the user's own program"
  537–658  describe "review regressions"
```

And when a run fails with an error that was solved before, engram says so unprompted:

```
[engram] seen before 2026-11-10 in app: fixed via Edit tsconfig.json: "moduleResolution": "[node → bundler]", → engram fix --log 7
```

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
- **Half of all file reads are partial** (513 of 1,038 used offset/limit), on top of 2,166
  `sed -n` / `grep -n` calls spent finding line ranges. `engram outline` hands over the structure
  with exact ranges up front, so the next Read takes only what is needed.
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

## How it was verified

Beyond 443 unit, integration and real-process tests (97% line coverage), two independent
reviewers attacked the first version: one adversarially (shell quoting under cmd.exe, PowerShell
and Git Bash; concurrent indexers; budget-busting inputs), one by using it on this machine's real
history and checking every "resolved" claim against the transcripts. All 22 evidenced findings
were fixed with regression tests or documented as platform limits:

- Windows exit codes ≥ 256 arrive modulo 256 (Bun).
- Git Bash (MSYS) halves a trailing backslash pair in arguments to native programs; use
  `--shell cmd` or `none` for those.
- Git worktrees that were deleted leave no metadata; engram folds them back into their repository
  only when they follow the `repo-feature` naming and the repository still has linked worktrees.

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
