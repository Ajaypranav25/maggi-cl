# maggi-cl — architecture

maggi-cl is an exocortex for a coding agent (Claude Code). Two halves:

- **Memory** — mine `~/.claude/projects/**/*.jsonl` (the agent's own session
  transcripts) into a local SQLite index, then answer: *what happened in this
  repo before* (`brief`), *what fixed this error last time* (`fix`), *which
  mistakes do I keep making* (`lessons`), plus `search`, `sessions`, `stats`.
- **Output** — `maggi-cl run -- <cmd>` runs a command, prints a token-budgeted
  distillation (errors with context, summaries, head/tail, templated noise),
  and keeps the full normalized log for `maggi-cl log <id> --grep/--lines`.

Principles: zero runtime dependencies (Bun + `bun:sqlite`), local-only (no
network, ever), never crash on weird input (transcripts are an internal,
evolving format), output written for an agent reader (dense, stable ids, line
numbers you can follow up on), and Windows-first path handling.

## Layout and ownership

```
src/cli.ts                 dispatcher (main loop)
src/commands/registry.ts   command list (main loop)
src/core/                  shared: io, args, paths, commands, text (main loop; frozen contracts)
src/distill/               LANE A — distillation engine (types.ts is the contract)
src/runner/                LANE A — process runner + log store (types.ts is the contract)
src/commands/{run,log,distill}.ts   LANE A
src/transcripts/           LANE B — JSONL → events (types.ts is the contract)
src/store/indexer.ts       LANE B — incremental indexer (exported types are the contract)
src/store/{schema,db}.ts   contract (main loop)
src/commands/index-cmd.ts  LANE B
src/recall/                main loop — brief/fix/lessons/search/sessions/stats logic
src/commands/{brief,fix,lessons,search,sessions,stats}.ts   main loop
test/**                    mirrors src/**; shared helpers in test/helpers.ts
```

Files marked as a contract are not edited by lanes. If a lane truly needs a
contract change, it notes it in its final report instead of editing.

## Conventions

- TypeScript strict (`noUncheckedIndexedAccess` on). No `any`; narrow `unknown`.
- Prefer immutable data (`readonly`, fresh objects). Local mutation inside a
  function is fine when it is the clear implementation (buffers, accumulators).
- No `console.*` in `src/`. Commands write through the injected `IO`.
- Errors: commands return exit codes; library code throws `Error`s with
  messages fit for a user; `UsageError` for bad invocations.
- Tests: `bun test`, AAA, descriptive names, temp dirs via `test/helpers.ts`.
  Coverage threshold 80% lines/functions (bunfig.toml). `bunx tsc --noEmit` clean.
- Files ≲ 400 lines; split by responsibility.

## Transcript format (Claude Code 2.1.x, observed on this machine)

Files: `<claudeDir>/projects/<project-slug>/<sessionId>.jsonl` (main),
`.../<sessionId>/subagents/agent-<id>.jsonl` (subagents) and
`.../<sessionId>/subagents/workflows/<runId>/agent-<id>.jsonl` (workflow agents).
Subagent records carry the parent's `sessionId` plus their own `agentId`.
The project slug is useless for attribution (nearly every session starts in
the home dir); use `cwd` and touched paths instead.

Each line is one JSON record with a `type`. Relevant types:

| type | fields used | event |
|---|---|---|
| `user` | `message.content` (string, or blocks), `isMeta`, `toolUseResult`, common fields | prompt / result |
| `assistant` | `message.content` blocks: `text`, `tool_use{id,name,input}`, `thinking` (ignored) | text / call |
| `ai-title` | `aiTitle`, `sessionId` (no timestamp; repeats as it evolves — latest wins) | title(ai) |
| `custom-title` | `customTitle`, `sessionId` | title(custom) |
| `system` subtype `away_summary` | `content` (a recap of progress) | summary(away) |
| `summary` (legacy) | `summary`, `leafUuid` | summary(legacy) |
| `pr-link` | `prUrl`, `prNumber`, `prRepository`, `timestamp` | pr |
| `cost-state` | `totalCostUSD`, `totalLinesAdded`, `totalLinesRemoved`, `totalDuration` | cost |

