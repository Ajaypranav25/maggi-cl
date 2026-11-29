import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { endsLineAt, readCompleteLines } from "../../src/store/lines";
import { makeTempDir, type TempDir } from "../helpers";

let tmp: TempDir | null = null;
afterEach(() => {
  tmp?.cleanup();
  tmp = null;
});

function file(content: string | Buffer): string {
  tmp = makeTempDir();
  const p = join(tmp.path, "t.jsonl");
  writeFileSync(p, content);
  return p;
}

function collect(path: string, from: number, to: number, chunk: number): { lines: { seq: number; text: string }[]; end: number } {
  const lines: { seq: number; text: string }[] = [];
  const r = readCompleteLines(path, from, to, (buf, s, e, seq) => lines.push({ seq, text: buf.toString("utf8", s, e) }), chunk);
  return { lines, end: r.endOffset };
}

describe("readCompleteLines", () => {
  test("yields complete lines with byte offsets and leaves an unterminated tail", () => {
    // Arrange
    const content = "ab\n\ncd\nef";
    const p = file(content);
    // Act
    const { lines, end } = collect(p, 0, content.length, 1024);
    // Assert
    expect(lines).toEqual([
      { seq: 0, text: "ab" },
      { seq: 4, text: "cd" },
    ]);
    expect(end).toBe(7);
  });

  test("keeps multi-byte UTF-8 intact across tiny chunk boundaries", () => {
    const content = "héllo → wörld\n日本語テキスト\nok\n";
    const bytes = Buffer.from(content, "utf8");
    const p = file(bytes);
    const { lines, end } = collect(p, 0, bytes.length, 3);
    expect(lines.map((l) => l.text)).toEqual(["héllo → wörld", "日本語テキスト", "ok"]);
    expect(end).toBe(bytes.length);
    expect(lines[1]?.seq).toBe(Buffer.byteLength("héllo → wörld\n"));
  });

  test("resumes from a byte offset", () => {
    const content = "one\ntwo\nthree\n";
    const p = file(content);
    const { lines } = collect(p, 4, content.length, 2);
    expect(lines).toEqual([
      { seq: 4, text: "two" },
      { seq: 8, text: "three" },
    ]);
  });

  test("reads nothing when from equals to", () => {
    const p = file("x\n");
    expect(collect(p, 2, 2, 8)).toEqual({ lines: [], end: 2 });
  });
});

describe("endsLineAt", () => {
  test("is true at a line boundary and at zero", () => {
    const p = file("ab\ncd\n");
    expect(endsLineAt(p, 0)).toBe(true);
    expect(endsLineAt(p, 3)).toBe(true);
  });

  test("is false mid-line, past the end, or for a missing file", () => {
    const p = file("ab\ncd\n");
    expect(endsLineAt(p, 2)).toBe(false);
    expect(endsLineAt(p, 99)).toBe(false);
    expect(endsLineAt(join(p, "nope"), 3)).toBe(false);
  });
});
