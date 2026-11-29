import { describe, expect, test } from "bun:test";
import { normalizeLine, normalizeLines } from "../../src/distill/normalize";

describe("normalizeLine", () => {
  test("strips ANSI color codes and trailing whitespace", () => {
    // Arrange
    const raw = "\x1b[31merror\x1b[0m: boom   ";
    // Act
    const line = normalizeLine(raw);
    // Assert
    expect(line).toBe("error: boom");
  });

  test("resolves carriage returns for a reader: the last visible segment wins", () => {
    expect(normalizeLine("[==   ] 40%\r[=====] 100%")).toBe("[=====] 100%");
    expect(normalizeLine("Downloading big-package\rDone")).toBe("Done");
    expect(normalizeLine("step 3/3 done\r\x1b[K\r")).toBe("step 3/3 done");
  });

  test("an erase-line sequence after a carriage return clears the old content", () => {
    expect(normalizeLine("Downloading big-package\r\x1b[2KDone")).toBe("Done");
  });

  test("ignores a trailing carriage return (CRLF remnants)", () => {
    expect(normalizeLine("hello\r")).toBe("hello");
  });

  test("applies backspaces and drops other control characters but keeps tabs", () => {
    expect(normalizeLine("abc\b\bX\x07\tend")).toBe("aX\tend");
  });

  test("removes OSC hyperlink sequences", () => {
    expect(normalizeLine("\x1b]8;;https://x.dev\x07link\x1b]8;;\x07 text")).toBe("link text");
  });
});

describe("normalizeLines", () => {
  test("splits CRLF and LF and drops the final empty line", () => {
    expect(normalizeLines("a\r\nb\nc\n")).toEqual(["a", "b", "c"]);
  });

  test("returns an empty array for empty input and keeps inner blank lines", () => {
    expect(normalizeLines("")).toEqual([]);
    expect(normalizeLines("a\n\nb")).toEqual(["a", "", "b"]);
  });
});
