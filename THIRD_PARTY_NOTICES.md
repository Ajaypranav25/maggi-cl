# Third-party notices

engram's own source code is MIT-licensed (see [LICENSE](LICENSE)). It has **no runtime npm
dependencies**. This file lists everything else that is involved in building or running it,
and what each one means for you.

## Included in the compiled executable

`bun run install-local` (and `bun run build`) use `bun build --compile`, which embeds the **Bun
runtime** in the resulting `engram` / `engram.exe`. The prebuilt binaries attached to each
[GitHub release](https://github.com/Ajaypranav25/for_my_claude/releases) are built the same way
by the release workflow, with Bun 1.4.3. Every release also attaches this file, engram's
`LICENSE`, and `BUN-LICENSE.md` (Bun's own license file for that Bun version).

| Component | License | Notes |
|---|---|---|
| [Bun](https://github.com/oven-sh/bun) | MIT | Bun statically links **JavaScriptCore / WebKit**, licensed **LGPL-2**, plus other libraries under their own licenses. The full list and the LGPL-2 relinking instructions are in [Bun's LICENSE.md](https://github.com/oven-sh/bun/blob/main/LICENSE.md); the patched WebKit is at [oven-sh/webkit](https://github.com/oven-sh/webkit). |
| [SQLite](https://sqlite.org/copyright.html) (through `bun:sqlite`) | Public domain | Stores engram's local index. |

**If you redistribute a compiled engram binary** yourself, include these notices and Bun's
license file, and follow LGPL-2's requirements for JavaScriptCore as described there (the
corresponding source is the patched WebKit at oven-sh/webkit). Using engram, or building it for
yourself, requires nothing extra.

## Development only (never shipped)

Installed by `bun install` for type checking and editor support. They are not bundled into the
executable.

| Package | License |
|---|---|
| [`typescript`](https://github.com/microsoft/TypeScript) | Apache-2.0 |
| [`@types/bun`](https://github.com/DefinitelyTyped/DefinitelyTyped) | MIT |
| [`bun-types`](https://github.com/oven-sh/bun) (dependency of `@types/bun`) | MIT |

## Data

engram reads transcript files that Claude Code writes on your own machine. It ships no data and
sends nothing anywhere.
