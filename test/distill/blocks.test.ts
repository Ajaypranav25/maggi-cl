import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findBlocks, findErrorBlocks, foldLibraryFrames } from "../../src/distill/blocks";
import { classifyLine } from "../../src/distill/classify";
import { normalizeLines } from "../../src/distill/normalize";

const FIXTURES = join(import.meta.dir, "..", "fixtures", "logs");
const fixture = (name: string): string[] => normalizeLines(readFileSync(join(FIXTURES, name), "utf8"));

describe("findErrorBlocks", () => {
  test("a python traceback spans header to exception, following chained exceptions", () => {
    // Arrange
    const lines = fixture("python-traceback.log");
    // Act
    const blocks = findErrorBlocks(lines);
    // Assert
    expect(blocks).toEqual([{ start: 0, end: lines.length - 1 }]);
    expect(lines[lines.length - 1]).toBe("RuntimeError: config missing port");
  });

  test("a node error keeps the location, code, caret, and every stack frame", () => {
    const lines = fixture("node-stack.log");
    const blocks = findErrorBlocks(lines);
    expect(blocks).toHaveLength(1);
    const block = blocks[0];
    expect(lines[block?.start ?? -1]).toBe("C:\\work\\api\\src\\db\\orders.js:58");
    expect(lines[block?.end ?? -1]).toContain("auth.js:22:5");
  });

  test("rustc diagnostics run from error[...] to the next blank line", () => {
    const lines = fixture("rustc-errors.log");
    const first = findErrorBlocks(lines)[0];
    expect(first?.start).toBe(0);
    expect(lines[first?.end ?? 0]).toBe("  |");
    expect(lines[(first?.end ?? 0) + 1]).toBe("");
  });

  test("pytest failure sections are separate blocks from header to the next header", () => {
    const lines = fixture("pytest-fail.log");
    const blocks = findErrorBlocks(lines);
    const headers = blocks.map((b) => lines[b.start] ?? "").filter((l) => l.startsWith("___"));
    expect(headers).toHaveLength(2);
    expect(headers[0]).toContain("test_cart_total_with_tax");
  });

  test("bun test errors pull in the code excerpt above them", () => {
    const lines = fixture("bun-test-fail.log");
    const first = findErrorBlocks(lines)[0];
    expect(lines[first?.start ?? 0]).toStartWith("1 | import");
  });

  test("tsc errors become one merged block of adjacent lines", () => {
    const lines = fixture("tsc-errors.log");
    expect(findErrorBlocks(lines)).toEqual([{ start: 0, end: 2 }]);
  });

  test("warnings only open blocks when asked", () => {
    const lines = fixture("cargo-build.log");
    const sev = lines.map(classifyLine);
    const withWarnings = findBlocks(lines, sev, { includeWarnings: true });
    const errorsOnly = findBlocks(lines, sev, { includeWarnings: false });
    expect(withWarnings.length).toBeGreaterThan(errorsOnly.length);
    expect(lines[withWarnings[0]?.start ?? 0]).toStartWith("warning: unused variable");
  });

  test("returns nothing for clean output", () => {
    expect(findErrorBlocks(["compiling", "done", ""])).toEqual([]);
  });
});

describe("foldLibraryFrames", () => {
  test("collapses runs of node_modules and runtime frames", () => {
    const lines = fixture("node-stack.log");
    const block = findErrorBlocks(lines)[0];
    const rendered = foldLibraryFrames(lines, block?.start ?? 0, block?.end ?? 0);
    const folds = rendered.filter((r) => r.index === -1);
    expect(folds).toHaveLength(1);
    expect(folds[0]?.text.trim()).toBe("… 8 library frames");
    expect(rendered.some((r) => r.text.includes("listOrders"))).toBe(true);
  });

  test("python site-packages frames fold together with their code lines", () => {
    const lines = [
      "Traceback (most recent call last):",
      '  File "C:\\app\\main.py", line 3, in <module>',
      "    run()",
      '  File "C:\\py\\Lib\\site-packages\\click\\core.py", line 1, in __call__',
      "    return self.main()",
      '  File "C:\\py\\Lib\\site-packages\\click\\core.py", line 2, in main',
      "    rv = self.invoke(ctx)",
      "ValueError: bad",
    ];
    const rendered = foldLibraryFrames(lines, 0, lines.length - 1).map((r) => r.text);
    expect(rendered).toEqual([...lines.slice(0, 3), "  … 2 library frames", lines[7] ?? ""]);
  });

  test("a single library frame is left as is", () => {
    const lines = ["Error: x", "    at a (node_modules/x.js:1:1)", "    at b (src/b.js:1:1)"];
    expect(foldLibraryFrames(lines, 0, 2).map((r) => r.text)).toEqual(lines);
  });
});
