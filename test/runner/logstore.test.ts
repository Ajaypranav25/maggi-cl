import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { openLogStore, parseRecord } from "../../src/runner/logstore";
import { makeTempDir, type TempDir } from "../helpers";

let tmp: TempDir;
beforeEach(() => {
  tmp = makeTempDir("maggi-cl-logstore-");
});
afterEach(() => tmp.cleanup());

const meta = (command: string): { command: string; cwd: string; shell: string; startedAt: string } => ({
  command,
  cwd: "C:/work",
  shell: "bash",
  startedAt: "2026-11-29T12:00:00.000Z",
});

function addRun(command: string, lines: readonly string[], exitCode = 0): number {
  const store = openLogStore(tmp.path);
  const handle = store.create(meta(command));
  handle.append(lines);
  store.finalize(handle, { durationMs: 1234.4, exitCode, timedOut: false });
  return handle.id;
}

describe("openLogStore", () => {
  test("creates increasing ids and writes log plus record", () => {
    // Arrange / Act
    const a = addRun("echo a", ["a"]);
    const b = addRun("echo b", ["b1", "b2"], 2);
    const store = openLogStore(tmp.path);
    // Assert
    expect([a, b]).toEqual([1, 2]);
    const run = store.get(b);
    expect(run).toMatchObject({ id: 2, command: "echo b", exitCode: 2, lines: 2, durationMs: 1234, timedOut: false });
    expect(run?.path).toEndWith("/logs/2.log");
    expect(store.readLines(2)).toEqual(["b1", "b2"]);
  });

  test("get resolves last, #id, and numeric strings; unknown ids are null", () => {
    addRun("one", ["1"]);
    addRun("two", ["2"]);
    const store = openLogStore(tmp.path);
    expect(store.get("last")?.command).toBe("two");
    expect(store.get("#1")?.command).toBe("one");
    expect(store.get("1")?.command).toBe("one");
    expect(store.get(99)).toBeNull();
    expect(store.get("nope")).toBeNull();
  });

  test("an empty store has no last run, no lines, and an empty list", () => {
    const store = openLogStore(tmp.path);
    expect(store.get("last")).toBeNull();
    expect(store.readLines(1)).toEqual([]);
    expect(store.list(10)).toEqual([]);
  });

  test("claims the next free id when one is already taken", () => {
    const store = openLogStore(tmp.path);
    const first = store.create(meta("x"));
    const second = store.create(meta("y"));
    expect(second.id).toBe(first.id + 1);
  });

  test("lists newest first, honoring the limit and skipping corrupt records", () => {
    addRun("one", ["1"]);
    addRun("two", ["2"]);
    addRun("three", ["3"]);
    writeFileSync(`${tmp.path}/logs/2.json`, "{not json");
    const store = openLogStore(tmp.path);
    expect(store.list(5).map((r) => r.command)).toEqual(["three", "one"]);
    expect(store.list(1).map((r) => r.command)).toEqual(["three"]);
  });

  test("prune removes the oldest runs beyond the limits but never the newest", () => {
    for (let i = 0; i < 5; i++) addRun(`run ${i}`, [`line ${i}`]);
    const store = openLogStore(tmp.path);
    expect(store.prune({ maxRuns: 2, maxBytes: 1e9 })).toBe(3);
    expect(store.list(10).map((r) => r.id)).toEqual([5, 4]);
    expect(store.prune({ maxRuns: 10, maxBytes: 1 })).toBe(1);
    expect(existsSync(`${tmp.path}/logs/5.json`)).toBe(true);
  });
});

describe("parseRecord", () => {
  test("fills missing or mistyped fields with safe defaults", () => {
    expect(parseRecord('{"command": 5, "exitCode": "x", "timedOut": true}', 7)).toEqual({
      id: 7,
      command: "",
      cwd: "",
      shell: "",
      startedAt: "",
      durationMs: 0,
      exitCode: -1,
      lines: 0,
      bytes: 0,
      timedOut: true,
    });
  });

  test("rejects non-objects", () => {
    expect(parseRecord("null", 1)).toBeNull();
    expect(parseRecord("[", 1)).toBeNull();
  });
});