Common fields on user/assistant/system records: `uuid`, `timestamp`, `cwd`,
`gitBranch`, `version`, `sessionId`, `agentId` (subagents), `isSidechain`.

Skip entirely (cheap prefix check before `JSON.parse`, these dominate bytes):
`api-request`, `api-request-blob`, `api-request-shape`, `attachment`, `mode`,
`permission-mode`, `atis-latch`, `bridge-session`, `session-owner`,
`isolation-latch`, `frame-link`, `artifact-*`, `file-history-*`,
`queue-operation`, `last-prompt`, `launched`, `started`, `result`, `failed`,
`tools-used`, `fork-context-ref`, `agent-name`. Unknown types → `[]`.

User prompts: string content, or `text` blocks in array content, when
`isMeta` is not true. Drop text that starts with `<task-notification>`,
`<local-command-caveat>`, `<local-command-stdout>`, `<system-reminder>`,
`[Request interrupted`, or `Caveat:`. `<command-name>/x</command-name>` +
`<command-args>y</command-args>` → prompt source `slash`, text `/x y`. In
subagent files (`LineContext.sidechainFile` or a record `agentId`) prompts are
source `task`. Image blocks are ignored. `<pasted_content ...>` stays (it is
what the user asked).

Tool results: `user` records whose content has `tool_result{tool_use_id,
content, is_error}` blocks. `content` is a string or an array of blocks; join
the `text` blocks with `\n`; strip `<system-reminder>…</system-reminder>`.
Status: `is_error` → `error`, except denials → `denied` (text starts with
"Permission for this action was denied", "The user doesn't want to proceed",
"The user doesn't want to take this action", or "[Request interrupted").
Shell tools (`Bash`, `PowerShell`): error text begins with `Exit code N` →
`exitCode` N; ok → 0. `toolUseResult` (sibling of `message`) is only trusted
when the record holds exactly one tool_result: use `interrupted` and
`persistedOutputPath`. Oversized outputs appear as `<persisted-output> Output
too large (36.2KB). Full output saved to: <path> Preview (first 2KB): ...`.

## Event → storage mapping (LANE B)

`files`: one row per transcript; `offset` = byte offset just past the last
complete line processed. Incremental: unchanged (size, mtime) → skip; size <
offset → delete the file's rows (calls, notes, fts by `file_id`; prs/sessions
are recomputed) and re-read from 0; otherwise read from `offset` in chunks
(≤ 8 MB), processing only complete lines (scan for byte 0x0A; never split a
UTF-8 sequence). `seq` = byte offset of the line start.

`calls` (one per tool_use; `INSERT OR IGNORE` on id):
- `target`: Bash/PowerShell → `input.command`; Read/Edit/Write/MultiEdit →
  normalized `input.file_path`; NotebookEdit → `notebook_path`; Grep/Glob →
  `input.pattern`; WebFetch → `url`; WebSearch → `query`; Agent/Task →
  `description`; Skill → `skill`; Workflow → `name` or `description`; anything
  else → compact JSON of input clipped to 300 chars.
- `input`: compact JSON of `input` with every string longer than 1500 chars
  clipped (`clip`), except Write `content`, clipped to 300.
- `project`: shell tools → `ProjectResolver.resolve(splitCdPrefix(cmd).dir,
  cwd) ?? resolve(cwd)`; file tools → `resolve(file_path, cwd)`; Grep/Glob →
  `resolve(input.path, cwd) ?? resolve(cwd)`; others → `resolve(cwd)`.
- results update the row by id: `status`, `exit_code`, `result`
  (error/denied: first 4000 chars; ok: `headTail(text, 400, 400)`), `result_ts`.

`notes` (`INSERT OR IGNORE` on `uuid`; a uuid can carry several text blocks —
suffix `#<n>` for the n-th extra block): prompt → kind `prompt`|`slash`|`task`
(full text clipped to 8000); assistant text → `text` (clipped to 4000); away
or legacy summary → `summary`. `project` = the project of the latest call in
the same (session, agent) stream, else `resolve(cwd)`.

