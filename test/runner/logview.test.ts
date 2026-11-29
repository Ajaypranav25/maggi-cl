import { describe, expect, test } from "bun:test";
import { UsageError } from "../../src/core/io";
import { listRow, localStamp, logHeader, runHeader } from "../../src/runner/format";
import { grepPattern, MAX_GREP_MATCHES, parseLineRange, renderErrorBlocks, renderGrep, renderRange } from "../../src/runner/logview";
import type { RunRecord } from "../../src/runner/types";

const rec: RunRecord = {
  id: 12,
  command: "bun test",
  cwd: "C:/gitrepos/x",
  shell: "bash",
  startedAt: "2026-11-29T18:40:00.000Z",
  durationMs: 3200,
  exitCode: 1,
  lines: 1204,
  bytes: 9000,
  timedOut: false,
};

describe("format", () => {
  test("run header shows the follow-up hint only when lines were elided", () => {
    expect(runHeader(rec, 38)).toBe("[maggi-cl #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown · maggi-cl log 12 --lines A:B | --grep PAT");
    expect(runHeader(rec, 38, 2240)).toBe(
      "[maggi-cl #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown (~2.6k → ~640 tokens) · maggi-cl log 12 --lines A:B | --grep PAT",
    );
    expect(runHeader({ ...rec, exitCode: 0 }, null)).toBe("[maggi-cl #12] exit 0 ✓ · 3.2s · 1,204 lines");
    expect(runHeader({ ...rec, exitCode: 124, timedOut: true }, 1204)).toContain("exit 124 ✗ (timed out)");
  });

  test("list rows and log headers carry id, exit, duration, time, command, and cwd", () => {
    const row = listRow(rec, 2);
    expect(row).toMatch(/^#12 {2}exit 1 +3\.2s {2} {16} {2}2026-11-\d\d \d\d:\d\d {2}bun test {2}· C:\/gitrepos\/x$/);
    expect(listRow({ ...rec, shownBytes: 700 }, 2)).toContain("~2.6k→200 tok");
    expect(logHeader(rec)).toMatch(/^\[maggi-cl #12\] bun test · exit 1 ✗ · 3\.2s · 1,204 lines · 2026-/);
    expect(localStamp("garbage")).toBe("----------------");
  });
});

describe("parseLineRange", () => {
  test("accepts A:B, A:, :B, A-B, and A", () => {
    expect(parseLineRange("3:5", 10)).toEqual({ start: 2, end: 4 });
    expect(parseLineRange("8:", 10)).toEqual({ start: 7, end: 9 });
    expect(parseLineRange(":2", 10)).toEqual({ start: 0, end: 1 });
    expect(parseLineRange("2-3", 10)).toEqual({ start: 1, end: 2 });
    expect(parseLineRange("4", 10)).toEqual({ start: 3, end: 3 });
    expect(parseLineRange("5:99", 10)).toEqual({ start: 4, end: 9 });
  });

  test("rejects malformed and reversed ranges", () => {
    expect(() => parseLineRange("x", 10)).toThrow(UsageError);
    expect(() => parseLineRange(":", 10)).toThrow(UsageError);
    expect(() => parseLineRange("5:2", 10)).toThrow(UsageError);
    expect(() => parseLineRange("0:2", 10)).toThrow(UsageError);
  });
});

describe("views", () => {
  const lines = ["alpha", "Beta line", "gamma", "error: broken thing", "  detail of the error", "delta"];

  test("renderRange numbers lines right-aligned", () => {
    expect(renderRange(lines, { start: 1, end: 2 })).toEqual(["    2│ Beta line", "    3│ gamma"]);
  });

  test("renderGrep is case-insensitive and reports no matches", () => {
    expect(renderGrep(lines, "beta", { start: 0, end: 5 })).toEqual(["    2│ Beta line"]);
    expect(renderGrep(lines, "zzz", { start: 0, end: 5 })).toEqual(["(no lines match /zzz/i)"]);
  });

  test("an invalid regex is matched literally", () => {
    expect(grepPattern("a(b").test("xa(by")).toBe(true);
    expect(renderGrep(["f(x", "g"], "f(", { start: 0, end: 1 })).toEqual(["    1│ f(x"]);
  });

  test("grep output is capped", () => {
    const many = Array.from({ length: MAX_GREP_MATCHES + 5 }, (_, i) => `hit ${i}`);
    const out = renderGrep(many, "hit", { start: 0, end: many.length - 1 });
    expect(out).toHaveLength(MAX_GREP_MATCHES + 1);
    expect(out.at(-1)).toContain("5 more matches");
  });

  test("renderErrorBlocks prints blocks with context, or says there are none", () => {
    expect(renderErrorBlocks(lines, 1000)).toEqual(["    4│ error: broken thing", "    5│   detail of the error"]);
    expect(renderErrorBlocks(["fine", "ok"], 1000)).toEqual(["(no error or warning blocks)"]);
  });

  test("renderErrorBlocks separates blocks and stops at the budget", () => {
    const many = Array.from({ length: 30 }, (_, i) => [`error: failure ${i} with a long explanatory message`, "ok"]).flat();
    const out = renderErrorBlocks(many, 40);
    expect(out).toContain("     ⋯");
    expect(out.at(-1)).toMatch(/^… \d+ more blocks \(raise --budget or use --lines A:B\)$/);
  });
});
