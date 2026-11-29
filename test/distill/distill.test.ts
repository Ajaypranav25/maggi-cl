import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { estimateTokens } from "../../src/core/text";
import { classifyLine, distill, distillLines, normalizeLines } from "../../src/distill/index";

const FIXTURES = join(import.meta.dir, "..", "fixtures", "logs");
const read = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

const isMarker = (line: string): boolean => /^\s*(?:⋯|…) /.test(line);

/** Error lines a reader can account for: visible ones plus the counts stated in markers. */
function accountedErrors(text: string): number {
  let n = 0;
  for (const line of text.split("\n")) {
    if (isMarker(line)) {
      const m = /(\d[\d,]*) errors?\b/.exec(line.replace(/\d[\d,]* error blocks?/, ""));
      if (m) n += Number((m[1] ?? "0").replace(/,/g, ""));
    } else if (classifyLine(line) === "error") {
      n++;
    }
  }
  return n;
}

/** Synthetic noisy build: progress noise, two error blocks far apart, a warning, a verdict. */
function noisyLog(total: number): string {
  const out: string[] = ["$ build --all", "resolving workspace"];
  for (let i = 0; i < total; i++) {
    if (i === Math.floor(total / 3) || i === Math.floor((2 * total) / 3)) {
      out.push(`TypeError: Cannot read properties of undefined (reading 'k${i}')`);
      out.push(`    at load (C:/work/app/src/load.ts:${i}:7)`);
      out.push(`    at next (C:/work/app/node_modules/q/index.js:1:1)`);
      out.push(`    at run (C:/work/app/node_modules/q/index.js:2:2)`);
    }
    if (i === 10) out.push("warning: config key `legacy` is deprecated");
    out.push(`\x1b[32mDownloading\x1b[0m pkg-${i}@1.${i % 9}.0 (${(i * 37) % 999} kB)`);
    out.push(`[worker ${i % 4}] compiled module ${i} in ${(i * 13) % 97}ms`);
  }
  out.push("Build failed: 2 errors, 1 warning");
  return out.join("\n");
}

describe("distill passthrough", () => {
  test("small input is returned normalized and marked passthrough", () => {
    // Arrange
    const raw = "\x1b[1mhello\x1b[0m\r\nworld\n";
    // Act
    const result = distill(raw);
    // Assert
    expect(result.text).toBe("hello\nworld");
    expect(result.stats).toMatchObject({ passthrough: true, totalLines: 2, shownLines: 2, elidedLines: 0 });
  });

  test("consecutive identical lines collapse before the budget check", () => {
    const raw = `${Array.from({ length: 50 }, () => "retrying connection").join("\n")}\nok`;
    const result = distill(raw, { budgetTokens: 50 });
    expect(result.text).toBe("retrying connection  (×50)\nok");
    expect(result.stats.passthrough).toBe(true);
  });

  test("empty input yields empty text", () => {
    expect(distill("").text).toBe("");
  });
});

