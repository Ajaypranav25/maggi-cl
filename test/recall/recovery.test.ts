import { describe, expect, test } from "bun:test";
import { findRecovery, isCheckCommand, recoverFrom, recoveryPattern, textSimilarity } from "../../src/recall/recovery";
import { getCall } from "../../src/recall/rows";
import type { CallRow, CallStatus } from "../../src/store/schema";
import { scenario } from "./fixture";

let seq = 0;
function call(tool: string, target: string, status: CallStatus = "ok", input: Record<string, unknown> = {}): CallRow {
  seq += 10;
  return {
    id: `c${seq}`,
    file_id: 1,
    session_id: "s",
    agent_id: null,
    seq,
    ts: null,
    tool,
    target,
    input: JSON.stringify(input),
    cwd: null,
    project: "C:/app",
    status,
    exit_code: null,
    result: null,
    result_ts: null,
  };
}

describe("recoverFrom", () => {
  test("a shell failure is resolved by the same command after edits", () => {
    const failure = call("Bash", "cd /c/app && npm run build", "error");
    const edit = call("Edit", "C:/app/tsconfig.json");
    const look = call("Bash", "cat tsconfig.json");
    const ok = call("Bash", "npm run build 2>&1 | tail -3");
    const r = recoverFrom(failure, [look, edit, ok]);
    expect(r.outcome).toBe("resolved");
    expect(r.resolvedBy?.id).toBe(ok.id);
    expect(r.actions.map((a) => a.id)).toEqual([edit.id]);
    expect(r.gap).toBe(2);
    expect(recoveryPattern(failure, r)).toBe("edit other file → retry");
  });
  test("counts failed retries before success", () => {
    const failure = call("Bash", "bun test", "error");
    const r = recoverFrom(failure, [call("Bash", "bun test", "error"), call("Bash", "bun test", "error"), call("Bash", "bun test")]);
    expect(r.retries).toBe(2);
    expect(recoveryPattern(failure, r)).toBe("retried ×3");
  });
  test("a same-family success is a workaround", () => {
    const failure = call("Bash", "npx vitest run src/a.test.ts", "error");
    const r = recoverFrom(failure, [call("Bash", "npm install -D vitest"), call("Bash", "npx vitest run")]);
    expect(r.outcome).toBe("worked-around");
    expect(r.actions).toHaveLength(1);
    expect(recoveryPattern(failure, r)).toBe("$ npm install → different approach");
  });
  test("an Edit failure recovered by reading the same file first", () => {
    const failure = call("Edit", "C:/app/a.ts", "error");
    const r = recoverFrom(failure, [call("Read", "c:\\app\\a.ts"), call("Edit", "C:/app/a.ts")]);
    expect(r.outcome).toBe("resolved");
    expect(r.actions.map((a) => a.tool)).toEqual(["Read"]);
    expect(recoveryPattern(failure, r)).toBe("Read same file → retry");
  });
  test("immediate success and non-shell tools", () => {
    const failure = call("WebFetch", "https://x.dev", "error");
    const r = recoverFrom(failure, [call("WebFetch", "https://x.dev")]);
    expect(recoveryPattern(failure, r)).toBe("immediate retry");
    const other = recoverFrom(failure, [call("WebFetch", "https://y.dev")]);
    expect(other.outcome).toBe("worked-around");
  });
  test("generic and inline-script families never count as a workaround", () => {
    const heredoc = call("Bash", "cat > a.py <<'EOF'\nimport pymupdf\nEOF\npython a.py", "error");
    expect(recoverFrom(heredoc, [call("Bash", "cat > b.js <<'EOF'\nconsole.log(1)\nEOF")]).outcome).toBe("unresolved");
    const inline = call("Bash", "python -c 'import fitz; print(fitz.version)'", "error");
    expect(recoverFrom(inline, [call("Bash", "python -c 'print(42)'")]).outcome).toBe("unresolved");
  });
  test("an inline script with the same first line resolves only when its body is similar", () => {
    const failure = call("Bash", "python - <<'EOF'\nimport json\ndata = json.load(open('a.json'))\nprint(data['k'])\nEOF", "error");
    const edited = call("Bash", "python - <<'EOF'\nimport json\ndata = json.load(open('a.json', encoding='utf-8'))\nprint(data['k'])\nEOF");
    const unrelated = call("Bash", "python - <<'EOF'\nfrom pathlib import Path\nfor p in Path('.').glob('*.md'): print(p)\nEOF");
    expect(recoverFrom(failure, [unrelated]).outcome).toBe("unresolved");
    expect(recoverFrom(failure, [unrelated, edited]).resolvedBy?.id).toBe(edited.id);
  });
  test("a --help or read-only probe never counts as working around a failure", () => {
    const failure = call("Bash", "vercel api /v9/projects/x -X PATCH -d '{\"a\":1}'", "error");
    const probe = call("Bash", "vercel api --help | grep input");
    const real = call("Bash", "echo '{\"a\":1}' | vercel api /v9/projects/x -X PATCH --input -");
    const r = recoverFrom(failure, [probe, real]);
    expect(r.resolvedBy?.id).toBe(real.id);
    expect(r.outcome).toBe("worked-around");
  });
  test("a probe can resolve a failed probe", () => {
    const failure = call("Bash", "git status", "error");
    expect(recoverFrom(failure, [call("Bash", "git status")]).outcome).toBe("resolved");
  });
  test("the same script with different interpreter flags is the same action", () => {
    const failure = call("Bash", "python -I tools/info.py --all", "error");
    expect(recoverFrom(failure, [call("Bash", "python -E -P tools/info.py --all")]).outcome).toBe("resolved");
  });
  test("a failed heredoc write is resolved by a later Write of the same file", () => {
    const failure = call("Bash", "cat > src/x.ts <<'EOF'\nconst a = 'it's';\nEOF", "error");
    const r = recoverFrom(failure, [call("Write", "C:/app/src/x.ts")]);
    expect(r.outcome).toBe("resolved");
    expect(recoverFrom(failure, [call("Write", "C:/app/src/other.ts")]).outcome).toBe("unresolved");
  });
  test("a failed chain is not 'worked around' by a sibling run of one link", () => {
    const failure = call("Bash", "npx vitest run src/a && npx prettier --check .", "error");
    expect(recoverFrom(failure, [call("Bash", "npx vitest run src/b")]).outcome).toBe("unresolved");
  });
  test("checks (tests, lint, typecheck) are not listed as changes", () => {
    const failure = call("Bash", "bun run build", "error");
    const edit = call("Edit", "C:/app/a.ts");
    const r = recoverFrom(failure, [call("Bash", "bun test"), call("Bash", "npx tsc --noEmit"), edit, call("Bash", "bun run build")]);
    expect(r.actions.map((a) => a.id)).toEqual([edit.id]);
  });
  test("isCheckCommand looks at the program, not at any word", () => {
    expect(["bun test", "npx vitest run x", "npm run lint", "npx tsc --noEmit", "npx prettier --check .", "cargo clippy", "python -m pytest -x"].map(isCheckCommand)).toEqual([true, true, true, true, true, true, true]);
    expect(["npm install -D vitest", "npx prettier --write .", "bun run build", "git commit -m 'fix tests'"].map(isCheckCommand)).toEqual([false, false, false, false]);
  });
  test("textSimilarity", () => {
    expect(textSimilarity("import json load", "import json load")).toBe(1);
    expect(textSimilarity("", "x")).toBe(0);
  });
  test("unresolved keeps a few of the following mutating actions", () => {
    const failure = call("Bash", "make deploy", "error");
    const following = [call("Bash", "ls"), ...Array.from({ length: 6 }, (_, i) => call("Edit", `C:/app/f${i}.ts`)), call("Bash", "git commit -m x")];
    const r = recoverFrom(failure, following);
    expect(r.outcome).toBe("unresolved");
    expect(r.resolvedBy).toBeNull();
    expect(r.actions).toHaveLength(4);
    expect(recoveryPattern(failure, r)).toBe("no recovery in view");
  });
  test("edit of the same file then retry, and other-tool first actions", () => {
    const failure = call("Edit", "C:/app/a.ts", "error");
    const r = recoverFrom(failure, [call("Write", "C:/app/a.ts")]);
    expect(r.outcome).toBe("resolved");
    const shellFail = call("Bash", "bun test", "error");
    const viaAgent = recoverFrom(shellFail, [call("Bash", "bun install"), call("Bash", "bun test")]);
    expect(recoveryPattern(shellFail, viaAgent)).toBe("$ bun install → retry");
  });
});

describe("findRecovery against the index", () => {
  test("links the TS2307 failure to the build that later passed", () => {
    const f = scenario();
    const failure = getCall(f.db, "s1-build-fail");
    expect(failure).not.toBeNull();
    const r = findRecovery(f.db, failure as CallRow);
    expect(r.outcome).toBe("resolved");
    expect(r.resolvedBy?.id).toBe("s1-build-ok");
    expect(r.actions.map((a) => a.id)).toEqual(["s1-edit-tsconfig"]);
  });
});
