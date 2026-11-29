/**
 * End-to-end through a real process: argv parsing, the real stdin/stdout
 * adapter (processIO), and exit-code propagation via process.exitCode.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { makeTempDir, type TempDir } from "./helpers";

const CLI = join(import.meta.dir, "..", "src", "cli.ts");
let home: TempDir;

beforeAll(() => {
  home = makeTempDir("maggi-cl-e2e-");
});

afterAll(() => {
  home.cleanup();
});

interface Proc {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function maggiCl(args: readonly string[], stdin?: string): Proc {
  const proc = Bun.spawnSync(["bun", CLI, ...args], {
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
    env: { ...process.env, MAGGI_CL_HOME: home.path, CLAUDE_CONFIG_DIR: join(home.path, "no-claude"), MAGGI_CL_NO_DEJA: "1" },
  });
  return { code: proc.exitCode ?? -1, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

describe("maggi-cl as a real process", () => {
  test("prints the version and the overview", () => {
    expect(maggiCl(["--version"]).out.trim()).toMatch(/^maggi-cl \d+\.\d+\.\d+$/);
    const overview = maggiCl([]);
    expect(overview.code).toBe(0);
    expect(overview.out).toContain("memory — mined from your past Claude Code sessions");
  });
  test("reads stdin through the real adapter", () => {
    const r = maggiCl(["distill"], "ok\nerror: nope\n");
    expect(r.code).toBe(0);
    expect(r.out).toBe("ok\nerror: nope\n");
  });
  test("propagates the wrapped command's exit code and usage errors", () => {
    const failing = maggiCl(["run", "--", "bun", "-e", "console.error('boom'); process.exit(3)"]);
    expect(failing.code).toBe(3);
    expect(failing.out).toContain("exit 3 ✗");
    expect(failing.out).toContain("boom");
    const usage = maggiCl(["log", "--bogus"]);
    expect(usage.code).toBe(2);
    expect(usage.err).toContain("unknown flag --bogus");
  });
  test("memory commands work on an empty machine", () => {
    const r = maggiCl(["stats"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("0 tool calls");
  });
});
