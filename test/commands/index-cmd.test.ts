import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { command, formatReport } from "../../src/commands/index-cmd";
import { parseArgs } from "../../src/core/args";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";

const FIXTURE_CLAUDE = join(import.meta.dir, "../fixtures/transcripts");
const LINE = /^indexed 4\/4 files · \+40 lines · \+12 calls · \+11 notes · \S+ · db: 3 sessions, 12 calls$/;

let tmp: TempDir;

beforeEach(() => {
  tmp = makeTempDir();
  cpSync(FIXTURE_CLAUDE, join(tmp.path, "claude"), { recursive: true });
});

afterEach(() => {
  tmp.cleanup();
});

function io(): MemoryIO {
  return memoryIO({
    env: {
      MAGGI_CL_HOME: join(tmp.path, "maggi-cl"),
      CLAUDE_CONFIG_DIR: join(tmp.path, "claude"),
      USERPROFILE: "C:\\Users\\fixture",
      HOME: "/home/fixture",
    },
  });
}

async function runIndex(argv: string[], target: MemoryIO): Promise<number> {
  return command.main(parseArgs(argv, command.spec), target);
}

describe("maggi-cl index", () => {
  test("indexes into MAGGI_CL_HOME and prints one summary line", async () => {
    // Arrange
    const out = io();
    // Act
    const code = await runIndex([], out);
    // Assert
    expect(code).toBe(0);
    expect(out.stdout).toHaveLength(1);
    expect(out.text()).toMatch(LINE);
    expect(existsSync(join(tmp.path, "maggi-cl", "index.db"))).toBe(true);
  });

  test("a repeat run reports no updates but keeps the db totals", async () => {
    await runIndex([], io());
    const out = io();
    await runIndex([], out);
    expect(out.text()).toMatch(/^indexed 0\/4 files · \+0 lines · \+0 calls · \+0 notes · .* · db: 3 sessions, 12 calls$/);
  });

  test("--rebuild re-reads everything and --quiet prints nothing", async () => {
    await runIndex([], io());
    const rebuilt = io();
    await runIndex(["--rebuild"], rebuilt);
    expect(rebuilt.text()).toMatch(LINE);
    const quiet = io();
    expect(await runIndex(["-q"], quiet)).toBe(0);
    expect(quiet.stdout).toEqual([]);
  });
});

describe("formatReport", () => {
  test("formats counts with separators and a duration", () => {
    const line = formatReport(
      { filesSeen: 1400, filesUpdated: 2, bytesRead: 10, linesParsed: 12345, callsAdded: 3, notesAdded: 4, sessionsTouched: 1, durationMs: 2500 },
      { sessions: 5, calls: 1234 },
    );
    expect(line).toBe("indexed 2/1,400 files · +12,345 lines · +3 calls · +4 notes · 2.5s · db: 5 sessions, 1,234 calls");
  });
});
