/**
 * Token accounting: what maggi-cl reports about its own cost and savings must be
 * consistent, persisted, and visible (run header, log list, stats, outline).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../src/cli";
import { fmtTokens, tokensForChars } from "../src/core/text";
import { buildBrief } from "../src/recall/brief";
import { runSavings } from "../src/runner/format";
import { openLogStore, parseRecord } from "../src/runner/logstore";
import type { RunRecord } from "../src/runner/types";
import { makeTempDir, memoryIO, type TempDir } from "./helpers";
import { APP, scenario } from "./recall/fixture";

const BUN = process.execPath;
let tmp: TempDir;

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-tokens-");
});

afterAll(() => {
  tmp.cleanup();
});

function env(home: string, extra: Record<string, string> = {}): Record<string, string> {
  return { ...process.env, MAGGI_CL_HOME: home, CLAUDE_CONFIG_DIR: join(home, "no-claude"), MAGGI_CL_NO_DEJA: "1", ...extra } as Record<string, string>;
}

describe("token formatting", () => {
  test("fmtTokens and tokensForChars", () => {
    expect([fmtTokens(640), fmtTokens(7940), fmtTokens(7950), fmtTokens(56_900), fmtTokens(1_250_000)]).toEqual(["640", "7.9k", "8.0k", "56.9k", "1.3M"]);
    expect(tokensForChars(0)).toBe(0);
    expect(tokensForChars(35)).toBe(10);
    expect(tokensForChars(36)).toBe(11);
  });
  test("runSavings only counts runs that recorded what they printed", () => {
    const base: RunRecord = { id: 1, command: "x", cwd: "C:/", shell: "bash", startedAt: "", durationMs: 1, exitCode: 0, lines: 10, bytes: 3500, timedOut: false };
    expect(runSavings([base, { ...base, id: 2, shownBytes: 350 }, { ...base, id: 3, bytes: 7000, shownBytes: 700 }])).toEqual({ runs: 2, rawTokens: 3000, shownTokens: 300 });
    expect(runSavings([])).toEqual({ runs: 0, rawTokens: 0, shownTokens: 0 });
  });
  test("stored records accept a valid shownBytes and ignore a bad one", () => {
    expect(parseRecord(JSON.stringify({ bytes: 10, shownBytes: 4 }), 1)?.shownBytes).toBe(4);
    expect(parseRecord(JSON.stringify({ bytes: 10, shownBytes: -1 }), 1)?.shownBytes).toBeUndefined();
    expect(parseRecord(JSON.stringify({ bytes: 10, shownBytes: "4" }), 1)?.shownBytes).toBeUndefined();
  });
});

describe("maggi-cl run records and reports its savings", () => {
  test("a long run prints raw vs shown tokens, and the log keeps the printed size", async () => {
    const home = join(tmp.path, "h1");
    const io = memoryIO({ cwd: tmp.path, env: env(home) });
    const script = "for (let i = 0; i < 4000; i++) console.log('resolving dependency tree node ' + i + ' of 4000'); console.log('Done in 4.1s')";
    expect(await runCli(["run", "--shell", "none", "--", BUN, "-e", script], io)).toBe(0);
    const header = io.stdout[0] ?? "";
    const m = /\(~([\d.]+)k → ~(\d+) tokens\)/.exec(header);
    expect(m).not.toBeNull();
    const run = openLogStore(home).get("last");
    expect(run?.shownBytes).toBeGreaterThan(0);
    expect(run?.shownBytes).toBeLessThan((run?.bytes ?? 0) / 20);
    expect(Buffer.byteLength(io.stdout.join("\n"))).toBe(run?.shownBytes ?? -1);
    const list = memoryIO({ cwd: tmp.path, env: env(home) });
    await runCli(["log", "--list"], list);
    expect(list.text()).toMatch(/~[\d.]+k→\d+ tok/);
    const stats = memoryIO({ cwd: tmp.path, env: env(home) });
    await runCli(["stats", "--stale"], stats);
    expect(stats.text()).toMatch(/maggi-cl run: 1 measured runs · ~[\d.]+k tokens of output → ~\d+ shown \(\d+% kept out of context\)/);
  });
  test("stats says so when nothing was measured yet", async () => {
    const io = memoryIO({ cwd: tmp.path, env: env(join(tmp.path, "h2")) });
    await runCli(["stats", "--stale"], io);
    expect(io.text()).toContain("maggi-cl run: no measured runs yet");
  });
  test("only a long run prints the early 'still running' line with its log id", async () => {
    const home = join(tmp.path, "h3");
    const slow = memoryIO({ cwd: tmp.path, env: env(home, { MAGGI_CL_STILL_RUNNING_MS: "100" }) });
    await runCli(["run", "--shell", "none", "--", BUN, "-e", "setTimeout(() => console.log('done'), 700)"], slow);
    expect(slow.stdout[0]).toMatch(/^\[maggi-cl #1\] still running after 0s; if this call times out, all output so far is in: maggi-cl log 1$/);
    const quick = memoryIO({ cwd: tmp.path, env: env(home, { MAGGI_CL_STILL_RUNNING_MS: "5000" }) });
    await runCli(["run", "--shell", "none", "--", BUN, "-e", "console.log('fast')"], quick);
    expect(quick.text()).not.toContain("still running");
  });
});

describe("outline states the cost of reading in full", () => {
  test("file header and directory header carry token estimates", async () => {
    writeFileSync(join(tmp.path, "big.ts"), `${Array.from({ length: 200 }, (_, i) => `export function f${i}() {\n  return ${i};\n}`).join("\n")}\n`);
    const io = memoryIO({ cwd: tmp.path, env: env(join(tmp.path, "h4")) });
    await runCli(["outline", "big.ts", "--max", "5"], io);
    expect(io.stdout[0]?.split("\n")[0]).toMatch(/^big\.ts · 600 lines · ~[\d.]+k tokens to read in full · ts$/);
  });
});

describe("brief ignores throwaway scratch commands", () => {
  test("commands that only touch temp or scratchpad paths are not listed as working here", () => {
    const f = scenario();
    f.call({ id: "scratch-1", session: "22222222-bbbb-4bbb-8bbb-000000000002", file: 2, seq: 75, ts: "2026-11-20T09:06:30.000Z", tool: "Bash", target: "npx tsx C:/Users/me/AppData/Local/Temp/claude/x/scratchpad/probe.ts", project: APP });
    const brief = buildBrief(f.db, { project: APP, currentSession: null, since: null, limit: 8 });
    expect(brief.commands.map((c) => c.family)).not.toContain("npx tsx");
  });
});
