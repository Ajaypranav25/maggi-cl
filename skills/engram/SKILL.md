---
name: engram
description: Episodic memory and output distillation built from this machine's own Claude Code sessions. Use when (re)entering a repo — `engram brief` shows the open thread, commands that worked, recurring failures, hot files; when a command fails with an error you may have hit before — `engram fix "<error line>"` shows what fixed it last time; before running commands with long output such as test suites, builds, installs or linters — `engram run -- <cmd>` prints a token-budgeted digest and keeps the full log; to recall past prompts, decisions, commands or edits — `engram search`, `engram sessions`; and `engram lessons` for recurring mistakes with their usual recovery.
---

# engram — use your own history

engram indexes every Claude Code transcript on this machine (`~/.claude/projects`) into a local
SQLite index (`~/.engram/index.db`, refreshed automatically before each query, typically < 0.3 s)
and keeps `engram run` logs in `~/.engram/logs`. Nothing leaves the machine.

## When to reach for it

| moment | command |
|---|---|
| starting or resuming work in a repo | `engram brief` (cwd's project) · `engram brief <name-or-path>` |
| a command failed | `engram fix "<most specific error line>"` · `<cmd> 2>&1 \| engram fix` |
| about to run tests / builds / installs / linters | `engram run -- <cmd>` (exit code passes through) |
| the digest elided something you need | `engram log last --grep PAT` · `--lines A:B` · `--errors` · `--tail 50` |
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
- **run**: header `[engram #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown`. Gap markers
  `⋯ [lines 40–211 · …]` name exactly what was elided; fetch with `engram log 12 --lines 40:211`.
  Small outputs pass through unchanged.

## Notes

- A project is the enclosing git root, else the nearest dir with a build/agent marker
  (package.json, pyproject.toml, Cargo.toml, CLAUDE.md, …). Names match by fragment: `engram brief hindsight`.
- Memory commands accept `--days N`, `--json`, `--stale` (skip the refresh).
- The index keeps sessions even after Claude Code deletes old transcripts (cleanupPeriodDays).
- Source: `C:/gitrepos/for_my_claude` (TypeScript on Bun, zero runtime deps). Rebuild and reinstall
  with `bun run install-local`; architecture in `docs/ARCHITECTURE.md`.
