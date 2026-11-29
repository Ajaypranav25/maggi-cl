import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli";
import { outlineDir, renderDir } from "../../src/outline/dir";
import { fitRows, label, languageOf, normalizeSource, outlineFile, outlineSource, renderOutline } from "../../src/outline/index";
import { node } from "../../src/outline/types";
import { makeTempDir, memoryIO, type TempDir } from "../helpers";

let tmp: TempDir;

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-outline-");
  mkdirSync(join(tmp.path, "src", "deep"), { recursive: true });
  mkdirSync(join(tmp.path, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(tmp.path, "src", "a.ts"), "export function alpha() {\n  return 1;\n}\nfunction beta() {}\n");
  writeFileSync(join(tmp.path, "src", "deep", "b.py"), "def gamma():\n    pass\n");
  writeFileSync(join(tmp.path, "README.md"), "﻿# Title\r\n\r\n## Usage\r\ntext\r\n");
  writeFileSync(join(tmp.path, "notes.bin"), "\u0000\u0001");
  writeFileSync(join(tmp.path, "node_modules", "dep", "index.js"), "export function hidden() {}\n");
});

afterAll(() => {
  tmp.cleanup();
});

describe("dispatch and normalization", () => {
  test("languageOf maps extensions, including multi-dialect ones", () => {
    expect(["a.tsx", "b.mjs", "c.py", "d.mdx", "e.scss", "f.jsonc", "g.yml", "h.vue", "i.rs", "j.txt", "Makefile"].map(languageOf)).toEqual([
      "ts", "js", "python", "markdown", "css", "json", "yaml", "html", "clike", null, null,
    ]);
  });
  test("BOM and CRLF are normalized without shifting line numbers", () => {
    const o = outlineFile(join(tmp.path, "README.md"));
    expect(o.lines).toBe(4);
    expect(o.nodes.map((n) => [n.name, n.start, n.end])).toEqual([["# Title", 1, 4]]);
    expect(normalizeSource("﻿a\r\nb\rc")).toBe("a\nb\nc");
    expect(outlineSource("x", "clike")).toEqual([]);
  });
});

describe("rendering under a budget", () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    node("class", `C${i}`, i * 10 + 1, i * 10 + 9, [node("method", `m${i}()`, i * 10 + 2, i * 10 + 3)]),
  );
  test("drops deep levels before truncating", () => {
    expect(fitRows(many, 3, 60)).toHaveLength(60);
    expect(fitRows(many, 3, 40).every((r) => r.level === 0)).toBe(true);
  });
  test("truncates the top level with an explicit summary row", () => {
    const rows = fitRows(many, 1, 10);
    expect(rows).toHaveLength(10);
    expect(rows[9]?.node.name).toBe("… +21 more (lines 91–299)");
  });
  test("labels read like code", () => {
    expect(label(node("function", "f(a)", 1, 2, [], true))).toBe("export function f(a)");
    expect(label(node("method", "m()", 1, 2))).toBe("m()");
    expect(label(node("heading", "## X", 1, 2))).toBe("## X");
    expect(label(node("def", "g(x)", 1, 2))).toBe("def g(x)");
  });
  test("a lone root (a doc's single # title) does not use up a depth level", () => {
    const doc = node("heading", "# Title", 1, 50, [node("heading", "## A", 3, 20), node("heading", "## B", 21, 50)]);
    const text = renderOutline({ path: "d.md", language: "markdown", lines: 50, tokens: 500, nodes: [doc] }, { maxDepth: 1, maxRows: 10 });
    expect(text.split("\n").slice(1).map((l) => l.trim().replace(/\s+/g, " "))).toEqual(["1–50 # Title", "3–20 ## A", "21–50 ## B"]);
  });
  test("renderOutline shows a header, aligned ranges, and honest empty states", () => {
    const text = renderOutline(
      { path: "a.ts", language: "ts", lines: 120, tokens: 1450, nodes: [node("function", "f()", 5, 12, [], true)] },
      { maxDepth: 3, maxRows: 10 },
    );
    expect(text).toBe("a.ts · 120 lines · ~1.4k tokens to read in full · ts\n    5–12   export function f()");
    expect(renderOutline({ path: "x.txt", language: null, lines: 3, tokens: 9, nodes: [] }, { maxDepth: 3, maxRows: 10 })).toContain("no outliner");
    expect(renderOutline({ path: "e.ts", language: "ts", lines: 0, tokens: 0, nodes: [] }, { maxDepth: 3, maxRows: 10 })).toContain("no structure found");
  });
});

describe("directory outlines", () => {
  test("list supported files with top-level names, skipping node_modules and binaries", () => {
    const result = outlineDir(tmp.path, { maxFiles: 50 });
    expect(result.entries.map((e) => e.path)).toEqual(["README.md", "src/a.ts", "src/deep/b.py"]);
    expect(result.entries[1]?.names).toEqual(["alpha*", "beta"]);
    const text = renderDir("proj", result);
    expect(text.split("\n")[0]).toMatch(/^proj · 3 files · 10 lines · ~\d+ tokens to read all {2}\(\* = exported\)$/);
    expect(text).toContain("src/a.ts");
  });
  test("caps the file count and says how many were left out", () => {
    const result = outlineDir(tmp.path, { maxFiles: 1 });
    expect(result.skipped).toBe(2);
    expect(renderDir("proj", result)).toContain("… +2 more files");
  });
});

describe("maggi-cl outline", () => {
  const run = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
    const io = memoryIO({ cwd: tmp.path });
    const code = await runCli(["outline", ...args], io);
    return { code, out: io.text(), err: io.stderr.join("\n") };
  };
  test("outlines files and directories given relative to the cwd", async () => {
    const r = await run(["src/a.ts", "src"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/src\/a\.ts · 4 lines · ~\d+ tokens to read in full · ts/);
    expect(r.out).toContain("export function alpha()");
    expect(r.out).toContain("src · 2 files");
  });
  test("json, missing paths, and bad flags", async () => {
    const json = await run(["src/a.ts", "--json"]);
    expect(JSON.parse(json.out).nodes[0].name).toBe("alpha()");
    const missing = await run(["nope.ts"]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("no such file or directory: nope.ts");
    expect((await run([])).code).toBe(2);
    expect((await run(["src/a.ts", "--depth", "0"])).code).toBe(2);
    const both = await run(["src", "README.md", "--json"]);
    expect(JSON.parse(both.out)).toHaveLength(2);
  });
});
