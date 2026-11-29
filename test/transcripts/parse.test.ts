import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isNoisePrefix, parseLine } from "../../src/transcripts/parse";
import type { LineContext, ToolResultEvent, TranscriptEvent } from "../../src/transcripts/types";

const FIXTURE = join(import.meta.dir, "../fixtures/transcripts/projects/C--Users-fixture");
const SID = "aaaaaaaa-0000-4000-8000-000000000001";
const MAIN: LineContext = { sessionIdHint: SID, sidechainFile: false, lastTs: "2026-01-01T00:00:00.000Z" };

function fixtureLines(rel: string): string[] {
  return readFileSync(join(FIXTURE, rel), "utf8").split("\n").filter((l) => l !== "");
}

function parseFile(rel: string, ctx: LineContext = MAIN): TranscriptEvent[] {
  return fixtureLines(rel).flatMap((l) => parseLine(l, ctx));
}

function resultFor(events: readonly TranscriptEvent[], id: string): ToolResultEvent {
  const r = events.find((e): e is ToolResultEvent => e.kind === "result" && e.callId === id);
  if (r === undefined) throw new Error(`no result for ${id}`);
  return r;
}

describe("isNoisePrefix", () => {
  test("skips type-first records that never yield events", () => {
    // Arrange
    const noisy = ['{"type":"api-request","sessionId":"x"', '{"type":"queue-operation"', '{"type":"artifact-foo"', '{"type":"new-thing"'];
    // Act / Assert
    for (const p of noisy) expect(isNoisePrefix(p)).toBe(true);
  });

  test("skips attachment records whose type comes after threading fields", () => {
    expect(isNoisePrefix('{"parentUuid":"u1","isSidechain":false,"attachment":{"type":"file"')).toBe(true);
    expect(isNoisePrefix('{"parentUuid":null,"isSidechain":true,"agentId":"a1","attachment":{')).toBe(true);
  });

  test("keeps relevant records, including user records that lead with threading fields", () => {
    expect(isNoisePrefix('{"type":"ai-title","aiTitle":"x"')).toBe(false);
    expect(isNoisePrefix('{"parentUuid":null,"isSidechain":false,"promptId":"p","type":"user"')).toBe(false);
  });
});

describe("parseLine on the main fixture transcript", () => {
  const events = parseFile(`${SID}.jsonl`);

  test("emits human prompts and drops meta, notifications and interrupts", () => {
    // Act
    const prompts = events.filter((e) => e.kind === "prompt").map((e) => (e.kind === "prompt" ? `${e.source}:${e.text}` : ""));
    // Assert
    expect(prompts).toEqual([
      "human:Fix the failing build in alpha",
      "slash:/review 12",
      "human:first block",
      'human:second block <pasted_content id="p1">pasted words</pasted_content>',
    ]);
  });

  test("emits assistant text but never thinking", () => {
    const texts = events.filter((e) => e.kind === "text");
    expect(texts.map((e) => (e.kind === "text" ? e.text : ""))).toEqual(["Let me run the tests."]);
  });

  test("emits one call per tool_use block, including multi-block records", () => {
    const calls = events.filter((e) => e.kind === "call").map((e) => (e.kind === "call" ? `${e.tool}:${e.callId}` : ""));
    expect(calls).toContain("Grep:toolu_grep1");
    expect(calls).toContain("WebSearch:toolu_web1");
    expect(calls).toHaveLength(11);
  });

  test("parses a shell error's exit code", () => {
    const r = resultFor(events, "toolu_bash1");
    expect(r.status).toBe("error");
    expect(r.exitCode).toBe(2);
  });

  test("keeps an Edit precondition failure as an error without exit code", () => {
    const r = resultFor(events, "toolu_edit1");
    expect(r.status).toBe("error");
    expect(r.text).toContain("File has not been read yet");
    expect(r.exitCode).toBeNull();
  });

  test("classifies a user rejection as denied", () => {
    expect(resultFor(events, "toolu_bash2").status).toBe("denied");
  });

  test("strips system reminders from block-array results", () => {
    const r = resultFor(events, "toolu_read1");
    expect(r.text).toBe("1\tconst a = 1;");
    expect(r.status).toBe("ok");
  });

  test("reads persisted output path and shell success from a trusted toolUseResult", () => {
    const r = resultFor(events, "toolu_bash3");
    expect(r.persistedPath).toBe("C:\\Users\\fixture\\.claude\\projects\\x\\tool-results\\b1.txt");
    expect(r.exitCode).toBe(0);
    expect(r.interrupted).toBe(false);
  });

  test("ignores toolUseResult when a record holds several results", () => {
    const r = resultFor(events, "toolu_grep1");
    expect(r.interrupted).toBe(false);
    expect(r.exitCode).toBeNull();
  });

  test("emits titles, summaries, PRs and cost", () => {
    const kinds = events.map((e) => e.kind);
    expect(kinds.filter((k) => k === "title")).toHaveLength(2);
    expect(events.find((e) => e.kind === "summary")).toMatchObject({ source: "away", text: "Recap: tests fixed in alpha." });
    expect(events.find((e) => e.kind === "pr")).toMatchObject({ number: 7, repo: "example/alpha" });
    expect(events.find((e) => e.kind === "cost")).toMatchObject({ costUsd: 1.25, linesAdded: 10, linesRemoved: 2, durationMs: 60000 });
  });

  test("falls back to the context timestamp for records without one", () => {
    const title = events.find((e) => e.kind === "title");
    expect(title?.ts).toBe(MAIN.lastTs);
  });

  test("carries common fields from the record", () => {
    const first = events[0];
    expect(first).toMatchObject({ sessionId: SID, uuid: "a-u1", cwd: "C:\\Users\\fixture", branch: "main", version: "2.1.300" });
  });
});

