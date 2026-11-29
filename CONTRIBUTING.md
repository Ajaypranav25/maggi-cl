# Contributing

Issues and pull requests are welcome. Bug reports are most useful with the command you ran,
what you expected, and what maggi-cl printed (`maggi-cl log <id>` keeps the full output of any
`maggi-cl run`). Please remove anything private from transcripts or logs before you paste them.

## Setup

Requires [Bun](https://bun.sh) 1.2 or newer.

```sh
git clone -c core.longpaths=true https://github.com/Ajaypranav25/maggi-cl && cd maggi-cl
bun install              # dev dependencies only: typescript, @types/bun
bun test                 # the full suite, including real-shell round trips
bunx tsc --noEmit        # strict TypeScript
bun src/cli.ts --help    # run from source without building
```

CI runs the same checks, plus a standalone build, a smoke test and shellcheck, on Windows,
macOS and Linux for every push and pull request.

## Conventions

- **Zero runtime dependencies.** maggi-cl ships as one executable; `bun:sqlite` and the standard
  library cover everything. Development-only packages are fine.
- **Tests first** for behavior changes (`bun test`, Arrange-Act-Assert, descriptive names), and
  keep coverage above the threshold in `bunfig.toml` (80% lines and functions).
- **Token budgets are a feature.** Anything an agent reads should state its cost and stay small
  by default; say what was left out and how to get it.
- **Pull, never push.** maggi-cl adds nothing to a session unless the agent asks.
- Commit messages follow `type: summary` (`feat`, `fix`, `docs`, `test`, `ci`, `chore`, …).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the layout, the transcript format and
  the decisions behind the heuristics; update it when you change one.

## Releasing

1. Bump the version in `package.json`, `src/version.ts` and `.claude-plugin/plugin.json`
   (`test/release.test.ts` checks that they agree), and add a `## X.Y.Z (date)` section to
   `CHANGELOG.md`.
2. Push to `main` and wait for CI.
3. Tag and push as soon as CI passes: `git tag vX.Y.Z && git push origin vX.Y.Z`. The release
   workflow builds the binaries for every platform and publishes them with checksums and license
   notices; the changelog section becomes the release notes. Until that release exists, plugin
   users without Bun cannot download the binary for the version on `main`, so keep the gap short.
4. After the release, the `install` workflow installs it on every platform as the README
   describes; check that it passed.
