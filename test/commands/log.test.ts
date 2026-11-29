import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseArgs } from "../../src/core/args";
import { UsageError } from "../../src/core/io";
import { command } from "../../src/commands/log";
import { openLogStore } from "../../src/runner/logstore";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";

let tmp: TempDir;
beforeEach(() => {
  tmp = makeTempDir("maggi-cl-log-");
});
afterEach(() => tmp.cleanup());

function seed(commandText: string, lines: readonly string[], exitCode: number): void {
  const store = openLogStore(tmp.path);
  const handle = store.create({ command: commandText, cwd: "C:/work/app", shell: "bash", startedAt: "2026-11-29T12:00:00.000Z" });
  handle.append(lines);
  store.finalize(handle, { durationMs: 1500, exitCode, timedOut: false });
}

async function log(argv: readonly string[]): Promise<{ code: number; io: MemoryIO }> {
  const target = memoryIO({ env: { MAGGI_CL_HOME: tmp.path } });
  const code = await command.main(parseArgs(argv, command.spec), target);
  return { code, io: target };
}

const noisy = [
  ...Array.from({ length: 2000 }, (_, i) => `Downloading pkg-${i} (${i} kB)`),
  "TypeError: x is not a function",
  "    at main (src/main.ts:3:1)",
  ...Array.from({ length: 500 }, (_, i) => `step ${i} ok`),
  "1 failed, 9 passed",
];

describe("maggi-cl log", () => {
  test("--list shows recent runs newest first", async () => {
    // Arrange
    seed("bun test", ["a"], 1);
    seed("bun run build", ["b"], 0);
    // Act
    const { code, io } = await log(["--list"]);
    // Assert
    expect(code).toBe(0);
    const rows = io.text().split("\n");
    expect(rows[0]).toMatch(/^#2 {2}exit 0 .*bun run build {2}· C:\/work\/app$/);
    expect(rows[1]).toMatch(/^#1 {2}exit 1 /);
  });

  test("--list on an empty store explains how to start", async () => {
    const { io } = await log(["--list"]);
    expect(io.text()).toContain("no runs logged yet");
  });

  test("default view re-distills the last run under the budget", async () => {
    seed("make", noisy, 1);
    const { io } = await log(["last", "--budget", "400"]);
    expect(io.stdout[0]).toMatch(/^\[maggi-cl #1\] make · exit 1 ✗ · 1\.5s · 2,503 lines/);
    expect(io.stdout[1]).toContain("TypeError: x is not a function");
    expect(io.stdout[1]).toContain("1 failed, 9 passed");
  });

  test("--grep prints numbered matches, case-insensitively", async () => {
    seed("make", noisy, 1);
    const { io } = await log(["1", "--grep", "typeerror"]);
    expect(io.stdout[1]).toBe("  2001│ TypeError: x is not a function");
  });

  test("--grep combines with --tail", async () => {
    seed("make", noisy, 1);
    const { io } = await log(["--grep", "step 499", "--tail", "5"]);
    expect(io.stdout[1]).toBe("  2502│ step 499 ok");
  });

  test("--lines, --head and --tail print numbered ranges", async () => {
    seed("make", noisy, 1);
    expect((await log(["--lines", "2001:2002"])).io.stdout[1]).toBe("  2001│ TypeError: x is not a function\n  2002│     at main (src/main.ts:3:1)");
    expect((await log(["--head", "1"])).io.stdout[1]).toBe("    1│ Downloading pkg-0 (0 kB)");
    expect((await log(["--tail", "1"])).io.stdout[1]).toBe("  2503│ 1 failed, 9 passed");
    expect((await log(["--lines", "9000:9001"])).io.stdout[1]).toContain("past the end");
  });

  test("--errors prints only error and warning blocks", async () => {
    seed("make", noisy, 1);
    const { io } = await log(["--errors"]);
    expect(io.stdout[1]).toBe("  2001│ TypeError: x is not a function\n  2002│     at main (src/main.ts:3:1)");
  });

  test("unknown runs exit 1 with a hint", async () => {
    const empty = await log([]);
    expect(empty.code).toBe(1);
    expect(empty.io.stderr[0]).toContain("no runs logged yet");
    seed("x", ["y"], 0);
    const missing = await log(["42"]);
    expect(missing.code).toBe(1);
    expect(missing.io.stderr[0]).toContain("no run #42");
  });

  test("bad invocations throw UsageError", async () => {
    seed("x", ["y"], 0);
    await expect(log(["1", "2"])).rejects.toBeInstanceOf(UsageError);
    await expect(log(["--lines", "b:a"])).rejects.toBeInstanceOf(UsageError);
    await expect(log(["--list", "--limit", "0"])).rejects.toBeInstanceOf(UsageError);
  });
});
