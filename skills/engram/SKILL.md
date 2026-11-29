---
name: engram
description: Episodic memory and output distillation built from this machine's own Claude Code sessions. Use when (re)entering a repo — `engram brief` shows the open thread, commands that worked, recurring failures, hot files; when a command fails with an error you may have hit before — `engram fix "<error line>"` shows what fixed it last time; before running commands with long output such as test suites, builds, installs or linters — `engram run -- <cmd>` prints a token-budgeted digest and keeps the full log; before reading a large or unfamiliar file — `engram outline <file|dir>` gives its structure with exact line ranges to Read only what you need; to recall past prompts, decisions, commands or edits — `engram search`, `engram sessions`; and `engram lessons` for recurring mistakes with their usual recovery.
---

# engram — use your own history

engram indexes every Claude Code transcript on this machine (`~/.claude/projects`) into a local
SQLite index (`~/.engram/index.db`, refreshed automatically before each query, typically < 0.3 s)
and keeps `engram run` logs in `~/.engram/logs`. Nothing leaves the machine. The memory commands
read Claude Code transcripts; `run`, `log` and `outline` work in any agent.

## First use: is the CLI installed?

Run `engram --version`. If the command is missing, ask the user before installing it, then run
one of these and use the full path it prints if `engram` is not on PATH yet:

- macOS, Linux, Git Bash: `curl -fsSL https://raw.githubusercontent.com/Ajaypranav25/for_my_claude/main/install.sh | sh`
- Windows PowerShell: `irm https://raw.githubusercontent.com/Ajaypranav25/for_my_claude/main/install.ps1 | iex`

Both download a prebuilt binary from the GitHub release and verify its SHA-256 checksum. The
Claude Code plugin (`/plugin install engram --marketplace Ajaypranav25/for_my_claude`) needs
neither: it puts `engram` on the Bash tool's PATH.

## When to reach for it

| moment | command |
|---|---|
| starting or resuming work in a repo | `engram brief` (cwd's project) · `engram brief <name-or-path>` |
| a command failed | `engram fix "<most specific error line>"` · `<cmd> 2>&1 \| engram fix` |
| about to run tests / builds / installs / linters | `engram run -- <cmd>` (exit code passes through) |
| the digest elided something you need | `engram log last --grep PAT` · `--lines A:B` · `--errors` · `--tail 50` |
| about to read a big or unfamiliar file | `engram outline <file>` → Read with `offset=start`, `limit=end-start+1` |
| getting a map of a directory | `engram outline <dir>` (one line per file: size + top-level names, `*` = exported) |
| "what did we do about X?" | `engram search X [--here] [--kind commands,errors,edits,prompts,replies]` |
| what happened in an earlier session | `engram sessions [--here]` → `engram sessions <id-prefix>` |
| before a long task, or after a frustrating one | `engram lessons [--here] [--days 30]` |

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
- **run**: header `[engram #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown (~11.8k → ~640 tokens)`.
  Gap markers `⋯ [lines 40–211 · …]` name exactly what was elided; fetch with
  `engram log 12 --lines 40:211`. Small outputs pass through unchanged (a tiny command gains a
  ~12-token header, so skip engram for `git status`-sized output). Runs longer than 15 s print an
  early `still running … engram log 12` line, so a timed-out call can still be recovered.
- **cost awareness**: every outline header says what a full read would cost; `engram stats` ends
  with cumulative run savings. Typical outputs: brief ~0.4–1k tokens, fix ~0.2–0.8k, lessons ~1k.

- **outline**: `start–end  label` rows; ranges are 1-based, inclusive, and include the doc comment
  above a declaration. Covers TS/JS/TSX (functions, classes → methods, types, describe/test),
  Python, Markdown sections, CSS rules, JSON/YAML keys, HTML (ids, landmarks, inline
  `<script>`/`<style>` outlined in place) and other brace languages. Long outlines drop deep levels
  first, then say `… +N more (lines A–B)`.

## Notes

- A project is the enclosing git root, else the nearest dir with a build/agent marker
  (package.json, pyproject.toml, Cargo.toml, CLAUDE.md, …). Names match by fragment: `engram brief hindsight`.
- Memory commands accept `--days N`, `--json`, `--stale` (skip the refresh).
- The index keeps sessions even after Claude Code deletes old transcripts (cleanupPeriodDays).
- Source, docs and issues: https://github.com/Ajaypranav25/for_my_claude (MIT; TypeScript on Bun,
  zero runtime dependencies).
