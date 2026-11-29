import { describe, expect, test } from "bun:test";
import { execStreaming, LineBuffer, msysDescendants, parseMsysPs } from "../../src/runner/exec";

const WINDOWS = process.platform === "win32";

async function runBun(script: string, timeoutSec = 0): Promise<{ lines: string[]; exitCode: number; timedOut: boolean; spawnError: string | null }> {
  const lines: string[] = [];
  const result = await execStreaming({
    argv: [process.execPath, "-e", script],
    cwd: process.cwd(),
    env: { ...(process.env as Record<string, string>) },
    timeoutSec,
    verbatim: false,
    windows: WINDOWS,
    msysPs: null,
    onLines: (chunk) => lines.push(...chunk),
  });
  return { lines, ...result };
}

describe("LineBuffer", () => {
  test("emits complete normalized lines and keeps the partial rest", () => {
    // Arrange
    const buf = new LineBuffer();
    // Act
    const first = buf.push("a\x1b[0m\r\nb");
    const second = buf.push("c\nd");
    // Assert
    expect(first).toEqual(["a"]);
    expect(second).toEqual(["bc"]);
    expect(buf.flush()).toEqual(["d"]);
    expect(buf.flush()).toEqual([]);
  });

  test("flushes a newline-free stream once it grows too long", () => {
    const buf = new LineBuffer();
    const out = buf.push("x".repeat(1_000_001));
    expect(out).toHaveLength(1);
  });
});

describe("MSYS process discovery", () => {
  const ps = [
    "      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND",
    "     1929       1    1929      43588  ?         197609 18:58:15 /usr/bin/bash",
    "     1926       1    1926      21488  ?         197609 18:58:15 /usr/bin/bash",
    "     1930    1929    1929      30284  ?         197609 18:58:15 /usr/bin/sleep",
    "     1940    1930    1940      30300  ?         197609 18:58:15 /usr/bin/cat",
    "S    1931       1    1931      32680  ?         197609 18:58:16 /usr/bin/ps",
  ].join("\n");

  test("parses PID, PPID, PGID, and WINPID columns", () => {
    const procs = parseMsysPs(ps);
    expect(procs).toHaveLength(5);
    expect(procs[0]).toEqual({ pid: 1929, ppid: 1, pgid: 1929, winpid: 43588 });
  });

  test("finds descendants by parent chain and process group", () => {
    expect(msysDescendants(parseMsysPs(ps), 43588)).toEqual([30284, 30300]);
    expect(msysDescendants(parseMsysPs(ps), 99999)).toEqual([]);
  });
});

describe("execStreaming", () => {
  test("streams stdout and stderr lines and returns the exit code", async () => {
    const r = await runBun("console.log('out 1'); console.error('err 1'); process.exit(3)");
    expect(r.exitCode).toBe(3);
    expect(r.timedOut).toBe(false);
    expect([...r.lines].sort()).toEqual(["err 1", "out 1"]);
  });

  test("decodes UTF-8 and keeps an unterminated last line", async () => {
    const r = await runBun("process.stdout.write('héllo ✓\\nno newline')");
    expect(r.lines).toEqual(["héllo ✓", "no newline"]);
  });

  test("kills the process on timeout and reports 124", async () => {
    const started = performance.now();
    const r = await runBun("console.log('started'); setTimeout(() => console.log('never'), 30000)", 1);
    expect(r.exitCode).toBe(124);
    expect(r.timedOut).toBe(true);
    expect(r.lines).toEqual(["started"]);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  test("reports a spawn failure as 127", async () => {
    const r = await execStreaming({
      argv: ["maggi-cl-definitely-missing-binary"],
      cwd: process.cwd(),
      env: { ...(process.env as Record<string, string>) },
      timeoutSec: 0,
      verbatim: false,
      windows: WINDOWS,
      msysPs: null,
      onLines: () => undefined,
    });
    expect(r.exitCode).toBe(127);
    expect(r.spawnError).not.toBeNull();
  });
});
