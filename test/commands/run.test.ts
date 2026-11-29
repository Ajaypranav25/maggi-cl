import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseArgs } from "../../src/core/args";
import { UsageError } from "../../src/core/io";
import { command } from "../../src/commands/run";
import { openLogStore } from "../../src/runner/logstore";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";

let tmp: TempDir;
beforeEach(() => {
  tmp = makeTempDir("engram-run-");
});
afterEach(() => tmp.cleanup());

function io(): MemoryIO {
  return memoryIO({ env: { ...process.env, ENGRAM_HOME: tmp.path }, cwd: process.cwd() });
}

async function run(argv: readonly string[], target: MemoryIO = io()): Promise<{ code: number; io: MemoryIO }> {
  const code = await command.main(parseArgs(argv, command.spec), target);
  return { code, io: target };
}

const BUN = process.execPath;

describe("engram run", () => {
  test("runs argv directly, prints a header plus output, and exits with the child's code", async () => {
    // Act
    const { code, io: out } = await run(["--shell", "none", "--", BUN, "-e", "console.log('hello'); process.exit(3)"]);
    // Assert
    expect(code).toBe(3);
    expect(out.stdout[0]).toMatch(/^\[engram #1\] exit 3 ✗ · \S+ · 1 line$/);
    expect(out.stdout[1]).toBe("hello");
    const stored = openLogStore(tmp.path).get("last");
    expect(stored).toMatchObject({ id: 1, exitCode: 3, lines: 1, shell: "none" });
  });

  test("a single argument runs through the default shell", async () => {
    const { code, io: out } = await run([`"${BUN}" -e "console.log(6*7)"`]);
    expect(code).toBe(0);
    expect(out.stdout[0]).toContain("exit 0 ✓");
    expect(out.stdout[1]).toBe("42");
  });

  test("long noisy output is distilled with a follow-up hint", async () => {
    const script = "for (let i = 0; i < 3000; i++) console.log('Downloading pkg-' + i + ' (' + i + ' kB)'); console.error('Error: disk full'); process.exit(1)";
    const { code, io: out } = await run(["--budget", "300", "--shell", "none", "--", BUN, "-e", script]);
    expect(code).toBe(1);
    expect(out.stdout[0]).toMatch(/3,001 lines → \d+ shown · engram log 1 --lines A:B \| --grep PAT$/);
    expect(out.stdout[1]).toContain("Error: disk full");
    expect(out.stdout[1]).toContain('× "Downloading pkg-<*> (<*> kB)"');
  });

  test("--full prints everything", async () => {
    const script = "for (let i = 0; i < 2000; i++) console.log('line ' + i)";
    const { io: out } = await run(["--full", "--budget", "50", "--shell", "none", "--", BUN, "-e", script]);
    expect(out.stdout[1]?.split("\n")).toHaveLength(2000);
  });

  test("--timeout kills the command and exits 124", async () => {
    const { code, io: out } = await run(["--timeout", "1", "--shell", "none", "--", BUN, "-e", "setTimeout(() => {}, 30000)"]);
    expect(code).toBe(124);
    expect(out.stdout[0]).toContain("(timed out)");
    expect(out.stdout[1]).toContain("killed after 1s timeout");
  });

  test("a missing program exits 127 with a message", async () => {
    const { code, io: out } = await run(["--shell", "none", "engram-no-such-program-xyz"]);
    expect(code).toBe(127);
    expect(out.stderr[0]).toContain("could not start");
  });

  test("--cwd runs in another directory", async () => {
    const { io: out } = await run(["--cwd", tmp.path, "--shell", "none", "--", BUN, "-e", "console.log(process.cwd())"]);
    expect(out.stdout[1]?.replace(/\\/g, "/").toLowerCase()).toBe(tmp.path.replace(/\\/g, "/").toLowerCase());
  });

  test("bad invocations throw UsageError", async () => {
    await expect(run([])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--shell", "zsh", "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--cwd", `${tmp.path}/missing`, "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--budget", "0", "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--timeout", "-1", "ls"])).rejects.toBeInstanceOf(UsageError);
  });
});
