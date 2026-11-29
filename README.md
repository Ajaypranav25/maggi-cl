# maggi-cl

[![CI](https://github.com/Ajaypranav25/maggi-cl/actions/workflows/ci.yml/badge.svg)](https://github.com/Ajaypranav25/maggi-cl/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Ajaypranav25/maggi-cl?label=release)](https://github.com/Ajaypranav25/maggi-cl/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-informational)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](#get-it)

**Memory and context economy for coding agents.**

An agent's context window is its working memory, and every token in it is paid for on every
turn. maggi-cl helps an agent (and you) spend that budget well, in two ways:

- **Memory.** It turns the agent's own Claude Code transcripts into a local, searchable index. A
  new session can then ask *what happened in this repo before*, *what fixed this error last
  time*, and *which mistakes do I keep making*, without re-reading history and without
  repeating it.
- **Context economy.** It runs commands and prints only what matters within a token budget,
  keeping the full output on disk. It also outlines files with exact line ranges, so the agent
  reads the 40 lines it needs instead of the 1,400 it doesn't.

Everything is local. maggi-cl reads transcripts that Claude Code already wrote, writes only under
`~/.maggi-cl`, and makes no network calls. (Installing it downloads one binary from this repo's
GitHub releases, verified against its SHA-256 checksum.)

![maggi-cl run turns 623 lines of pytest output into a 21-line digest (about 14.0k to 376 tokens) that keeps the failure; maggi-cl outline maps a 289-line file with exact line ranges](docs/demo.svg)

<sub>Real output: a demo project with 601 tests and one bug, then a file from this repository.</sub>

### At a glance (measured on the author's machine)

| | Without maggi-cl | With maggi-cl |
|---|---|---|
| Re-entering a large project | ~78k tokens (README + architecture doc + recent git history) | **~1.0k** (`maggi-cl brief`) |
| Six real commands (tests, git history, deps, a failing build…) | ~178.5k tokens of output | **~6.0k** printed (97% kept out of context) |
| Finding your way in a 1,983-line design doc | ~58.6k tokens to read it | **~200** for its section map |
| A 1,382-line single-file website with inline data | ~158.8k tokens | **~224** |
| Cost of having maggi-cl installed but unused | — | **~281 tokens per session** |
| "Have I solved this error before?" | rediscover it by trial and error | **~190 tokens** (`maggi-cl fix -n 1`) |

All numbers are estimates at 3.5 characters per token (maggi-cl's own conservative estimator).
The methodology is described in [What it saves](#what-it-saves-measured).

---

## Get it

**Claude Code plugin** (recommended). Inside Claude Code, run:

```text
/plugin install maggi-cl --marketplace Ajaypranav25/maggi-cl
```

Then start a new session. The plugin loads the skill and puts `maggi-cl` on the Bash tool's PATH. If
you have [Bun](https://bun.sh), it runs from source; otherwise the first call downloads this
version's prebuilt binary once (about 45 MB, checksum-verified). On Claude Code older than
2.1.292, use two commands: `/plugin marketplace add Ajaypranav25/maggi-cl`, then
`/plugin install maggi-cl@ajaypranav25`. Update with `claude plugin update maggi-cl@ajaypranav25`;
remove with `claude plugin uninstall maggi-cl@ajaypranav25`.

**Any terminal** (the CLI plus the skill, no Bun needed):

```sh
# macOS, Linux, Git Bash
curl -fsSL https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.sh | sh
```

```powershell
# Windows PowerShell
irm https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.ps1 | iex
```

Both scripts are short; read them first if you like: [install.sh](install.sh), [install.ps1](install.ps1).

**Other agents** (Cursor, Codex, Gemini CLI and others) through [skills.sh](https://skills.sh):
`npx skills add Ajaypranav25/maggi-cl`. On first use, the skill offers to install the CLI.
`run`, `log` and `outline` work in any agent; the memory commands read Claude Code transcripts.

### Or let Claude build it from source

Copy this prompt into a Claude Code session. Claude will check the requirements, read what it is
about to run, build maggi-cl, install the executable and the skill, and verify the result.

```text
Install maggi-cl for me: https://github.com/Ajaypranav25/maggi-cl
It is a local CLI plus a Claude Code skill: memory of my past Claude Code sessions (brief, fix,
lessons, search) and token-budgeted command output and file outlines (run, log, outline).
Everything stays on this machine.

1. Check that Bun 1.2 or newer is installed (`bun --version`). If it is missing, stop and ask me
   before installing it (official instructions: https://bun.sh).
2. Clone the repository into a tools folder (for example ~/tools/maggi-cl) with
   `git clone -c core.longpaths=true https://github.com/Ajaypranav25/maggi-cl`
   (the flag avoids "Filename too long" on Windows and is harmless elsewhere). If it is
   already cloned there, run `git pull` instead.
3. Before running anything, read package.json and scripts/install.ts so you know exactly what
   will run.
4. In the clone, run `bun install`, then `bun run install-local`. This compiles a standalone
   `maggi-cl` executable, copies it into a user bin directory that is on PATH, and installs the
   skill into my Claude Code config directory (skills/maggi-cl/SKILL.md). If it reports that no
   user bin directory is on PATH, re-run it with MAGGI_CL_BIN set to a directory that is on PATH,
   or tell me which directory to add to PATH.
5. Verify: run `maggi-cl --version`, then `maggi-cl index` (builds a local index from my existing
   Claude Code transcripts; nothing is uploaded), then `maggi-cl stats`.
6. If you keep a memory index such as MEMORY.md, add one line: "maggi-cl: `maggi-cl brief` when
   entering a repo, `maggi-cl fix '<error>'` when something fails, `maggi-cl run -- <cmd>` for long
   output, `maggi-cl outline <file>` before reading a large file".
7. Tell me what was installed and where, and remind me to start a new session so the skill
   is loaded.
```

**Update later** with:

```text
Update maggi-cl: in my clone of https://github.com/Ajaypranav25/maggi-cl run `git pull`,
then `bun install` and `bun run install-local`, then show me `maggi-cl --version`.
```

**Uninstall** with:

```text
Uninstall maggi-cl: delete the maggi-cl executable (maggi-cl or maggi-cl.exe in my user bin directory)
and the skills/maggi-cl folder in my Claude Code config directory, remove any maggi-cl line from
my memory index, and ask me before deleting ~/.maggi-cl (the local index and run logs).
```

Prefer doing it by hand? See [Install](#install).

---

## Contents

- [Get it](#get-it)
- [Why context is the budget](#why-context-is-the-budget)
- [What it costs](#what-it-costs)
- [What it saves (measured)](#what-it-saves-measured)
- [Install](#install)
- [Commands](#commands)
- [How it works](#how-it-works)
- [How it was verified](#how-it-was-verified)
- [Limitations](#limitations)
- [FAQ](#faq)
- [Development](#development)
- [License](#license)

---

## Why context is the budget

Every turn, the model re-reads the entire conversation: instructions, every file it read,
and every command output. Prompt caching makes those re-reads cheaper, but it does not make
them free or small:

- **The window fills.** A long session eventually hits the limit and is *compacted*, a lossy
  summary in which exact paths, decisions, and error texts get blurred.
- **Attention dilutes.** Stale material (yesterday's build log, a file read three hours ago)
  competes with what matters now.
- **Usage limits count it.** Big contexts burn through rate limits and plan caps faster.

That is why `/clear` is good advice: it drops everything. The cost of clearing is continuity,
because the next session starts blank.

### Where tokens leak in agentic coding

maggi-cl's features come from profiling ~70k transcript records on the author's machine (38
sessions, 10,828 tool calls), not from guesses:

| Leak | Evidence from real transcripts | maggi-cl's answer |
|---|---|---|
| **Re-orientation.** Every session rediscovers the repo. | Most sessions start in the home dir; the agent reads READMEs, package.json and git logs again. | `brief`: the previous session's last ask and reply, the commands that worked, recurring failures, hot files |
| **Verbose command output** | Test suites and builds print thousands of lines. Above ~30 KB Claude Code keeps only a **2 KB preview**, often the wrong 2 KB for a failing build. | `run`: errors with context, summaries, head/tail, repetitive noise collapsed into one line; the full log stays on disk |
| **Whole-file reads** | **513 of 1,038** file reads were partial (offset/limit), plus **2,166** `sed -n` / `grep -n` calls just to find line ranges | `outline`: the file's structure with exact line ranges, up front |
| **Repeated mistakes** | "File has not been read yet" **66×** in 6 sessions; bash `unexpected EOF while looking for matching '` **26×** | `lessons`, `fix`, and an unprompted "seen before" line when a run fails |

### The rule maggi-cl follows: pull, never push

Nothing enters the context unless the agent asks for it. There is no session-start hook and no
automatic injection. Every command is budgeted, and anything left out is one command away with
exact line numbers (`maggi-cl log 12 --lines 400:460`). So maggi-cl works *with* `/clear`: clear
freely, then pull back ~1k tokens of continuity instead of carrying 100k tokens of old
conversation.

---

## What it costs

### Fixed overhead per session (even if you never call it)

| Item | Tokens | Why it is there |
|---|---|---|
| Skill description in the skill list | ~238 | So the agent knows when maggi-cl applies |
| One line in `MEMORY.md` | ~43 | So the agent knows maggi-cl exists |
| **Total** | **~281** | |

### Per call (typical output sizes, measured)

| Command | Typical output | Notes |
|---|---|---|
| `maggi-cl brief` (large project, 5k tool calls of history) | ~1.0k | open thread, sessions, commands, failures, hot files, PRs |
| `maggi-cl brief` (small project) | ~430 | |
| `maggi-cl brief` from the home dir | ~530 | a landscape of recent projects and sessions |
| `maggi-cl fix "<error>" -n 1` | ~190 | the best past match and its fix |
| `maggi-cl fix "<error>"` (default, 4 matches) | ~810 | |
| `maggi-cl lessons` (top 12) | ~1.0k | worth it at the start of a long task |
| `maggi-cl search <query>` (15 hits) | ~600 | |
| `maggi-cl sessions` (list of 15) | ~410 | |
| `maggi-cl sessions <id>` (a 45-turn session) | ~1.6k | first 2 and last 10 turns; `--turns N` for more |
| `maggi-cl stats` | ~550 | |
| `maggi-cl run` on output that fits the budget | output **+12 tokens** | the header is overhead on tiny outputs |
| `maggi-cl outline <file>` | 50–1,500 | the header states the cost of reading the file in full |
| `maggi-cl outline <dir>` | ~40 per file (~3.8k for 100) | narrow the path for big trees |

### When *not* to use it

- **Tiny commands** (`git status`, `ls`, `bun --version`): `maggi-cl run` adds a ~12-token header
  and saves nothing.
- **`brief` mid-session** on a repo already in context: ~1k tokens of things you already know.
- **Small files** (under ~150 lines): just Read them. The outline header tells you the full-read
  cost, so the decision takes one glance.
- **Key-value files** like `package.json`: the outline saves little (868 → 599 tokens).

---

## What it saves (measured)

### Command output: `maggi-cl run`

Real commands on a real TypeScript monorepo (plus one synthetic failing build). "Raw" is what a
plain run would have put into context. "Printed" is everything maggi-cl printed, including its
header.

| Command | Output | Raw | Printed | Kept out |
|---|---|---|---|---|
| `npx vitest run src/core --reporter=verbose` | 1,877 lines | ~56.9k | ~2.3k | **96%** |
| `git log --stat -300` | large | ~78.9k | ~2.2k | **97%** |
| `npm ls --all` | 526 lines | ~5.6k | ~1.1k | **80%** |
| failing build (synthetic: progress noise + a TypeError) | 3,010 lines | ~37.1k | ~246 | **99%** |
| `npx tsc --noEmit` (clean) | 0 lines | 0 | 12 | header only |
| `bun test` (small, green) | 6 lines | ~31 | ~43 | −12 (overhead) |
| **Total (6 runs)** | | **~178.5k** | **~6.0k** | **97%** |

What survives the distillation: every error with its block context (stack frames from
`node_modules`/`site-packages` folded), test and build summaries, the first and last lines, and
one line per repetitive template (`⋯ 2,395× "transforming (<*>) <*>"`). Gap markers name the
exact line ranges that were left out, so nothing is lost: `maggi-cl log <id> --lines A:B`.

### Reading files: `maggi-cl outline`

| File | Lines | Read in full | Outline (default) | Outline `--depth 1` |
|---|---|---|---|---|
| single-file website, inline data | 1,382 | ~158.8k | ~224 | ~224 |
| design doc (Markdown) | 1,983 | ~58.6k | ~1.1k | ~200 |
| README (Markdown) | 624 | ~13.1k | ~150 | ~120 |
| TypeScript test file | 743 | ~9.1k | ~1.5k | ~130 |
| TypeScript module | 682 | ~7.2k | ~470 | ~420 |
| stylesheet | 1,049 | ~5.3k | ~1.3k | ~1.2k |
| Python build script | 256 | ~4.0k | ~140 | ~140 |
| CI workflow (YAML) | 211 | ~1.9k | ~140 | ~60 |
| `package.json` | 100 | ~870 | ~600 | ~120 |

The outline is the first step. The second is a Read of only the part you need
(`offset=start, limit=end-start+1`). Because that is a real Read, the file is then registered as
read, and the next Edit works. That is why `outline` deliberately never prints code itself.

### Re-orientation: `maggi-cl brief`

For a large project, an agent getting its bearings might read the README (~13.1k), the
architecture doc (~58.6k), `package.json` (~0.9k) and `git log --stat -20` (~5.5k): about
**78k tokens**. `maggi-cl brief` is **~1.0k**. More importantly, it contains what none of those
files have: what you asked last time and what the agent answered, which build/test commands
actually worked (with ✓/✗ counts), which failures keep recurring, and which files changed most.

### Mistakes not repeated: `fix`, `lessons`, déjà vu

These savings are counterfactual, so they are not in the tables. A past fix costs ~190 tokens to
look up. Rediscovering it costs a trial-and-error loop in which every failed attempt puts its
full error output into context. When `maggi-cl run` fails with an error that was solved before,
one line appears unprompted:

```
[maggi-cl] seen before 2026-11-10 in app: fixed via Edit tsconfig.json: "moduleResolution": "[node → bundler]", → maggi-cl fix --log 7
```

### Check it on your own machine

- `maggi-cl stats` ends with your cumulative savings, e.g.
  `maggi-cl run: 6 measured runs · ~178.5k tokens of output → ~6.0k shown (97% kept out of context)`.
- `maggi-cl log --list` shows raw → printed tokens for every run.
- Every `maggi-cl run` header shows the same for that run, and every `maggi-cl outline` header shows
  the full-read cost of the file.

**Methodology.** Tokens are estimated as characters ÷ 3.5, the same conservative ratio maggi-cl
uses for its budgets. Exact counts depend on the tokenizer and the content, but the savings
*ratios* do not depend on the ratio chosen. Measured on Windows 11 with Bun 1.4 against the
author's own repositories and 630 MB of transcripts.

---

## Install

The quickest routes are in [Get it](#get-it). This section covers doing it by hand.

### Prebuilt binary

Each [release](https://github.com/Ajaypranav25/maggi-cl/releases/latest) has standalone
executables (no Bun or Node needed) with a `SHA256SUMS` file:

| Platform | Asset |
|---|---|
| Linux x64 / arm64 | `maggi-cl-linux-x64.gz` / `maggi-cl-linux-arm64.gz` |
| macOS Apple Silicon / Intel | `maggi-cl-darwin-arm64.gz` / `maggi-cl-darwin-x64.gz` |
| Windows x64 (Arm via emulation) | `maggi-cl-windows-x64.zip` |

```sh
curl -fsSL https://github.com/Ajaypranav25/maggi-cl/releases/latest/download/maggi-cl-linux-x64.gz \
  | gunzip > ~/.local/bin/maggi-cl && chmod +x ~/.local/bin/maggi-cl
```

macOS binaries are ad-hoc signed. If you download one with a browser rather than `curl`, clear
the quarantine flag once: `xattr -d com.apple.quarantine ~/.local/bin/maggi-cl`. To get the skill
as well, copy [skills/maggi-cl/SKILL.md](skills/maggi-cl/SKILL.md) to
`~/.claude/skills/maggi-cl/SKILL.md`.

### From source

Requires [Bun](https://bun.sh) ≥ 1.2 to build. The result is a standalone executable.

```sh
git clone -c core.longpaths=true https://github.com/Ajaypranav25/maggi-cl && cd maggi-cl
bun install            # dev dependencies only (typescript, @types/bun)
bun run install-local  # compile → copy maggi-cl(.exe) to a user bin dir on PATH → install the Claude Code skill
maggi-cl brief           # the first memory command builds the index (a few seconds); later ones refresh in ~10 ms
```

`install-local` copies the executable into the first of `$HOME/.local/bin`, `$HOME/bin`, or
`~/.bun/bin` that is on your PATH (override with `MAGGI_CL_BIN`). It also copies
`skills/maggi-cl/SKILL.md` into `<claude config dir>/skills/maggi-cl/`, so Claude Code knows when to
reach for maggi-cl. Optionally, add one line to your `MEMORY.md` pointing at it.

**Uninstall:** delete the executable, the `skills/maggi-cl` folder, and `~/.maggi-cl`. Nothing else
is touched. (Plugin installs: `claude plugin uninstall maggi-cl@ajaypranav25`.)

| Environment variable | Meaning |
|---|---|
| `MAGGI_CL_HOME` | where the index and run logs live (default `~/.maggi-cl`) |
| `CLAUDE_CONFIG_DIR` | where Claude Code keeps transcripts (default `~/.claude`) |
| `MAGGI_CL_NO_DEJA=1` | turn off the "seen before" line on failing runs |
| `MAGGI_CL_BIN` | install target for `install-local` |

---

## Commands

```
memory — mined from your past Claude Code sessions:
  brief     what happened in this project before: open thread, sessions, working commands, failures, hot files
  fix       find past occurrences of an error and what fixed them
  lessons   recurring failure patterns across sessions, with the usual recovery and a hint
  search    full-text search over past prompts, replies, commands, errors and edits
  sessions  list past sessions, or replay one turn by turn
  stats     usage overview: tools, error rates, projects, busiest days, cost, token savings

context economy — command output and file reading:
  run       run a command; print a token-budgeted distillation; keep the full log
  log       inspect saved run logs: grep, line ranges, error blocks, re-distill
  distill   distill text from stdin or a file down to a token budget
  outline   structure of a file (or a directory map) with exact line ranges, to Read only what you need

admin:
  index     update the transcript index (memory commands do this automatically)
```

Every command has `maggi-cl help <command>`. Memory commands accept `--days N`, `--json`, and
`--stale` (skip the index refresh).

### `maggi-cl brief [name-or-path]`: re-enter a project

Run it first when you come back to a repo. From the home directory it shows the landscape of
recent projects instead. Names match by fragment; if several projects match, it says so.

```
$ maggi-cl brief orbit
maggi-cl brief · orbit · C:/code/orbit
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

### `maggi-cl fix "<error>"`: have I solved this before?

Paste the most specific error line, pipe a command's output in (`cmd 2>&1 | maggi-cl fix`), or use
`--log last` after a failed `maggi-cl run`. Results are ranked by how closely the past failure
matches (shown as a percentage), with failures from the current repo ranked higher. The live
session is excluded.

```
$ maggi-cl fix "error TS2307: Cannot find module './lexer.js'"
maggi-cl fix · error TS2307: Cannot find module './lexer.js'
1 best of 2 similar past failures

1. ✓ resolved · 100% match · 2026-11-10 · app · 11111111 "Set up app build"
   $ bun run build → exit 2
   src/main.ts(3,20): error TS2307: Cannot find module './lexer.js' or its corresponding type declarations.
   succeeded 2 calls later: $ bun run build
   changes in between:
     Edit tsconfig.json: "moduleResolution": "[node → bundler]",
```

- `✓ resolved`: the same action later succeeded, and *changes in between* are the likely fix.
- `~ a similar command later succeeded`: a related command worked instead.
- `✗ unresolved`: *what came next* lists the following changes, which often still contain the
  answer.

maggi-cl only claims "resolved" when the same action succeeded. Read-only probes such as `--help`
never count, and neither do sibling commands in a failed `a && b && c` chain.

### `maggi-cl lessons`: mistakes I keep making

Every failed tool call is clustered by its normalized error. Patterns seen in more sessions rank
first. Harness conditions (classifier outages, usage limits) are excluded unless you pass
`--all`.

```
$ maggi-cl lessons
maggi-cl lessons · all projects · 286 failed tool calls in 19 sessions · 2026-09-20 → 2026-11-29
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

### `maggi-cl search`, `maggi-cl sessions`, `maggi-cl stats`

- `maggi-cl search vercel deploy [--kind commands,errors,edits,prompts,replies] [--here]` searches
  everything. All terms must match, falling back to any term, and FTS5 syntax is honored.
  `maggi-cl search "#11"` answers from the recorded pull requests first.
- `maggi-cl sessions [--here]` lists sessions. `maggi-cl sessions <id-prefix>` replays one turn by
  turn: each prompt, the tool calls it triggered, the files edited, and the reply.
- `maggi-cl stats` shows tools and their error rates, active projects, busiest days, recorded cost,
  and maggi-cl's own token savings.

### `maggi-cl run [flags] [--] <command>`: run with a token budget

```
$ maggi-cl run -- npm run build
[maggi-cl #1] exit 1 ✗ · 86ms · 3,010 lines → 9 shown (~37.1k → ~154 tokens) · maggi-cl log 1 --lines A:B | --grep PAT
> app@1.0.0 build
> vite build
transforming (1) src/components/Widget1.tsx
⋯ [lines 4–2398 · 2,395× "transforming (<*>) <*>"]
warning: "useMemo" is imported from external module "react" but never used in src/hooks/useThing.ts
⋯ [lines 2400–3002 · 603 lines: 599× "rendering chunks (<*>)...", 4× "transforming (<*>) <*>"]
rendering chunks (600)...
error during build:
TypeError: Cannot read properties of undefined (reading 'map')
    at buildRoutes (C:/code/app/src/router/routes.ts:42:17)
    … 3 library frames
✗ Build failed in 4.21s
```

- The command's exit code passes through (124 on `--timeout`, 127 if it could not start).
- Output that fits the budget is printed as-is, except that large repetitive runs are still
  collapsed.
- If a command runs longer than 15 s, one early line gives its log id, so a caller that times
  out can still recover the output.
- Flags: `--budget N` (default 2000 tokens), `--full`, `--timeout SEC`, `--cwd DIR`,
  `--shell auto|bash|sh|cmd|powershell|pwsh|none`.
- A single argument runs as a shell string. Several arguments are quoted for the chosen shell,
  round-trip tested through real cmd.exe, PowerShell 5.1, and Git Bash.

### `maggi-cl log [id|last]`: everything that was left out

`--grep PAT` and `--lines A:B` print numbered lines. `--errors` prints only error blocks.
`--head N` and `--tail N` do what you expect. `--list` lists recent runs with their token
savings. Logs keep the 300 most recent runs (up to 300 MB).

### `maggi-cl outline <file|dir>`: read only what you need

```
$ maggi-cl outline src/recall/fix.ts
src/recall/fix.ts · 125 lines · ~1.5k tokens to read in full · ts
    5–9    imports (5)
   11–18   export interface FixQuery
   20–26   export interface FixMatch
   28–33   export interface FixResult
   35–35   const CANDIDATE_LIMIT
   36–37   export const MIN_FIX_SIMILARITY
   38–39   const MIN_CONTAINMENT
   40–44   MAX_LINES_COMPARED, W_SIMILARITY, W_RANK, W_PROJECT, … (5)
   46–49   export function ftsOrQuery(terms)
   51–56   interface Candidate
   58–60   function squash(text)
   62–74   export function matchSimilarity(query, failureText, failure)
   76–98   function candidates(db, q, query, terms)
  100–109  function dedupe(list)
  111–125  export function findFixes(db, q)
```

- **Ranges** are 1-based and inclusive, and they include the doc comment or decorators above a
  declaration.
- **What it recognizes:**

  | Language | Structure shown |
  |---|---|
  | TS/JS/TSX/JSX | imports, functions and arrow consts with parameter names, classes → methods, interfaces/types/enums, `describe`/`test` trees |
  | Python | classes, defs, methods |
  | Markdown | heading sections |
  | CSS/SCSS | rules and `@media` |
  | JSON/YAML | keys (one nested level) |
  | HTML | ids and landmarks, with inline `<script>`/`<style>` outlined in place at their real line numbers |
  | Rust/Go/Java/C#/… | types and functions |

- **Budget.** Long outlines drop deep levels first, then end with an explicit
  `… +N more (lines A–B)`. `--depth N` and `--max N` adjust this.
- **Directories.** `maggi-cl outline <dir>` prints one line per file: lines and top-level names,
  with `*` marking exported names. It respects `.gitignore` and shows 100 files by default.

---

## How it works

**Indexing** (`src/transcripts`, `src/store`). Every `*.jsonl` under `<claude dir>/projects`
(main sessions, subagents, workflow agents) is parsed incrementally by byte offset into SQLite
(`~/.maggi-cl/index.db`, WAL, FTS5). Noise records (API request copies and attachments, which are
most of the bytes) are skipped by a prefix probe before `JSON.parse`. Tool calls are joined to
their results by `tool_use_id`, even across incremental runs. Concurrent maggi-cl processes
serialize per file (`BEGIN IMMEDIATE`, with the file's row re-read under the lock). The full
630 MB built in 2–4 s; a refresh with nothing new takes ~7 ms. The index is a derived cache
(safe to delete; `maggi-cl index --rebuild`). It also keeps sessions whose transcripts Claude Code
has since deleted (`cleanupPeriodDays`), so memory outlives the cleanup.

**Project attribution** (`src/core/paths.ts`). Most sessions start in the home directory, so
each tool call is attributed to a project from the paths it actually touched (`cd` targets, file
paths), normalized across `C:\x`, `/c/x`, `\\?\C:\x`, `\\?\UNC\…` and `~`:

- the enclosing git root, else the nearest build/agent marker, else the directory;
- linked git worktrees fold into their main repository;
- vanished `repo-feature` trees fold into the sibling repository;
- `node_modules` and build-output folders are never projects.

**Error digestion** (`src/recall/signature.ts`). Each failure gets a *headline*, its most
informative line. Compiler codes, failing-test markers and final traceback lines beat banners
and downstream symptoms, and earlier causes beat later effects. It also gets a *signature*:
the headline with paths, quoted strings, numbers and hashes masked, for clustering. Matching
uses the best of headline similarity, any-line similarity, and verbatim containment, with a
relevance floor.

**Recovery linking** (`src/recall/recovery.ts`). After a failure, maggi-cl walks forward to the
first success of the *same* action: the same normalized command, the same script with different
flags, the same file for edit tools, or a Write of the file a failed heredoc targeted. It keeps
the edits, installs, and Reads of the failed file in between. Checks (tests, lint, typecheck) and
probes (`--help`, read-only commands) are never counted as fixes.

**Distillation** (`src/distill`) is a pipeline:

1. **Normalize:** strip ANSI; resolve carriage-return progress bars, with overwritten errors kept
   on their own line.
2. **Classify:** error / warning / summary / info / noise. Passing tests that merely mention
   "error" are info.
3. **Error blocks:** tracebacks, stacks, rustc/tsc diagnostics, pytest sections; library frames
   folded.
4. **Templates:** Drain-style templates for repetitive lines.
5. **Select:** priority selection under the token budget, in original order, with gap markers.
   Lines are clipped to a quarter of the budget.

**Outline** (`src/outline`). There is no parser and no dependency. A masking lexer blanks
string, comment, regex, and template-literal contents (keeping `${…}` code, JSX `</`/`/>`, and
Rust lifetimes intact) while preserving every line and column. Structure is then read from the
masked text: brace depth, and block ends that account for parentheses and ASI. Indentation is
used for Python, and per-language rules for the rest.

**Déjà vu.** When a run fails, maggi-cl looks the error up in the *existing* index, without
refreshing or building it. It prints one line only for a resolved past match with at least 45%
similarity.

More detail, including the transcript format, lives in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## How it was verified

- **Tests:** 490 tests in 40 files: unit, integration, and end to end through real processes and
  real shells (cmd.exe, PowerShell 5.1, Git Bash quoting round-trips). Line coverage is ~97%,
  with strict TypeScript.
- **CI on Windows, macOS and Linux:** every push runs the typecheck, the full test suite, the
  standalone build, a smoke test of the executable and the plugin launcher, and shellcheck.
  The first cross-platform runs caught two races on a fresh index and a path-case bug; all
  fixed, the open race with a stress test (1 failure in 160 processes before, 0 in 600 after).
- **Installs:** after every release, a workflow installs it on Linux x64 and arm64, macOS and
  Windows exactly as described in [Get it](#get-it), including the plugin launcher without Bun.
- **Two independent reviews:** one adversarial (shell injection and quoting, concurrent indexers,
  budget-busting inputs, path traversal), one by using maggi-cl on real history and checking every
  "resolved" claim against the transcripts. All 22 evidenced findings were fixed with regression
  tests or documented as platform limits.
- **Real-data sweeps:**
  - 955 real files outlined: 15.7k nodes, 0 crashes, every range inside its file and parent;
  - all 791 JS/TS/TSX files of three real repositories mask to balanced braces;
  - 630 MB / 146 transcripts indexed.
- **Dogfooding:** within its first hour, `brief` exposed a stale line in the author's own memory
  index (a project noted as "not deployed" had been live for weeks). Building maggi-cl also
  reproduced its top two lessons several times.

## Privacy

maggi-cl only reads files Claude Code already wrote on your machine. It writes only under
`MAGGI_CL_HOME`, and it makes no network calls. (The install scripts and the plugin launcher
download the release binary from GitHub once; maggi-cl itself never connects anywhere.) The index
contains whatever your transcripts contain, so treat `~/.maggi-cl` with the same care as
`~/.claude`.

## Limitations

- **Platform.** CI tests every push on Windows, macOS and Linux. Day-to-day use so far has been
  on Windows 11 (Git Bash, PowerShell, cmd), so macOS and Linux shells have seen less real-world
  use; reports are welcome.
- **Exit codes.** On Windows, codes of 256 and above arrive modulo 256 (a Bun limitation).
- **Git Bash quoting.** MSYS halves a trailing backslash pair in arguments passed to native
  programs; use `--shell cmd` or `none` for those.
- **Deleted worktrees.** They leave no metadata, so they fold into their repository only under
  the `repo-feature` naming convention.
- **Heuristic outlines.** There is no full parser, by design. An unbalanced file degrades to wider
  ranges, never past the end of the file.
- **Scope of memory.** The memory half reads *Claude Code* transcripts. `run`, `log`, `distill`
  and `outline` work for any agent or person.

## FAQ

**Doesn't reading the brief just add more context?**
Yes, about 1k tokens when you call it, and about 281 per session when you don't. It replaces
reading roughly 78k tokens of docs and history to get oriented, and it carries what no file
has: the last ask, what failed, and what worked. `run` and `outline` *remove* tokens outright.
Use it when entering a repo, not mid-task.

**Why not inject the brief automatically with a session-start hook?**
Because most sessions don't need it, and an injected brief would cost every session ~1k tokens.
maggi-cl is pull-only.

**Why doesn't `outline` print the code of a function?**
Claude Code's Edit tool requires a real Read of the file first. Printing code through maggi-cl
would lead straight to "File has not been read yet", the most common recorded mistake. Outline,
then Read the range.

**Is the index safe to delete?**
Yes. It is rebuilt from the transcripts in seconds, but sessions whose transcripts Claude Code
has already cleaned up will be gone.

## Development

```sh
bun test                 # 490 tests: unit, integration, real processes and shells
bun test --coverage      # threshold: 80% lines/functions (bunfig.toml)
bunx tsc --noEmit        # strict TypeScript
bun run install-local    # rebuild the executable and reinstall it with the skill
```

Layout, contracts, and the observed transcript format are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

maggi-cl is released under the [MIT License](LICENSE). Copyright (c) 2026 Ajaypranav25.

| Part | License | What it means for you |
|---|---|---|
| maggi-cl's source code (this repository) | MIT | Use, modify, and share it; keep the copyright notice |
| Runtime npm dependencies | none | maggi-cl has no runtime npm dependencies |
| Bun runtime, embedded in the executable that `bun build --compile` produces (including the release binaries) | MIT, statically linking JavaScriptCore/WebKit (LGPL-2) and other libraries | Nothing extra to use it or build it yourself. Each release attaches the notices and Bun's license file. If you **redistribute a compiled binary** yourself, do the same and follow LGPL-2, as described in [Bun's LICENSE.md](https://github.com/oven-sh/bun/blob/main/LICENSE.md) |
| SQLite, via `bun:sqlite` (stores the index) | Public domain | Nothing required |
| TypeScript, `@types/bun`, `bun-types` (development only, never shipped) | Apache-2.0, MIT, MIT | Apply only to developing maggi-cl |

Details are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
