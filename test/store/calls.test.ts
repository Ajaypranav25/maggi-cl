import { describe, expect, test } from "bun:test";
import { ProjectResolver, type PathProbe } from "../../src/core/paths";
import { callTarget, compactInput, describeCall, errorDoc, storedExitCode, storedResult } from "../../src/store/calls";
import type { ToolCallEvent } from "../../src/transcripts/types";

const HOME = "C:/Users/me";
const repoProbe: PathProbe = { exists: (p) => p === "C:/work/repo/.git" };
const resolver = (): ProjectResolver => new ProjectResolver(HOME, repoProbe, true);

function call(tool: string, input: Record<string, unknown>, cwd: string | null = "C:\\Users\\me"): ToolCallEvent {
  return { kind: "call", callId: "t1", tool, input, sessionId: "s", agentId: null, uuid: null, ts: null, cwd, branch: null, version: null };
}

describe("callTarget", () => {
  test("picks the field each tool family is known by", () => {
    // Arrange
    const cases: [string, Record<string, unknown>, string | null][] = [
      ["Bash", { command: "ls -la" }, "ls -la"],
      ["Read", { file_path: "C:\\work\\repo\\a.ts" }, "C:/work/repo/a.ts"],
      ["NotebookEdit", { notebook_path: "C:/work/n.ipynb" }, "C:/work/n.ipynb"],
      ["Grep", { pattern: "TODO" }, "TODO"],
      ["WebFetch", { url: "https://x" }, "https://x"],
      ["WebSearch", { query: "q" }, "q"],
      ["Agent", { description: "explore" }, "explore"],
      ["Skill", { skill: "pdf" }, "pdf"],
      ["Workflow", { description: "wf" }, "wf"],
      ["Workflow", { name: "n", description: "wf" }, "n"],
      ["Read", {}, null],
    ];
    // Act / Assert
    for (const [tool, input, expected] of cases) expect(callTarget(tool, input, "C:/Users/me")).toBe(expected);
  });

  test("falls back to clipped compact JSON for other tools", () => {
    const t = callTarget("mcp__x__y", { blob: "z".repeat(1000) }, null);
    expect(t?.length).toBe(300);
    expect(t?.startsWith('{"blob":"zzz')).toBe(true);
  });
});

describe("compactInput", () => {
  test("clips long strings deeply and Write content harder", () => {
    const deep = JSON.parse(compactInput("X", { a: ["y".repeat(2000)], b: { c: "q".repeat(1600) }, n: 1 }));
    expect(deep.a[0]).toHaveLength(1500);
    expect(deep.b.c).toHaveLength(1500);
    expect(deep.n).toBe(1);
    expect(JSON.parse(compactInput("Write", { content: "w".repeat(500) })).content).toHaveLength(300);
  });
});

describe("describeCall", () => {
  test("attributes shell commands through their cd prefix", () => {
    const f = describeCall(call("Bash", { command: "cd C:/work/repo/src && bun test" }), resolver());
    expect(f.project).toBe("C:/work/repo");
    expect(f.doc).toEqual({ kind: "command", text: "cd C:/work/repo/src && bun test" });
  });

  test("falls back to the cwd for shell commands without cd", () => {
    expect(describeCall(call("PowerShell", { command: "dir" }), resolver()).project).toBe(HOME);
  });

  test("attributes file tools by path and builds edit docs", () => {
    const f = describeCall(
      call("MultiEdit", { file_path: "C:/work/repo/a.ts", edits: [{ new_string: "one" }, { new_string: "two" }, null] }),
      resolver(),
    );
    expect(f.project).toBe("C:/work/repo");
    expect(f.doc).toEqual({ kind: "edit", text: "C:/work/repo/a.ts\none\ntwo" });
    const nb = describeCall(call("NotebookEdit", { notebook_path: "C:/work/repo/n.ipynb", new_source: "x=1" }), resolver());
    expect(nb.doc?.text).toBe("C:/work/repo/n.ipynb\nx=1");
    expect(nb.project).toBe("C:/work/repo");
  });

  test("attributes Grep by its path, else the cwd", () => {
    expect(describeCall(call("Grep", { pattern: "x", path: "C:/work/repo" }), resolver()).project).toBe("C:/work/repo");
    expect(describeCall(call("Glob", { pattern: "*.ts" }, "C:/work/repo"), resolver()).project).toBe("C:/work/repo");
  });

  test("gives web and agent tools a call doc and other tools none", () => {
    expect(describeCall(call("WebSearch", { query: "q" }), resolver()).doc).toEqual({ kind: "call", text: "q" });
    expect(describeCall(call("TodoWrite", { todos: [] }), resolver()).doc).toBeNull();
    expect(describeCall(call("Agent", {}), resolver()).doc).toBeNull();
  });
});

describe("result helpers", () => {
  test("stores error heads and success head+tail", () => {
    expect(storedResult("error", "e".repeat(5000))).toHaveLength(4000);
    const ok = storedResult("ok", `${"a".repeat(1000)}${"b".repeat(1000)}`);
    expect(ok).toContain("chars elided");
    expect(ok.endsWith("b".repeat(400))).toBe(true);
  });

  test("derives exit codes for shell tools only", () => {
    expect(storedExitCode("Bash", "ok", null)).toBe(0);
    expect(storedExitCode("Bash", "error", 2)).toBe(2);
    expect(storedExitCode("PowerShell", "denied", null)).toBeNull();
    expect(storedExitCode("Read", "ok", 0)).toBeNull();
  });

  test("builds error docs from tool, target and the error head", () => {
    expect(errorDoc("Edit", "C:/a.ts", "boom")).toEqual({ kind: "error", text: "Edit C:/a.ts\nboom" });
    expect(errorDoc("X", null, "z".repeat(3000)).text).toHaveLength(2 + 2000 + 1);
  });
});