describe("parseLine edge cases", () => {
  test("returns [] for malformed JSON, non-objects and unknown types", () => {
    expect(parseLine('{"type":"user","message":', MAIN)).toEqual([]);
    expect(parseLine("[1,2]", MAIN)).toEqual([]);
    expect(parseLine('{"no":"type"}', MAIN)).toEqual([]);
    expect(parseLine('{"sessionId":"s","type":"mystery"}', MAIN)).toEqual([]);
  });

  test("returns [] when no session id is known", () => {
    const line = JSON.stringify({ type: "user", message: { content: "hi" } });
    expect(parseLine(line, { sessionIdHint: null, sidechainFile: false, lastTs: null })).toEqual([]);
  });

  test("marks prompts in subagent transcripts as task prompts", () => {
    const events = parseFile(`${SID}/subagents/workflows/wf_x/agent-1.jsonl`, { ...MAIN, sidechainFile: true });
    expect(events[0]).toMatchObject({ kind: "prompt", source: "task", agentId: "agent-1" });
  });

  test("treats a record agentId as a sidechain even outside subagents/", () => {
    const line = JSON.stringify({ type: "user", sessionId: "s", agentId: "a9", message: { content: "do x" } });
    expect(parseLine(line, MAIN)[0]).toMatchObject({ source: "task" });
  });

  test("drops harness notices that are not human asks", () => {
    const mk = (content: string): string => JSON.stringify({ type: "user", sessionId: "s", message: { content } });
    expect(parseLine(mk("<artifact-content-authored-by-others/>\nThe summarized conversation included…"), MAIN)).toEqual([]);
    expect(parseLine(mk("[SYSTEM NOTIFICATION - NOT USER INPUT]\n<task-notification>…"), MAIN)).toEqual([]);
    expect(parseLine(mk("<some-future-notice />text"), MAIN)).toEqual([]);
    expect(parseLine(mk("<div>this html was pasted by a person</div>"), MAIN)[0]).toMatchObject({ kind: "prompt", source: "human" });
  });

  test("turns the post-compaction continuation message into a compact summary, not a prompt", () => {
    const recap = "This session is being continued from a previous conversation that ran out of context. Summary: built X.";
    const line = JSON.stringify({ type: "user", sessionId: "s", uuid: "u1", message: { content: recap } });
    expect(parseLine(line, MAIN)).toEqual([expect.objectContaining({ kind: "summary", source: "compact", text: recap })]);
    const blocks = JSON.stringify({ type: "user", sessionId: "s", message: { content: [{ type: "text", text: recap }] } });
    expect(parseLine(blocks, MAIN)[0]).toMatchObject({ kind: "summary", source: "compact" });
  });

  test("uses the file hint and leafUuid for legacy summaries", () => {
    const events = parseLine(JSON.stringify({ type: "summary", summary: "Old", leafUuid: "leaf" }), MAIN);
    expect(events[0]).toMatchObject({ kind: "summary", source: "legacy", uuid: "leaf", sessionId: SID });
  });

  test("handles string assistant content and drops empty text", () => {
    const mk = (content: unknown): string => JSON.stringify({ type: "assistant", sessionId: "s", message: { content } });
    expect(parseLine(mk("  hello "), MAIN)[0]).toMatchObject({ kind: "text", text: "hello" });
    expect(parseLine(mk("   "), MAIN)).toEqual([]);
    expect(parseLine(mk(42), MAIN)).toEqual([]);
  });

  test("defaults missing tool input to an empty object and skips nameless tool_use", () => {
    const line = JSON.stringify({
      type: "assistant",
      sessionId: "s",
      message: { content: [{ type: "tool_use", id: "t1", name: "X" }, { type: "tool_use", id: "t2" }, "junk"] },
    });
    expect(parseLine(line, MAIN)).toEqual([expect.objectContaining({ kind: "call", callId: "t1", input: {} })]);
  });

  test("drops slash markup without a command name and empty prompts", () => {
    const mk = (content: unknown): string => JSON.stringify({ type: "user", sessionId: "s", message: { content } });
    expect(parseLine(mk("<command-name> </command-name>"), MAIN)).toEqual([]);
    expect(parseLine(mk("<system-reminder>x</system-reminder>"), MAIN)).toEqual([]);
    expect(parseLine(mk({ weird: true }), MAIN)).toEqual([]);
    expect(parseLine(mk("<command-name>/clear</command-name>"), MAIN)[0]).toMatchObject({ source: "slash", text: "/clear" });
  });

  test("handles results with odd content and missing ids", () => {
    const line = JSON.stringify({
      type: "user",
      sessionId: "s",
      message: { content: [{ type: "tool_result", content: "x" }, { type: "tool_result", tool_use_id: "t", content: 5, is_error: true }] },
    });
    expect(parseLine(line, MAIN)).toEqual([expect.objectContaining({ callId: "t", text: "", status: "error" })]);
  });

  test("ignores empty titles, non-away system records and PRs without URL", () => {
    expect(parseLine(JSON.stringify({ type: "ai-title", aiTitle: " ", sessionId: "s" }), MAIN)).toEqual([]);
    expect(parseLine(JSON.stringify({ type: "custom-title", customTitle: "Mine", sessionId: "s" }), MAIN)[0]).toMatchObject({
      source: "custom",
    });
    expect(parseLine(JSON.stringify({ type: "system", subtype: "informational", content: "x", sessionId: "s" }), MAIN)).toEqual([]);
    expect(parseLine(JSON.stringify({ type: "pr-link", sessionId: "s" }), MAIN)).toEqual([]);
    expect(parseLine(JSON.stringify({ type: "summary", sessionId: "s" }), MAIN)).toEqual([]);
  });

  test("defaults missing cost numbers to zero", () => {
    expect(parseLine(JSON.stringify({ type: "cost-state", sessionId: "s" }), MAIN)[0]).toMatchObject({ costUsd: 0, durationMs: 0 });
  });

  test("detects persisted output from text when toolUseResult is absent", () => {
    const text = "<persisted-output>\nOutput too large (1KB). Full output saved to: C:/t/out.txt\n</persisted-output>";
    const line = JSON.stringify({ type: "user", sessionId: "s", message: { content: [{ type: "tool_result", tool_use_id: "t", content: text }] } });
    expect(parseLine(line, MAIN)[0]).toMatchObject({ persistedPath: "C:/t/out.txt" });
  });
});
