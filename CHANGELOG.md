# Changelog

All notable changes to maggi-cl. Versions follow [semantic versioning](https://semver.org/);
before 1.0, a minor version may change command output.

## 0.5.0 (2026-11-30)

**Renamed from engram to maggi-cl**, to stop being confused with an unrelated memory tool for
coding agents that already uses the name engram. Everything that carried the name changed:

- The command is `maggi-cl` (`maggi-cl brief`, `maggi-cl run -- <cmd>`, …), the plugin and the
  skill are `maggi-cl` (`/plugin install maggi-cl --marketplace Ajaypranav25/maggi-cl`), and the
  repository is `Ajaypranav25/maggi-cl` (old URLs redirect).
- Data moved from `~/.engram` to `~/.maggi-cl`, and environment variables from `ENGRAM_*` to
  `MAGGI_CL_*` (for example `MAGGI_CL_HOME`, `MAGGI_CL_NO_DEJA`). To keep run logs from an earlier
  version, move `~/.engram` to `~/.maggi-cl`; the index rebuilds itself either way.
- Release assets are `maggi-cl-<os>-<arch>.gz` and `maggi-cl-windows-x64.zip`.
- Commands wrapped as `engram run -- <cmd>` in older transcripts are still recognized, so their
  history stays attributed to the right command.

If you installed engram 0.4.x: uninstall it (`claude plugin uninstall engram@ajaypranav25`, or
delete the `engram` binary and `~/.claude/skills/engram`) and install maggi-cl.

## 0.4.2 (2026-11-30)

The repository was renamed (it is now `Ajaypranav25/maggi-cl`); every install command used the
new name. Installer and release hardening from a review of the 0.4 distribution code:

- `install.ps1` no longer changes your PowerShell session. `irm | iex` runs in your own scope,
  so its `$ErrorActionPreference = "Stop"` used to stay set afterwards (later commands in that
  terminal stopped on non-fatal errors). Everything now runs inside one script block.
- Both installers run the downloaded binary before replacing an existing one, so a binary that
  cannot run on the machine (for example on Alpine/musl) no longer overwrites a working install.
- `install.sh` runs its whole body from one function called on the last line, so a download cut
  short while piped into `sh` executes nothing. On macOS and Linux the new binary is staged next
  to the target and renamed into place, which replaces it atomically even while an older maggi-cl
  is running.
- The plugin launcher reports an unreadable version or a missing `HOME` clearly instead of
  failing inside `set -u`.
- Every GitHub Action in the workflows is pinned to a commit SHA, including `oven-sh/setup-bun`,
  which runs in the jobs that build the release binaries.
- The plugin manifest gains documentation, support and privacy links and an icon for Anthropic's
  plugin directory; `claude plugin validate --strict` reports nothing.

## 0.4.1 (2026-11-29)

- Several maggi-cl processes opening a brand-new index at once could fail with "database is
  locked": SQLite answers BUSY without waiting when switching a new database to WAL could
  deadlock. maggi-cl now switches only a new index (WAL mode persists in the file) and retries
  that step with backoff. Stress test, 8 to 10 processes per fresh index: 1 failure in 160
  processes before, 0 in 600 after.
- `install.ps1` no longer expands `%VARIABLES%` in your user PATH when it appends its
  directory (it edits the raw registry value and keeps it `REG_EXPAND_SZ`). New option:
  `MAGGI_CL_NO_PATH=1`.
- A new `install` workflow installs each release on Linux (x64, arm64), macOS and Windows the
  way the README describes, including the plugin launcher without Bun.

## 0.4.0 (2026-11-29)

Distribution: maggi-cl now installs in one step, with or without Bun.

- **Claude Code plugin.** `/plugin install maggi-cl --marketplace Ajaypranav25/maggi-cl`
  installs the skill and puts `maggi-cl` on the Bash tool's PATH. The launcher runs a cached
  prebuilt binary, else Bun from source, else downloads this version's binary once.
- **Prebuilt binaries** for Linux (x64, arm64), macOS (Apple Silicon, Intel) and Windows (x64)
  on every release, with `SHA256SUMS` and license notices.
- **One-line installers**: `install.sh` (macOS, Linux, Git Bash) and `install.ps1` (Windows
  PowerShell) download the binary, verify its checksum, and install the skill.
- **skills.sh**: `npx skills add Ajaypranav25/maggi-cl` installs the skill into Claude Code,
  Cursor, Codex and other agents; the skill now explains how to install the CLI it needs.
- **CI on Windows, macOS and Linux**: typecheck, tests, standalone build and smoke test.

Fixes:

- Concurrent first runs no longer race on schema creation: the schema check repeats under the
  write lock, so one process can't drop tables another is filling.
- Drive-letter paths compare case-insensitively on every host, so a Windows transcript read on
  macOS or Linux still links `c:\app\a.ts` to `C:/app/a.ts`.
- Test fixtures that `.gitignore` had excluded are now in the repo.

## 0.3.0 (2026-11-29)

- Token accounting everywhere: `run` headers show raw vs shown tokens, `outline` headers show
  the cost of a full read, `maggi-cl stats` totals the savings of recent runs.
- `run` prints an early `still running … maggi-cl log N` notice after 15 s, so a timed-out call
  can still be recovered.
- `sessions <id>` replays are budgeted (12 turns by default) with an elision marker.
- Copy-paste install prompt, MIT license and third-party notices; Windows clones in deep
  folders no longer fail with "Filename too long".

## 0.2.0 (2026-11-29)

- `maggi-cl outline <file|dir>`: structure with exact 1-based line ranges for TypeScript and
  JavaScript (TSX/JSX included), Python, Markdown, CSS/SCSS, JSON/YAML, HTML (inline scripts
  and styles outlined in place) and other brace languages; directory maps from `git ls-files`.

## 0.1.0 (2026-11-29)

- Memory from Claude Code transcripts: `brief`, `fix`, `lessons`, `search`, `sessions`,
  `stats`, with incremental indexing into local SQLite (FTS5).
- Context economy for command output: `run` (token-budgeted digest, full log kept), `log`
  (`--grep`, `--lines`, `--errors`, `--tail`) and `distill`.
- Déjà vu: a failing `run` shows what fixed the same error before.
