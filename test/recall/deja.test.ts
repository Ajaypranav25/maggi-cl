import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runCli } from "../../src/cli";
import { dejaVuLine, errorTextFromLines } from "../../src/recall/deja";
import { openLogStore } from "../../src/runner/logstore";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";
import { APP, HOME, SC, scenario } from "./fixture";

let withIndex: TempDir;
let empty: TempDir;

beforeAll(() => {
  withIndex = makeTempDir("maggi-cl-deja-");
  empty = makeTempDir("maggi-cl-deja-empty-");
  scenario(`${withIndex.path}/index.db`).db.close();
});

afterAll(() => {
  withIndex.cleanup();
  empty.cleanup();
});

function io(home: string, extra: Record<string, string> = {}): MemoryIO {
  return memoryIO({ cwd: APP, env: { MAGGI_CL_HOME: home, USERPROFILE: HOME, CLAUDE_CODE_SESSION_ID: SC, ...extra } });
}

const BUILD_LOG = [
  "$ tsc -p .",
  "compiling…",
  "src/main.ts(3,20): error TS2307: Cannot find module './lexer.js' or its corresponding type declarations.",
  "Found 1 error.",
];

describe("errorTextFromLines", () => {
  test("extracts error blocks, else the tail", () => {
    expect(errorTextFromLines(BUILD_LOG)).toContain("error TS2307");
    expect(errorTextFromLines(BUILD_LOG)).not.toContain("compiling");
    const quiet = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    expect(errorTextFromLines(quiet).split("\n")).toHaveLength(20);
  });
});

describe("dejaVuLine", () => {
  test("points at the past fix for a strong resolved match", () => {
    const line = dejaVuLine(io(withIndex.path), BUILD_LOG.join("\n"), APP, "maggi-cl fix --log 7");
    expect(line).toContain("[maggi-cl] seen before 2026-11-10 in app");
    expect(line).toContain("tsconfig.json");
    expect(line).toContain("→ maggi-cl fix --log 7");
  });
  test("stays silent without an index, when disabled, or for unknown errors", () => {
    expect(dejaVuLine(io(empty.path), BUILD_LOG.join("\n"), APP, "x")).toBeNull();
    expect(dejaVuLine(io(withIndex.path, { MAGGI_CL_NO_DEJA: "1" }), BUILD_LOG.join("\n"), APP, "x")).toBeNull();
    expect(dejaVuLine(io(withIndex.path), "error: quantum flux capacitor misaligned", APP, "x")).toBeNull();
    expect(dejaVuLine(io(withIndex.path), "   ", APP, "x")).toBeNull();
  });
});

describe("maggi-cl fix --log", () => {
  test("reads the error from a stored run log", async () => {
    const store = openLogStore(withIndex.path);
    const handle = store.create({ command: "bun run build", cwd: APP, shell: "bash", startedAt: "2026-11-29T10:00:00.000Z" });
    handle.append(BUILD_LOG);
    store.finalize(handle, { durationMs: 1200, exitCode: 2, timedOut: false });
    const m = io(withIndex.path);
    expect(await runCli(["fix", "--stale", "--log", "last"], m)).toBe(0);
    expect(m.text()).toContain("✓ resolved");
    const missing = io(withIndex.path);
    expect(await runCli(["fix", "--stale", "--log", "999"], missing)).toBe(2);
  });
});
