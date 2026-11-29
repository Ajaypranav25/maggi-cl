import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { parseArgs } from "../../src/core/args";
import { UsageError } from "../../src/core/io";
import { command as logCommand } from "../../src/commands/log";
import { command } from "../../src/commands/run";
import { openLogStore } from "../../src/runner/logstore";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";

let tmp: TempDir;
beforeEach(() => {
  tmp = makeTempDir("maggi-cl-run-");
});
afterEach(() => tmp.cleanup());

function io(): MemoryIO {
  return memoryIO({ env: { ...process.env, MAGGI_CL_HOME: tmp.path }, cwd: process.cwd() });
}

async function run(argv: readonly string[], target: MemoryIO = io()): Promise<{ code: number; io: MemoryIO }> {
  const code = await command.main(parseArgs(argv, command.spec), target);
  return { code, io: target };
}

const BUN = process.execPath;

describe("maggi-cl run", () => {
  test("runs argv directly, prints a header plus output, and exits with the child's code", async () => {
    // Act
    const { code, io: out } = await run(["--shell", "none", "--", BUN, "-e", "console.log('hello'); process.exit(3)"]);
    // Assert
    expect(code).toBe(3);
    expect(out.stdout[0]).toMatch(/^\[maggi-cl #1\] exit 3 ✗ · \S+ · 1 line$/);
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
    expect(out.stdout[0]).toMatch(/3,001 lines → \d+ shown \(~[\d.]+k? → ~[\d.]+k? tokens\) · maggi-cl log 1 --lines A:B \| --grep PAT$/);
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
    const { code, io: out } = await run(["--shell", "none", "maggi-cl-no-such-program-xyz"]);
    expect(code).toBe(127);
    expect(out.stderr[0]).toContain("could not start");
  });

  test("--cwd runs in another directory", async () => {
    const { io: out } = await run(["--cwd", tmp.path, "--shell", "none", "--", BUN, "-e", "console.log(process.cwd())"]);
    // realpath on both sides: macOS temp dirs live under /var, a symlink to /private/var.
    const canonical = (p: string): string => realpathSync.native(p).replace(/\\/g, "/").toLowerCase();
    expect(canonical(out.stdout[1] ?? "")).toBe(canonical(tmp.path));
  });

  test("bad invocations throw UsageError", async () => {
    await expect(run([])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--shell", "zsh", "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--cwd", `${tmp.path}/missing`, "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--budget", "0", "ls"])).rejects.toBeInstanceOf(UsageError);
    await expect(run(["--timeout", "-1", "ls"])).rejects.toBeInstanceOf(UsageError);
  });
});

describe("maggi-cl run: review regressions", () => {
  const HAS_BASH = process.platform !== "win32" || Bun.which("bash") !== null || Bun.file("C:/Program Files/Git/bin/bash.exe").size > 0;

  test.skipIf(!HAS_BASH)("an error overwritten by \r is kept in the output and in the log, and log --grep finds it", async () => {
    // Arrange
    const shell = process.platform === "win32" ? "bash" : "sh";
    // Act
    // printf itself emits the CR (MSYS drops a literal CR from argv on its way into bash).
    const { code, io: out } = await run(["--shell", shell, "--", "printf", "error: disk full writing out.bin\\rprogress 100%%\\n"]);
    const target = io();
    await logCommand.main(parseArgs(["last", "--grep", "disk"], logCommand.spec), target);
    // Assert
    expect(code).toBe(0);
    expect(out.stdout[1]).toBe("error: disk full writing out.bin\nprogress 100%");
    expect(openLogStore(tmp.path).get("last")).toMatchObject({ lines: 2 });
    expect(target.text()).toContain("1│ error: disk full writing out.bin");
  });

  test("the stored log keeps a \r-overwritten error from a plain process too", async () => {
    // Escaped in the JS source: the child writes the CR and LFs itself.
    const script = "process.stdout.write('ok\\nerror: disk full writing out.bin\\rprogress 100%\\nend\\n')";
    await run(["--shell", "none", "--", BUN, "-e", script]);
    const last = openLogStore(tmp.path).get("last");
    expect(last).not.toBeNull();
    expect(openLogStore(tmp.path).readLines(last?.id ?? 0)).toEqual(["ok", "error: disk full writing out.bin", "progress 100%", "end"]);
  });

  test("--timeout above 2147483 seconds is rejected instead of firing at once", async () => {
    await expect(run(["--timeout", "2147484", "ls"])).rejects.toThrow("--timeout must be at most 2147483 seconds");
    await expect(run(["--timeout", "3000000", "ls"])).rejects.toBeInstanceOf(UsageError);
  });

  test("--shell cmd rejects an argument with a line break", async () => {
    await expect(run(["--shell", "cmd", "--", "node", "-e", "a\nb"])).rejects.toBeInstanceOf(UsageError);
  });

  test("help notes the Windows exit-code limitation", () => {
    expect(command.spec.details).toContain("256 and above arrive modulo 256");
  });
});
