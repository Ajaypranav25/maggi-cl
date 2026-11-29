import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runCli } from "../../src/cli";
import { makeTempDir, memoryIO, type TempDir } from "../helpers";
import { HOME, SC, scenario } from "../recall/fixture";

let tmp: TempDir;

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-run-deja-");
  scenario(`${tmp.path}/index.db`).db.close();
});

afterAll(() => {
  tmp.cleanup();
});

function env(extra: Record<string, string> = {}): Record<string, string> {
  return { ...process.env, MAGGI_CL_HOME: tmp.path, USERPROFILE: HOME, CLAUDE_CODE_SESSION_ID: SC, ...extra } as Record<string, string>;
}

const FAILING = `bun -e "console.log('src/main.ts(3,20): error TS2307: Cannot find module ./lexer.js or its corresponding type declarations.'); process.exit(2)"`;

describe("maggi-cl run déjà vu", () => {
  test("a failure seen before gets a one-line pointer to the past fix", async () => {
    const io = memoryIO({ cwd: process.cwd(), env: env() });
    const code = await runCli(["run", FAILING], io);
    expect(code).toBe(2);
    const last = io.stdout[io.stdout.length - 1] ?? "";
    expect(last).toContain("[maggi-cl] seen before 2026-11-10 in app");
    expect(last).toMatch(/→ maggi-cl fix --log \d+$/);
  });
  test("successes, opted-out runs, and unknown failures stay quiet", async () => {
    const ok = memoryIO({ cwd: process.cwd(), env: env() });
    expect(await runCli(["run", "bun -e \"console.log('fine')\""], ok)).toBe(0);
    expect(ok.text()).not.toContain("seen before");
    const optOut = memoryIO({ cwd: process.cwd(), env: env({ MAGGI_CL_NO_DEJA: "1" }) });
    expect(await runCli(["run", FAILING], optOut)).toBe(2);
    expect(optOut.text()).not.toContain("seen before");
    const novel = memoryIO({ cwd: process.cwd(), env: env() });
    expect(await runCli(["run", "bun -e \"console.error('flux capacitor misaligned'); process.exit(4)\""], novel)).toBe(4);
    expect(novel.text()).not.toContain("seen before");
  });
});
