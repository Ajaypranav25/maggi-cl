import { describe, expect, test } from "bun:test";
import { compactDiff, describeCall, inputDelta, projectName, relPath, statusMark } from "../../src/recall/render";
import type { CallRow } from "../../src/store/schema";

const HOME = "C:/Users/me";

function row(tool: string, target: string, input: Record<string, unknown>): CallRow {
  return {
    id: "x", file_id: 1, session_id: "s", agent_id: null, seq: 1, ts: null, tool, target,
    input: JSON.stringify(input), cwd: null, project: "C:/repo", status: "ok", exit_code: 0, result: null, result_ts: null,
  };
}

describe("compactDiff", () => {
  test("shows only the changed middle with context", () => {
    expect(compactDiff('"moduleResolution": "node",', '"moduleResolution": "bundler",')).toBe('"moduleResolution": "[node → bundler]",');
  });
  test("handles pure insertions and deletions", () => {
    expect(compactDiff("ab", "aXb")).toBe("a[+X]b");
    expect(compactDiff("aXb", "ab")).toBe("a[-X]b");
  });
  test("elides long shared context", () => {
    const pre = "x".repeat(40);
    expect(compactDiff(`${pre}A${"y".repeat(30)}`, `${pre}B${"y".repeat(30)}`)).toBe(`…${"x".repeat(24)}[A → B]${"y".repeat(12)}…`);
  });
});

describe("describeCall", () => {
  test("shell calls show the normalized command", () => {
    expect(describeCall(row("Bash", "cd /c/repo && bun test 2>&1 | tail -3", {}), "C:/repo", HOME)).toBe("$ bun test");
  });
  test("edits show a compact diff relative to the project", () => {
    const edit = row("Edit", "C:/repo/src/a.ts", { old_string: "return 4", new_string: "return 3" });
    expect(describeCall(edit, "C:/repo", HOME)).toBe("Edit src/a.ts: return [4 → 3]");
    expect(describeCall(row("Edit", "C:/repo/a.ts", {}), "C:/repo", HOME)).toBe("Edit a.ts");
  });
  test("other tools", () => {
    expect(describeCall(row("MultiEdit", "C:/repo/a.ts", { edits: [{}, {}] }), "C:/repo", HOME)).toBe("MultiEdit a.ts (2 edits)");
    expect(describeCall(row("Write", "C:/elsewhere/b.md", {}), "C:/repo", HOME)).toBe("Write C:/elsewhere/b.md");
    expect(describeCall(row("WebFetch", "https://example.com", {}), null, HOME)).toBe("WebFetch https://example.com");
    expect(describeCall({ ...row("Grep", "x", {}), input: "not json" }, null, HOME)).toBe("Grep x");
  });
});

describe("inputDelta", () => {
  test("names the parameters that changed between a failure and its successful retry", () => {
    const failed = row("Read", "C:/repo/big.html", { file_path: "C:/repo/big.html", limit: 2000 });
    const retried = row("Read", "C:/repo/big.html", { file_path: "C:/repo/big.html", offset: 2971, limit: 400 });
    expect(inputDelta(failed, retried)).toBe(" (+offset 2971, limit 2000 → 400)");
    expect(inputDelta(retried, failed)).toBe(" (limit 400 → 2000, -offset)");
  });
  test("is empty for shell tools, different tools, or identical inputs", () => {
    const a = row("Bash", "ls", { command: "ls" });
    expect(inputDelta(a, row("Bash", "ls -la", { command: "ls -la" }))).toBe("");
    expect(inputDelta(row("Read", "x", {}), row("Grep", "x", {}))).toBe("");
    expect(inputDelta(row("Read", "x", { limit: 5 }), row("Read", "x", { limit: 5 }))).toBe("");
  });
});

describe("paths and marks", () => {
  test("projectName and relPath", () => {
    expect(projectName("C:/gitrepos/app", HOME)).toBe("app");
    expect(projectName("c:/users/ME", HOME)).toBe("~");
    expect(projectName(null, HOME)).toBe("(none)");
    expect(relPath("C:/repo/src/a.ts", "C:/repo", HOME)).toBe("src/a.ts");
    expect(relPath("C:/repo", "C:/repo", HOME)).toBe("repo");
    expect(relPath("C:/Users/me/notes/x.md", HOME, HOME)).toBe("~/notes/x.md");
    expect(relPath(null, null, HOME)).toBe("?");
  });
  test("statusMark", () => {
    expect([statusMark("ok"), statusMark("error"), statusMark("denied"), statusMark("pending")]).toEqual(["✓", "✗", "⊘", "…"]);
  });
});