`sessions`: upsert; `first_ts`/`last_ts` min/max; `cwd` first seen; `branch`
and `version` last seen; title precedence custom > ai (latest) > first human
prompt (`title_source` "custom" | "ai" | "prompt"); `first_prompt` = first
human prompt (clipped 300); cost fields from the latest cost event. After each
run, recompute for touched sessions: `n_prompts` (kind prompt|slash), `n_calls`,
`n_errors` (status error), `n_agents` (distinct non-null agent_id), and
`project` = most frequent non-null call project that is not the home dir.

`prs`: `INSERT OR REPLACE` on (session_id, url).

`fts` docs (`ref` = `c:<callId>` or `n:<noteId>`; carry session_id, project,
ts, file_id): Bash/PowerShell call → kind `command`, text = command; Edit/
Write/MultiEdit/NotebookEdit call → kind `edit`, text = path + `\n` +
first 400 chars of new_string/content (MultiEdit: joined new_strings); error
result → kind `error`, text = `${tool} ${target}\n${first 2000 chars of error}`;
WebFetch/WebSearch/Agent/Task/Skill/Workflow → kind `call`, text = target;
every note → kind = note kind, text = note text.

Performance target: full rebuild of ~625 MB / 140 files in well under 30 s;
a no-change update in < 300 ms. Wrap each file's writes in one transaction.

## Distill (LANE A)

`distill(raw, opts) → { text, stats }`, pure and deterministic.

1. **Normalize** (`normalize.ts`): CRLF → LF; per line, resolve carriage
   returns for a reader (the last `\r` segment with visible text wins — a
   terminal-faithful merge would turn `Downloading x\rDone` into `Doneloading x`),
   apply backspaces, strip ANSI (CSI/OSC/ESC), drop other control chars except
   tab, trim trailing whitespace. Line numbers below refer to these lines.
