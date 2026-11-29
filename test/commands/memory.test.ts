import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runCli } from "../../src/cli";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";
import { APP, HOME, SC, scenario, TS2307 } from "../recall/fixture";

let tmp: TempDir;

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-memory-");
  const f = scenario(`${tmp.path}/index.db`);
  // A second, smaller project that is also called "app": name lookups must say so.
  f.call({ id: "other-app", session: "33333333-cccc-4ccc-8ccc-000000000003", file: 3, seq: 90, ts: "2026-11-25T09:09:00.000Z", tool: "Bash", target: "make", project: "C:/elsewhere/app" });
  f.db.close();
});

afterAll(() => {
  tmp.cleanup();
});

function io(opts: { cwd?: string; stdin?: string } = {}): MemoryIO {
  return memoryIO({
    cwd: opts.cwd ?? APP,
    ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
    env: { MAGGI_CL_HOME: tmp.path, USERPROFILE: HOME, HOME, CLAUDE_CONFIG_DIR: `${tmp.path}/no-claude`, CLAUDE_CODE_SESSION_ID: SC },
  });
}

async function run(argv: string[], opts: { cwd?: string; stdin?: string } = {}): Promise<{ code: number; out: string; err: string }> {
  const m = io(opts);
  const code = await runCli(argv, m);
  return { code, out: m.text(), err: m.stderr.join("\n") };
}

describe("maggi-cl brief", () => {
  test("renders the project dossier for a path", async () => {
    const r = await run(["brief", "--stale", APP]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`maggi-cl brief · app · ${APP}`);
    expect(r.out).toContain("last ask:   add tests for the lexer");
    expect(r.out).toContain("commands that worked here:");
    expect(r.out).toMatch(/bun test\s+✓2 ✗1/);
    expect(r.out).toContain("hot files: src/lexer.ts ×1");
    expect(r.out).toContain("PRs: #3 https://github.com/me/app/pull/3");
  });
  test("resolves a bare project name, names the other matches, and supports --json", async () => {
    const r = await run(["brief", "--stale", "--json", "app"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).project).toBe(APP);
    const text = await run(["brief", "--stale", "app"]);
    expect(text.out).toContain('also matches "app": C:/elsewhere/app (pass a path to choose)');
  });
  test("unknown names fail with a hint; home shows the landscape", async () => {
    const bad = await run(["brief", "--stale", "nosuchproject"]);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('no project with history matches "nosuchproject"');
    const home = await run(["brief", "--stale"], { cwd: HOME });
    expect(home.out).toContain("recently active projects:");
    expect(home.out).toContain("← now");
  });
});

describe("maggi-cl fix", () => {
  test("shows the past fix for an error passed inline", async () => {
    const r = await run(["fix", "--stale", "error TS2307: Cannot find module './lexer.js'"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("1. ✓ resolved");
    expect(r.out).toContain('Edit tsconfig.json: "moduleResolution": "[node → bundler]",');
    expect(r.out).not.toContain("Current work");
  });
  test("reads the error from stdin", async () => {
    const r = await run(["fix", "--stale"], { stdin: TS2307 });
    expect(r.out).toContain("✓ resolved");
  });
  test("explains empty input and no matches", async () => {
    const empty = await run(["fix", "--stale"]);
    expect(empty.code).toBe(2);
    const none = await run(["fix", "--stale", "zebra quokka narwhal"]);
    expect(none.out).toContain("no similar past failures (searched: zebra, quokka, narwhal)");
  });
});

describe("maggi-cl lessons", () => {
  test("lists recurring mistakes with recovery and hint", async () => {
    const r = await run(["lessons", "--stale"]);
    expect(r.out).toContain("3× Edit/Write · File has not been read yet.");
    expect(r.out).toContain("usual: Read same file → retry (3/3)");
    expect(r.out).toContain("→ Read the file in this context");
  });
  test("scopes to a project and to the cwd", async () => {
    const site = await run(["lessons", "--stale", "--project", "site", "--min", "1"]);
    expect(site.out).toContain("maggi-cl lessons · site ·");
    const here = await run(["lessons", "--stale", "--here", "--min", "1"]);
    expect(here.out).toContain("maggi-cl lessons · app ·");
    const bad = await run(["lessons", "--stale", "--project", "nope"]);
    expect(bad.code).toBe(1);
  });
});

describe("maggi-cl search / sessions / stats", () => {
  test("search finds edits and validates input", async () => {
    const r = await run(["search", "--stale", "moduleResolution"]);
    expect(r.out).toContain("· 2 hits");
    expect(r.out).toMatch(/edit\s+app/);
    expect(r.out).toMatch(/text\s+app/);
    expect((await run(["search", "--stale"])).code).toBe(2);
    expect((await run(["search", "--stale", "--kind", "bogus", "x"])).code).toBe(2);
    const kinds = await run(["search", "--stale", "--kind", "prompts,errors", "--here", "lexer"]);
    expect(kinds.code).toBe(0);
    const pr = await run(["search", "--stale", "#3"]);
    expect(pr.out).toContain("· 1 PR ·");
    expect(pr.out).toContain("PR #3  me/app");
  });
  test("sessions lists, replays, and rejects unknown ids", async () => {
    const list = await run(["sessions", "--stale"]);
    expect(list.out).toContain("← now");
    const replay = await run(["sessions", "--stale", "1111"]);
    expect(replay.out).toContain("› make the build work");
    expect(replay.out).toContain("edited: tsconfig.json, src/a.ts");
    expect((await run(["sessions", "--stale", "9999"])).code).toBe(1);
    const scoped = await run(["sessions", "--stale", "--project", "site", "--json"]);
    expect(JSON.parse(scoped.out)).toHaveLength(1);
  });
  test("stats summarizes usage", async () => {
    const r = await run(["stats", "--stale"]);
    expect(r.out).toContain("21 tool calls · 7 errors (33.3%)");
    expect(r.out).toContain("$1.50 over 1 sessions");
  });
});