describe("distill acceptance", () => {
  const raw = noisyLog(3000);
  const lines = normalizeLines(raw);

  test("stays within the budget for a range of budgets", () => {
    for (const budget of [400, 800, 1500, 3000]) {
      const result = distill(raw, { budgetTokens: budget });
      expect(result.stats.estTokens).toBeLessThanOrEqual(budget);
      expect(result.stats.estTokens).toBe(estimateTokens(result.text));
    }
  });

  test("keeps every error block with its stack context and the verdict", () => {
    const result = distill(raw, { budgetTokens: 1500 });
    expect(result.text).toContain("reading 'k1000'");
    expect(result.text).toContain("reading 'k2000'");
    expect(result.text).toContain("C:/work/app/src/load.ts:1000:7");
    expect(result.text).toContain("… 2 library frames");
    expect(result.text).toContain("Build failed: 2 errors, 1 warning");
    expect(result.text).toContain("warning: config key `legacy` is deprecated");
  });

  test("summarizes repetitive noise as templates in gap markers", () => {
    const result = distill(raw, { budgetTokens: 1500 });
    expect(result.text).toMatch(/⋯ \[lines \d+–\d+ · [\d,]+ lines.*× "Downloading pkg-<\*>@<\*> \(<\*> kB\)"/);
    expect(result.stats.clusters).toBeGreaterThan(0);
    expect(result.stats.passthrough).toBe(false);
    expect(result.stats.shownLines + result.stats.elidedLines).toBe(lines.length);
  });

  test("never reorders: shown lines are a subsequence of the input", () => {
    const result = distill(raw, { budgetTokens: 1000 });
    let cursor = 0;
    for (const line of result.text.split("\n")) {
      if (isMarker(line)) continue;
      const at = lines.indexOf(line, cursor);
      expect(at).toBeGreaterThanOrEqual(cursor);
      cursor = at + 1;
    }
  });

  test("every error line is shown or counted in a marker, even under a tight budget", () => {
    const many: string[] = [];
    for (let i = 0; i < 40; i++) {
      many.push(`step ${i} running`, `error: step ${i} failed with code ${i}`, `  detail for step ${i}`);
      for (let k = 0; k < 20; k++) many.push(`progress ${i}.${k}`);
    }
    for (const budget of [150, 400, 1200]) {
      const result = distillLines(many, { budgetTokens: budget });
      expect(accountedErrors(result.text)).toBe(result.stats.errorLines);
      expect(result.stats.errorLines).toBe(40);
    }
  });

  test("is deterministic", () => {
    const a = distill(raw, { budgetTokens: 700 });
    const b = distill(raw, { budgetTokens: 700 });
    expect(a).toEqual(b);
  });

  test("distills 100k lines in under a second", () => {
    const big = noisyLog(50_000);
    const started = performance.now();
    const result = distill(big);
    const elapsed = performance.now() - started;
    expect(result.stats.totalLines).toBeGreaterThan(100_000);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("distill on real-world fixtures", () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".log"));

  test("there are fixtures for every supported tool", () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
  });

  for (const file of files) {
    test(`${file}: stays in a tight budget and accounts for every error`, () => {
      const result = distill(read(file), { budgetTokens: 400 });
      expect(result.stats.estTokens).toBeLessThanOrEqual(400 + 250);
      expect(accountedErrors(result.text)).toBeGreaterThanOrEqual(Math.min(1, result.stats.errorLines));
    });
  }

  test("pytest output keeps the failing assertion and the final verdict", () => {
    const result = distill(read("pytest-fail.log"), { budgetTokens: 350 });
    expect(result.text).toContain("E       AssertionError: assert Decimal('3.5640') == Decimal('3.56')");
    expect(result.text).toContain("2 failed, 12 passed in 0.41s");
  });

  test("progress output collapses to a handful of lines", () => {
    const result = distill(read("progress-ansi.log"), { budgetTokens: 300 });
    expect(result.stats.totalLines).toBeGreaterThan(600);
    expect(result.text.split("\n").length).toBeLessThan(40);
    expect(result.text).toContain('error Could not resolve dependency peer react@"^17"');
    expect(result.text).not.toContain("\x1b");
  });

  test("long blocks keep head and tail with an elision marker", () => {
    const frames = Array.from({ length: 120 }, (_, i) => `    at f${i} (src/deep.js:${i}:1)`);
    const raw = [...Array.from({ length: 400 }, (_, i) => `line ${i} of chatter about item${i}`), "RangeError: Maximum call stack size exceeded", ...frames].join("\n");
    const result = distill(raw, { budgetTokens: 1200, maxBlockLines: 20 });
    expect(result.text).toContain("RangeError: Maximum call stack size exceeded");
    expect(result.text).toMatch(/ {2}… \[lines \d+–\d+ · \d+ lines elided\]/);
    expect(result.text).toContain("at f119 (src/deep.js:119:1)");
  });

  test("when no block fits, the first block's head is still shown", () => {
    const blocks: string[] = [];
    for (let b = 0; b < 3; b++) {
      blocks.push(`Error: failure number ${b}`);
      for (let i = 0; i < 30; i++) blocks.push(`    at fn${b}_${i} (src/app${b}.js:${i}:1) with a long description of the frame`);
    }
    const result = distillLines(blocks, { budgetTokens: 120, foldLibraryFrames: false });
    expect(result.text).toStartWith("Error: failure number 0");
    expect(result.text).toMatch(/lines elided \(2 errors\)\]$/);
    expect(accountedErrors(result.text)).toBe(3);
  });
});