2. **Classify** (`classify.ts`) each line: `error` | `warning` | `summary` |
   `info` | `noise`. Error cues: `error`/`Error`/`ERROR` as a word (not "0
   errors", "errors: 0", "no errors", "error-free"), `ERR!`, `FAIL`/`FAILED`/
   `FAILURE`, `✗ ✕ × ❌`, `panic`, `Traceback (most recent call last)`,
   `^\s*\w+(Error|Exception)\b`, pytest `^E\s{2,}`, `error[E\d+]`, `error
   TS\d+`, `: error:`, `fatal:`, `Segmentation fault`, `command not found`, `No
   such file or directory`, `Cannot find`, `undefined reference`, `Uncaught`,
   `exit code [1-9]`. Warning cues: `warn`/`warning`/`WARN`/`⚠`/`deprecated`.
   Summary cues: `\d+ (passed|failed|passing|failing|pending|skipped|tests?|
   errors?|warnings?|problems?)`, `Tests?:`, `Test Suites:`, `^(ok|FAIL|PASS)\s`,
   `Ran \d+ tests?`, pytest `=====` banners, `Done in`, `Finished`, `Compiled`,
   `Build (succeeded|failed)`, `✓ built in`. Noise cues: progress bars and
   spinner remnants, `Downloading`/`Fetching`/`Resolving`/`Collecting`/
   `Requirement already satisfied`/`Compiling <crate> v`, `npm http`, blank lines.
3. **Blocks** (`blocks.ts`): group context around errors — Python tracebacks
   (header → exception line), JS/Java stacks (error line + `^\s+at ` frames),
   rustc diagnostics (`error[...]` until blank line), tsc (`file(l,c): error
   TS…` + indented continuation), pytest failure sections (`___ name ___` to
   next header/banner), generic (error line + up to 8 more-indented lines).
   With `foldLibraryFrames`, runs of frames in `node_modules`, `site-packages`,
   `dist-packages`, `<frozen`, `node:internal`, `internal/`, `/rustc/`,
   `.cargo/registry`, `java.base/` collapse to `… N library frames`.
4. **Templates** (`templates.ts`, Drain-like): mask digits/hex/paths/URLs/
   quoted strings, bucket by (token count, first token), merge lines whose
   positional token similarity ≥ 0.6 into a template where differing tokens
   become `<*>`. Templates with ≥ `minClusterSize` members (outside error
   blocks) render as one line: `⋯ 412× "Downloading <*> (<*> kB)"`. Consecutive
   identical lines collapse to `line  (×N)`.
5. **Select** (`select.ts`) under `budgetTokens` (estimate with
   `core/text.estimateTokens`): if the normalized text (after dup collapsing)
   fits, return it as-is with `passthrough: true`. Otherwise fill by priority:
   error blocks (all if they fit; else first-K + last-K blocks plus a count of
   omitted ones; blocks longer than `maxBlockLines` keep head + tail), then
   summary lines, last `tailLines`, first `headLines`, warnings (deduped via
   templates), template summaries, then remaining info lines nearest to errors.
   Render in original order; each gap becomes one marker line:
   `⋯ [lines 40–211 · 172 lines: 98× "Compiling <*> v<*>", 40× "Downloading <*>", +34 more]`.
6. Acceptance: never exceed the budget by more than one block's head; never
   reorder; every shown error keeps its block context; deterministic; 100k
   lines in < 1 s; error lines never vanish without being counted in a marker.

## Runner and log store (LANE A)

`maggi-cl run [--budget N] [--full] [--shell S] [--timeout SEC] [--cwd DIR] [--] <cmd...>`

- One positional → a shell string (operators allowed); several → argv to quote
  for the chosen shell and join. Leading maggi-cl flags stop at the first
  positional (`stopAtFirstPositional`).
- Shell `auto`: inside Git Bash (`MSYSTEM` set) → `bash -c` using
  `Bun.which("bash")` but never `System32`/`WindowsApps` (WSL) bash; other
  Windows → `cmd.exe /d /s /c`; POSIX → `/bin/sh -c`. Explicit `bash|sh|cmd|
  powershell|pwsh|none` (`none` = spawn argv directly).
- Child env adds, when unset: `NO_COLOR=1`, `FORCE_COLOR=0`,
  `PYTHONIOENCODING=utf-8`, `PYTHONUNBUFFERED=1`.
- Stream stdout+stderr (merged in arrival order, line-buffered per stream),
  normalize each complete line, append to the log file as it arrives (a killed
  run still leaves a usable log). Decode UTF-8 with replacement.
- `--timeout`: kill the process tree (`taskkill /T /F /PID` on Windows,
  process-group SIGKILL elsewhere), exit 124. Spawn failure → message, 127.
- Print a header then the body:
  `[maggi-cl #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown · maggi-cl log 12 --lines A:B | --grep PAT`
  (the follow-up hint only when lines were elided; `exit 0 ✓` on success). Exit
  with the child's code.

Log store: `<maggiClHome>/logs/<id>.log` (normalized lines) + `<id>.json`
(`RunRecord`). Ids are increasing integers; claim one by creating the json with
the `wx` flag and retrying on EEXIST. Retention after each run: keep at most
300 runs and 300 MB (delete oldest first).

`maggi-cl log [id|last] [--list] [--grep RE] [--lines A:B] [--head N] [--tail N]
[--errors] [--budget N]`: default prints the header plus a re-distillation at
`--budget`; `--grep` (case-insensitive; invalid regex → literal) and `--lines`
print `  412│ text` numbered lines; `--errors` prints error/warning blocks
only; `--list` prints recent runs (`#12  exit 1  3.2s  2026-11-29 18:40
bun test  · C:/gitrepos/x`).

`maggi-cl distill [file] [--budget N]`: distill a file or stdin.

## Outline (`src/outline`)

`maggi-cl outline <file|dir>` returns structure with exact 1-based inclusive line ranges, so an
agent can Read `offset=start, limit=end-start+1` instead of paging with `sed -n`/`grep -n`.
Zero dependencies, so no parser: a **masking lexer** (`mask.ts`) blanks string, comment,
regex and template-literal contents (keeping `${…}` code, preserving every column and line
break), and structure is read from the masked text:

- `scan.ts`: brace depth per line; `blockEnd` finds where a declaration ends — the first `{`
  outside parens/brackets opens the body (so `f(a: { x: T }): R {` is handled), else `;`, ASI
  (line not ending/next line not starting with a continuation token), or the enclosing block
  closing.
- `js.ts` (TS/JS/TSX/JSX): imports run, functions and arrow consts with parameter names,
  classes → members, interfaces/types/enums/namespaces, describe/test trees, grouped one-line
  consts; ranges include the doc comment/decorators above. Lexer rules learned from real code:
  a `/` after `<` or before `>` is JSX (`</p>`, `{x} />`), never a regex.
- `python.ts` (indentation; lines starting inside a multi-line string never start statements),
  `markdown.ts` (sections, fences skipped), `css.ts` (rules, nesting at-rules, SCSS),
  `data.ts` (JSON/JSONC keys ending where their value ends; YAML keys), `html.ts` (ids,
  landmarks, inline `<script>`/`<style>` outlined in place with document line numbers),
  `clike.ts` (Rust/Go/Java/C#/… types and keyword functions).
- `index.ts` budgets output (default 150 rows): deep levels are dropped first, then the tail is
  truncated with an explicit `… +N more (lines A–B)`. Ranges are clamped to the file length.
- `dir.ts`: one line per file (git-aware via `git ls-files`), top-level names, `*` = exported.

Validated on 955 real files (15.7k nodes, 0 crashes, ranges within files and parents) and on all
791 JS/TS/TSX files of three real repos masking to balanced braces.

## Integration-time decisions (main loop)

- **Worktrees fold into their main repo.** A `.git` *file* reading
  `gitdir: <repo>/.git/worktrees/<name>` attributes the worktree to `<repo>`
  (`ProjectResolver.mainWorktree`). Submodules (`.git/modules/…`) stay separate.
  Deleted worktrees leave no metadata, so they remain separate projects.
- **Compaction recaps are summaries, not prompts.** A user message starting
  "This session is being continued from a previous conversation" becomes a
  `summary` event with source `compact`, so `brief`'s "last ask" is a real ask.
- **Resolution claims are conservative.** A later call "resolves" a failure only
  when it is the same action: same normalized command (and, for heredocs and
  `-c/-e` inline scripts, a body with ≥ 0.4 word-set Jaccard similarity), or
  the same file for edit tools. Family-level matches ("worked around") are
  never made for generic plumbing (`cat`, `sed`, `mkdir`, …) or inline-script
  families. The recovery pattern prefers the most explanatory action: a Read
  of the failed file, then an edit, then a command.
- **Déjà vu** (`src/recall/deja.ts`): on a failing `maggi-cl run` (not a timeout
  or spawn failure), look up the error in the *existing* index without
  refreshing (past fixes are already there; never build an index inside
  `run`), and print one line only for a resolved match with signature
  similarity ≥ 0.45. `MAGGI_CL_NO_DEJA=1` disables it.
- **Token accounting (0.3).** `RunRecord.shownBytes` (optional, so older logs stay valid) is
  written by `LogStore.annotate()` after distillation: the size of everything `maggi-cl run`
  printed. Run headers show `(~raw → ~shown tokens)`, `log --list` a per-run column, and
  `maggi-cl stats` the cumulative savings over the retained runs. Outline headers state the
  full-read cost. One ratio everywhere: `core/text.tokensForChars` (chars ÷ 3.5).
- **Long runs announce their log id.** `RunDeps.onStart` hands the id over before the command
  starts; after 15 s (`MAGGI_CL_STILL_RUNNING_MS`) one line says where the output is, so a caller
  that times out can recover it. Quick runs print nothing extra.
- **Replays and maps are budgeted.** `sessions <id>` shows the first 2 and the last turns
  (default 12, `--turns`) with a marker for the middle; `outline <dir>` lists 100 files by
  default; an outline whose top level is a single wrapper (a document's `# Title`) counts depth
  below it.
- **Never drop rows for vanished transcripts.** Claude Code deletes old
  transcripts (`cleanupPeriodDays`); the index keeps them, so memory outlives
  the cleanup. Rows are only replaced when a file is truncated or rewritten.
- **Schema setup is race-free (0.4).** `openDb` checks the schema version without a lock, and
  only when it differs repeats the check inside `BEGIN IMMEDIATE` before dropping and recreating
  tables. Several maggi-cl processes opening a fresh index at once (an agent firing `brief` and
  `search` in parallel) therefore create it exactly once; before 0.4 a late process could drop
  tables another was already filling. Found by the first Windows CI run.
- **Drive-letter paths are Windows paths on every host.** `normPath` upper-cases a drive letter
  and `pathKey` compares `X:/…` paths case-insensitively regardless of the OS reading them, so a
  Windows transcript indexed on macOS or Linux still links `c:\app\a.ts` with `C:/app/a.ts`.
  POSIX paths stay case-sensitive.
- **Opening never fails on a lock SQLite refuses to wait for (0.4.1).** Switching a brand-new
  database to WAL needs an exclusive lock, and when several processes race for it SQLite may
  answer BUSY at once instead of invoking the busy handler (waiting could deadlock). `openDb`
  therefore switches only when `PRAGMA journal_mode` is not already `wal` (WAL persists in the
  file) and runs the open sequence under `withBusyRetry` (jittered backoff, 10 s budget).

## Distribution (0.4)

One version string lives in `package.json`, `src/version.ts` and `.claude-plugin/plugin.json`;
`test/release.test.ts` fails if they drift or if `CHANGELOG.md` lacks a section for it.

- **Release** (`.github/workflows/release.yml`, on a `vX.Y.Z` tag that must equal
  `package.json`): `bun build --compile` per target on a native runner (Linux x64/arm64, macOS
  arm64/x64 with an ad-hoc `codesign`, Windows x64), smoke-tested where the runner can execute
  it, packaged as `.gz` (POSIX) or `.zip` (Windows, holding `maggi-cl.exe`), then published with
  `SHA256SUMS`, `LICENSE`, `THIRD_PARTY_NOTICES.md` and Bun's `LICENSE.md` as `BUN-LICENSE.md`.
- **Installers**: `install.sh` (macOS, Linux, Git Bash; `--version`, `--dir`, `--to`,
  `--no-skill`, `--quiet`) and `install.ps1` (Windows PowerShell; options via `MAGGI_CL_*`
  environment variables because `irm | iex` cannot pass parameters). Both verify the asset
  against `SHA256SUMS` before installing, install the skill from the matching tag, and use
  `%USERPROFILE%` as home on Windows, like maggi-cl itself (Git Bash's `$HOME` can differ).
- **Claude Code plugin**: the repository root is both the marketplace
  (`.claude-plugin/marketplace.json`, name `ajaypranav25`, plugin source `./`) and the plugin
  (`.claude-plugin/plugin.json`; skills auto-discovered under `skills/`). Plugin `bin/` is on the
  Bash tool's PATH, so `bin/maggi-cl` is the entry point: a cached prebuilt binary for this version
  (`$MAGGI_CL_HOME/bin/maggi-cl-<version>`), else `bun src/cli.ts` (no install step: zero runtime
  dependencies), else a one-time `install.sh --to <cache>` download.
- **skills.sh**: `npx skills add Ajaypranav25/maggi-cl` copies `skills/maggi-cl/SKILL.md`; its
  "First use" section tells the agent to check `maggi-cl --version` and, with the user's consent,
  run an installer.
- **Installer invariants (0.4.2)**, kept by both scripts: verify the asset against `SHA256SUMS`;
  run the new binary (`--version`) before touching an existing install; never leave the target
  missing (POSIX: stage `.maggi-cl-new-<pid>` beside it and `rename` over it, which is atomic and
  safe while an old maggi-cl runs; Windows: move a running `maggi-cl.exe` aside to `.old`, since it
  cannot be overwritten). `install.sh` keeps its body in `main()`, called on the last line, so a
  truncated `curl | sh` runs nothing; `install.ps1` keeps its body in one `& { }` block, so
  `irm | iex` leaves no preferences, variables or functions in the caller's session. Workflow
  actions are pinned to commit SHAs (the tag stays as a comment) because the build jobs produce
  the shipped binaries.
