import { describe, expect, test } from "bun:test";
import { digestError, distinctiveTerms, normalizeSignature, signatureSimilarity } from "../../src/recall/signature";
import { NOT_READ, TS2307 } from "./fixture";

describe("digestError", () => {
  test("prefers a compiler error code over the exit line and records the exit code", () => {
    const d = digestError(TS2307);
    expect(d.exitCode).toBe(2);
    expect(d.headline).toContain("error TS2307");
    expect(d.signature).toContain("TS2307");
    expect(d.signature).not.toContain("lexer.js");
  });
  test("picks the final exception line of a Python traceback", () => {
    const text = [
      "Exit code 1",
      "Traceback (most recent call last):",
      '  File "C:\\x\\a.py", line 6, in <module>',
      "    print(p.extract_text())",
      "    ~~~~~^^^^^^^^^^^^",
      '  File "C:\\Python313\\Lib\\encodings\\cp1252.py", line 19, in encode',
      "UnicodeEncodeError: 'charmap' codec can't encode character '\\u2192' in position 12",
    ].join("\n");
    const d = digestError(text);
    expect(d.headline.startsWith("UnicodeEncodeError:")).toBe(true);
    expect(d.signature).toBe("UnicodeEncodeError: '<q>' codec can't encode character '<q>' in position <n>");
  });
  test("skips runner banners and passing tests; prettier warnings beat them", () => {
    const text = [
      "Exit code 1",
      " RUN  v5.0.5 C:/gitrepos/app",
      " ✓ src/core/recorder.test.ts > record > an error at the limit is an error 6ms",
      " Tests  154 passed (154)",
      "[warn] src/a.ts",
      "[warn] Code style issues found in the above file. Run Prettier with --write to fix.",
    ].join("\n");
    expect(digestError(text).headline).toBe("[warn] src/a.ts");
  });
  test("an early failing test beats a later helper-script error", () => {
    const text = [
      " × queries of each kind, limits, and forks 12ms",
      " Tests  1 failed | 2959 passed | 1 skipped (2961)",
      "node:internal/fs/utils:351",
      "Error: ENOENT: no such file or directory, open 'C:\\app\\coverage\\coverage-final.json'",
    ].join("\n");
    expect(digestError(text).headline).toBe("× queries of each kind, limits, and forks 12ms");
  });
  test("outside a traceback, the first strong error wins over a later exception", () => {
    const text = ["Error: Invalid JSON (400)", "    at x (y.js:1:1)", "SyntaxError: Unexpected token u in JSON at position 0"].join("\n");
    expect(digestError(text).headline).toBe("Error: Invalid JSON (400)");
  });
  test("strips tool_use_error tags", () => {
    expect(digestError(NOT_READ).headline).toBe("File has not been read yet. Read it first before writing to it.");
  });
  test("exit-only failures get a stable synthetic headline", () => {
    expect(digestError("Exit code 1").headline).toBe("exit code 1, no output");
    expect(digestError("").headline).toBe("(no error text)");
  });
  test("falls back to the first meaningful line", () => {
    expect(digestError("Exit code 3\nsomething odd happened\nmore").headline).toBe("something odd happened");
  });
});

describe("normalizeSignature", () => {
  test("masks paths, urls, quotes, ids and numbers but keeps error codes", () => {
    const s = normalizeSignature(
      `C:\\repo\\src\\a.ts(12,5): error TS2345: Argument of type "x" at https://x.dev/y id 3fa875fc 0x1F line 7`,
    );
    expect(s).toBe(`<path>(<n>,<n>): error TS2345: Argument of type "<q>" at <url> id <hex> <hex> line <n>`);
  });
});

describe("distinctiveTerms", () => {
  test("ranks codes and quoted identifiers first and drops path segments", () => {
    const terms = distinctiveTerms(TS2307);
    expect(terms[0]).toBe("ts2307");
    expect(terms).toContain("lexer");
    expect(terms).not.toContain("gitrepos");
    expect(terms.length).toBeLessThanOrEqual(10);
  });
  test("ignores stop words and bare numbers", () => {
    expect(distinctiveTerms("the error 123 and the")).toEqual([]);
  });
});

describe("signatureSimilarity", () => {
  test("is 1 for identical, 0 for disjoint or empty", () => {
    expect(signatureSimilarity("cannot find module '<q>'", "cannot find module '<q>'")).toBe(1);
    expect(signatureSimilarity("alpha beta", "gamma delta")).toBe(0);
    expect(signatureSimilarity("", "x y")).toBe(0);
  });
});
