# Changelog

All notable changes to engram. Versions follow [semantic versioning](https://semver.org/);
before 1.0, a minor version may change command output.

## 0.4.0 (2026-11-29)

Distribution: engram now installs in one step, with or without Bun.

- **Claude Code plugin.** `/plugin install engram --marketplace Ajaypranav25/for_my_claude`
  installs the skill and puts `engram` on the Bash tool's PATH. The launcher runs a cached
  prebuilt binary, else Bun from source, else downloads this version's binary once.
- **Prebuilt binaries** for Linux (x64, arm64), macOS (Apple Silicon, Intel) and Windows (x64)
  on every release, with `SHA256SUMS` and license notices.
- **One-line installers**: `install.sh` (macOS, Linux, Git Bash) and `install.ps1` (Windows
  PowerShell) download the binary, verify its checksum, and install the skill.
- **skills.sh**: `npx skills add Ajaypranav25/for_my_claude` installs the skill into Claude Code,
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
  the cost of a full read, `engram stats` totals the savings of recent runs.
- `run` prints an early `still running … engram log N` notice after 15 s, so a timed-out call
  can still be recovered.
- `sessions <id>` replays are budgeted (12 turns by default) with an elision marker.
- Copy-paste install prompt, MIT license and third-party notices; Windows clones in deep
  folders no longer fail with "Filename too long".

## 0.2.0 (2026-11-29)

- `engram outline <file|dir>`: structure with exact 1-based line ranges for TypeScript and
  JavaScript (TSX/JSX included), Python, Markdown, CSS/SCSS, JSON/YAML, HTML (inline scripts
  and styles outlined in place) and other brace languages; directory maps from `git ls-files`.

## 0.1.0 (2026-11-29)

- Memory from Claude Code transcripts: `brief`, `fix`, `lessons`, `search`, `sessions`,
  `stats`, with incremental indexing into local SQLite (FTS5).
- Context economy for command output: `run` (token-budgeted digest, full log kept), `log`
  (`--grep`, `--lines`, `--errors`, `--tail`) and `distill`.
- Déjà vu: a failing `run` shows what fixed the same error before.
