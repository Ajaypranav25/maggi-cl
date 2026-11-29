import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { describeTranscriptPath, discoverTranscripts } from "../../src/transcripts/discover";
import { makeTempDir } from "../helpers";

const FIXTURE_CLAUDE = join(import.meta.dir, "../fixtures/transcripts");

describe("discoverTranscripts", () => {
  test("finds main and subagent transcripts, main files first", () => {
    // Act
    const files = discoverTranscripts(FIXTURE_CLAUDE);
    // Assert
    expect(files).toHaveLength(4);
    expect(files.map((f) => f.sidechain)).toEqual([false, false, false, true]);
    expect(files[3]?.sessionHint).toBe("aaaaaaaa-0000-4000-8000-000000000001");
    expect(files[0]?.path).toMatch(/\/projects\/C--Users-fixture\/aaaaaaaa-[^/]+\.jsonl$/);
    expect(files.every((f) => f.size > 0 && Number.isInteger(f.mtimeMs))).toBe(true);
  });

  test("returns nothing when the projects dir is missing", () => {
    const tmp = makeTempDir();
    try {
      expect(discoverTranscripts(tmp.path)).toEqual([]);
    } finally {
      tmp.cleanup();
    }
  });
});

describe("describeTranscriptPath", () => {
  test("uses the file name for main transcripts", () => {
    expect(describeTranscriptPath("slug/abc.jsonl")).toEqual({ sessionHint: "abc", sidechain: false });
  });

  test("uses the directory above subagents/ for agent transcripts", () => {
    expect(describeTranscriptPath("slug/abc/subagents/agent-1.jsonl")).toEqual({ sessionHint: "abc", sidechain: true });
    expect(describeTranscriptPath("slug/abc/subagents/workflows/wf/agent-2.jsonl")).toEqual({ sessionHint: "abc", sidechain: true });
  });

  test("returns a null hint for odd names", () => {
    expect(describeTranscriptPath(".jsonl").sessionHint).toBeNull();
  });
});
