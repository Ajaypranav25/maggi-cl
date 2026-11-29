---
name: maggi-cl
description: Episodic memory and output distillation built from this machine's own Claude Code sessions. Use when (re)entering a repo — `maggi-cl brief` shows the open thread, commands that worked, recurring failures, hot files; when a command fails with an error you may have hit before — `maggi-cl fix "<error line>"` shows what fixed it last time; before running commands with long output such as test suites, builds, installs or linters — `maggi-cl run -- <cmd>` prints a token-budgeted digest and keeps the full log; before reading a large or unfamiliar file — `maggi-cl outline <file|dir>` gives its structure with exact line ranges to Read only what you need; to recall past prompts, decisions, commands or edits — `maggi-cl search`, `maggi-cl sessions`; and `maggi-cl lessons` for recurring mistakes with their usual recovery.
---

# maggi-cl — use your own history

maggi-cl indexes every Claude Code transcript on this machine (`~/.claude/projects`) into a local
SQLite index (`~/.maggi-cl/index.db`, refreshed automatically before each query, typically < 0.3 s)
and keeps `maggi-cl run` logs in `~/.maggi-cl/logs`. Nothing leaves the machine. The memory commands
read Claude Code transcripts; `run`, `log` and `outline` work in any agent.

## First use: is the CLI installed?

Run `maggi-cl --version`. If the command is missing, ask the user before installing it, then run
one of these and use the full path it prints if `maggi-cl` is not on PATH yet:

- macOS, Linux, Git Bash: `curl -fsSL https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.sh | sh`
- Windows PowerShell: `irm https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.ps1 | iex`

Both download a prebuilt binary from the GitHub release and verify its SHA-256 checksum. The
Claude Code plugin (`/plugin install maggi-cl --marketplace Ajaypranav25/maggi-cl`) needs
neither: it puts `maggi-cl` on the Bash tool's PATH.

## When to reach for it

| moment | command |
|---|---|
| starting or resuming work in a repo | `maggi-cl brief` (cwd's project) · `maggi-cl brief <name-or-path>` |
| a command failed | `maggi-cl fix "<most specific error line>"` · `<cmd> 2>&1 \| maggi-cl fix` |
| about to run tests / builds / installs / linters | `maggi-cl run -- <cmd>` (exit code passes through) |
| the digest elided something you need | `maggi-cl log last --grep PAT` · `--lines A:B` · `--errors` · `--tail 50` |
| about to read a big or unfamiliar file | `maggi-cl outline <file>` → Read with `offset=start`, `limit=end-start+1` |
| getting a map of a directory | `maggi-cl outline <dir>` (one line per file: size + top-level names, `*` = exported) |
| "what did we do about X?" | `maggi-cl search X [--here] [--kind commands,errors,edits,prompts,replies]` |
| what happened in an earlier session | `maggi-cl sessions [--here]` → `maggi-cl sessions <id-prefix>` |
| before a long task, or after a frustrating one | `maggi-cl lessons [--here] [--days 30]` |

## Reading the output

- **brief → open thread**: the last ask and last reply of the previous session in this project.
  Use it to pick up where you left off after compaction or in a fresh session.
- **brief → commands that worked here**: build/test/run commands with ✓/✗ counts — prefer these
  over guessing from package.json.
- **fix**: `✓ resolved` = the same action later succeeded; "changes in between" are the likely fix
  (edits show as `…context[old → new]context…`). `~ worked around` = a similar command succeeded
  instead. Failures from the live session are excluded (`--include-current` to include them).
- **lessons**: clusters of failed tool calls by normalized error, with how often you recovered,
  the usual recovery pattern, and a curated hint where the remedy is known.
- **run**: header `[maggi-cl #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown (~11.8k → ~640 tokens)`.
  Gap markers `⋯ [lines 40–211 · …]` name exactly what was elided; fetch with
  `maggi-cl log 12 --lines 40:211`. Small outputs pass through unchanged (a tiny command gains a
  ~12-token header, so skip maggi-cl for `git status`-sized output). Runs longer than 15 s print an
  early `still running … maggi-cl log 12` line, so a timed-out call can still be recovered.
- **cost awareness**: every outline header says what a full read would cost; `maggi-cl stats` ends
  with cumulative run savings. Typical outputs: brief ~0.4–1k tokens, fix ~0.2–0.8k, lessons ~1k.

- **outline**: `start–end  label` rows; ranges are 1-based, inclusive, and include the doc comment
  above a declaration. Covers TS/JS/TSX (functions, classes → methods, types, describe/test),
  Python, Markdown sections, CSS rules, JSON/YAML keys, HTML (ids, landmarks, inline
  `<script>`/`<style>` outlined in place) and other brace languages. Long outlines drop deep levels
  first, then say `… +N more (lines A–B)`.

## Notes

- A project is the enclosing git root, else the nearest dir with a build/agent marker
  (package.json, pyproject.toml, Cargo.toml, CLAUDE.md, …). Names match by fragment: `maggi-cl brief hindsight`.
- Memory commands accept `--days N`, `--json`, `--stale` (skip the refresh).
- The index keeps sessions even after Claude Code deletes old transcripts (cleanupPeriodDays).
- Source, docs and issues: https://github.com/Ajaypranav25/maggi-cl (MIT; TypeScript on Bun,
  zero runtime dependencies).
