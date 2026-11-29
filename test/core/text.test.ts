import { describe, expect, test } from "bun:test";
import {
  clip,
  estimateTokens,
  fmtAge,
  fmtCount,
  fmtDay,
  fmtDuration,
  headTail,
  indent,
  oneLine,
  plural,
  shortId,
  stripAnsi,
  stripSystemReminders,
} from "../../src/core/text";

describe("text helpers", () => {
  test("stripAnsi removes CSI, OSC and short escapes", () => {
    expect(stripAnsi("\x1b[31merror\x1b[0m: \x1b]0;title\x07x\x1bM")).toBe("error: x");
  });
  test("estimateTokens is a conservative ceiling", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcdefg")).toBe(2);
  });
  test("clip and oneLine", () => {
    expect(clip("hello", 10)).toBe("hello");
    expect(clip("hello world", 6)).toBe("hello…");
    expect(clip("x", 0)).toBe("");
    expect(oneLine("  a\n\n b\tc  ", 4)).toBe("a b…");
  });
  test("headTail elides only when worthwhile", () => {
    expect(headTail("short", 2, 2)).toBe("short");
    const long = "a".repeat(50) + "b".repeat(100) + "c".repeat(50);
    const out = headTail(long, 50, 50);
    expect(out.startsWith("a".repeat(50))).toBe(true);
    expect(out.endsWith("c".repeat(50))).toBe(true);
    expect(out).toContain("[100 chars elided]");
  });
  test("stripSystemReminders removes injected blocks", () => {
    expect(stripSystemReminders("ok\n<system-reminder>\nnoise\n</system-reminder>\n")).toBe("ok");
  });
  test("formatting helpers", () => {
    expect(fmtCount(1234567)).toBe("1,234,567");
    expect(plural(1, "file")).toBe("1 file");
    expect(plural(3, "match", "matches")).toBe("3 matches");
    expect(fmtDay("2026-11-29T10:00:00Z")).toBe("2026-11-29");
    expect(fmtDay(null)).toBe("----------");
    expect(shortId("0123456789abcdef")).toBe("01234567");
    expect(indent("a\nb", "  ")).toBe("  a\n  b");
  });
  test("fmtDuration covers each scale", () => {
    expect(fmtDuration(420)).toBe("420ms");
    expect(fmtDuration(3200)).toBe("3.2s");
    expect(fmtDuration(252_000)).toBe("4m12s");
    expect(fmtDuration(7_380_000)).toBe("2h03m");
    expect(fmtDuration(-1)).toBe("?");
  });
  test("fmtAge buckets", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(fmtAge("2026-11-29T01:00:00Z", now)).toBe("today");
    expect(fmtAge("2026-11-26T12:00:00Z", now)).toBe("3d ago");
    expect(fmtAge("2026-11-01T12:00:00Z", now)).toBe("4w ago");
    expect(fmtAge("2026-07-01T12:00:00Z", now)).toBe("5mo ago");
    expect(fmtAge("2024-01-01T12:00:00Z", now)).toBe("2y ago");
    expect(fmtAge("garbage", now)).toBe("?");
    expect(fmtAge(null, now)).toBe("?");
  });
});
