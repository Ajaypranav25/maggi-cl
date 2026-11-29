import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { openDb, type Database } from "../../src/store/db";
import { updateIndex, type IndexReport } from "../../src/store/indexer";
import { makeTempDir, type TempDir } from "../helpers";

const FIXTURE_CLAUDE = join(import.meta.dir, "../fixtures/transcripts");
const HOME = "C:/Users/fixture";
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const ALPHA = "C:/engram-fixture/alpha";

let tmp: TempDir;
let db: Database;
let mainPath: string;

beforeEach(() => {
  tmp = makeTempDir();
  cpSync(FIXTURE_CLAUDE, tmp.path, { recursive: true });
  mainPath = join(tmp.path, "projects", "C--Users-fixture", `${A}.jsonl`);
  db = openDb(":memory:");
});

afterEach(() => {
  db.close();
  tmp.cleanup();
});

function run(rebuild = false): IndexReport {
  return updateIndex(db, { claudeDir: tmp.path, home: HOME, rebuild });
}

function one<T>(sql: string, ...params: (string | number | null)[]): T {
  const row = db.query<T, (string | number | null)[]>(sql).get(...params);
  if (row === null) throw new Error(`no row for ${sql}`);
  return row;
}

function count(sql: string, ...params: (string | number | null)[]): number {
  return one<{ n: number }>(sql, ...params).n;
}

interface CallStatusRow {
  status: string;
  exit_code: number | null;
  result: string | null;
}

describe("updateIndex on the fixture transcripts", () => {
  test("reports what it read", () => {
    // Act
    const r = run();
    // Assert
    expect(r).toMatchObject({ filesSeen: 4, filesUpdated: 4, callsAdded: 12, notesAdded: 11, sessionsTouched: 3 });
    expect(r.linesParsed).toBe(40);
    expect(r.bytesRead).toBeGreaterThan(1000);
  });

  test("stores call statuses, exit codes and results", () => {
    run();
    const status = (id: string): CallStatusRow =>
      one<CallStatusRow>("SELECT status, exit_code, result FROM calls WHERE id = ?", id);
    expect(status("toolu_bash1")).toMatchObject({ status: "error", exit_code: 2 });
    expect(status("toolu_edit1").result).toContain("File has not been read yet");
    expect(status("toolu_edit2")).toMatchObject({ status: "ok", exit_code: null });
    expect(status("toolu_bash2").status).toBe("denied");
    expect(status("toolu_bash3")).toMatchObject({ status: "ok", exit_code: 0 });
    expect(status("toolu_sub1")).toMatchObject({ status: "ok", exit_code: 0 });
    expect(status("toolu_write1").status).toBe("pending");
  });

  test("stores targets, attribution and clipped inputs", () => {
    run();
    const c = (id: string): { target: string; project: string | null; input: string; agent_id: string | null } =>
      one("SELECT target, project, input, agent_id FROM calls WHERE id = ?", id);
    expect(c("toolu_edit1")).toMatchObject({ target: `${ALPHA}/app.ts`, project: ALPHA });
    expect(c("toolu_bash1").project).toBe(ALPHA);
    expect(c("toolu_bash3").project).toBe(HOME);
    expect(c("toolu_grep1")).toMatchObject({ target: "TODO", project: ALPHA });
    expect(c("toolu_sub1")).toMatchObject({ project: "C:/engram-fixture/beta", agent_id: "agent-1" });
    expect(JSON.parse(c("toolu_write1").input).content).toHaveLength(300);
    expect(c("toolu_mcp1").target).toHaveLength(300);
  });

  test("builds session aggregates with title precedence and primary project", () => {
    run();
    const a = one<Record<string, unknown>>("SELECT * FROM sessions WHERE id = ?", A);
    expect(a).toMatchObject({
      title: "Fixing alpha build",
      title_source: "ai",
      first_prompt: "Fix the failing build in alpha",
      project: ALPHA,
      cwd: "C:\\Users\\fixture",
      branch: "main",
      cost_usd: 1.25,
      lines_added: 10,
      duration_ms: 60000,
      n_prompts: 4,
      n_calls: 12,
      n_errors: 2,
      n_agents: 1,
    });
    expect(String(a.first_ts) < String(a.last_ts)).toBe(true);
    expect(one<{ title: string; title_source: string }>("SELECT title, title_source FROM sessions WHERE id LIKE 'bbbb%'")).toEqual({
      title: "My custom B",
      title_source: "custom",
    });
    expect(one<{ title_source: string; project: string | null }>("SELECT title_source, project FROM sessions WHERE id LIKE 'cccc%'")).toEqual({
      title_source: "prompt",
      project: null,
    });
  });

  test("writes notes with suffixed uuids and FTS docs per the mapping", () => {
    run();
    expect(count("SELECT COUNT(*) AS n FROM notes WHERE uuid = 'a-u13#1'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM notes WHERE kind = 'task'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM notes WHERE kind = 'summary'")).toBe(2);
    const kinds = db.query<{ kind: string; n: number }, []>("SELECT kind, COUNT(*) AS n FROM fts GROUP BY kind ORDER BY kind").all();
    expect(Object.fromEntries(kinds.map((k) => [k.kind, k.n]))).toEqual({
      call: 1,
      command: 4,
      edit: 4,
      error: 2,
      prompt: 5,
      slash: 1,
      summary: 2,
      task: 1,
      text: 2,
    });
    expect(count("SELECT COUNT(*) AS n FROM fts WHERE fts MATCH 'read' AND kind = 'error'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM prs")).toBe(1);
  });

  test("a second run with no changes does nothing", () => {
    run();
    const r = run();
    expect(r).toMatchObject({ filesUpdated: 0, callsAdded: 0, notesAdded: 0, bytesRead: 0, sessionsTouched: 0 });
  });

  test("rebuild re-reads everything", () => {
    run();
    const r = run(true);
    expect(r.callsAdded).toBe(12);
    expect(count("SELECT COUNT(*) AS n FROM calls")).toBe(12);
  });
});

describe("incremental updates", () => {
  test("applies results that arrive in a later run and ignores a partial last line", () => {
    // Arrange: cut the main transcript right after the first Bash call, plus half a line.
    const full = readFileSync(mainPath, "utf8");
    const cut = full.indexOf("\n", full.indexOf("toolu_bash1")) + 1;
    writeFileSync(mainPath, `${full.slice(0, cut)}{"type":"user","sess`);
    const first = run();
    expect(one<CallStatusRow>("SELECT status FROM calls WHERE id = 'toolu_bash1'").status).toBe("pending");
    // Act
    writeFileSync(mainPath, full);
    const second = run();
    // Assert
    expect(one<CallStatusRow>("SELECT status, exit_code FROM calls WHERE id = 'toolu_bash1'")).toMatchObject({ status: "error", exit_code: 2 });
    expect(first.callsAdded + second.callsAdded).toBe(12);
    expect(count("SELECT COUNT(*) AS n FROM calls")).toBe(12);
    expect(count("SELECT COUNT(*) AS n FROM fts WHERE kind = 'error'")).toBe(2);
    expect(one<{ n_errors: number }>("SELECT n_errors FROM sessions WHERE id = ?", A).n_errors).toBe(2);
  });

  test("attributes a later note to the project of the stream's latest call", () => {
    run();
    appendFileSync(
      mainPath,
      `${JSON.stringify({ type: "user", uuid: "late-1", sessionId: A, cwd: HOME, timestamp: "2026-11-02T00:00:00.000Z", message: { content: "and now?" } })}\n`,
    );
    const r = run();
    expect(r).toMatchObject({ filesUpdated: 1, notesAdded: 1, linesParsed: 1 });
    expect(one<{ project: string }>("SELECT project FROM notes WHERE uuid = 'late-1'").project).toBe(HOME);
    expect(one<{ last_ts: string }>("SELECT last_ts FROM sessions WHERE id = ?", A).last_ts).toBe("2026-11-02T00:00:00.000Z");
  });

  test("a truncated transcript resets its session and is re-read from zero", () => {
    run();
    const lines = readFileSync(mainPath, "utf8").split("\n");
    writeFileSync(mainPath, `${lines.slice(0, 6).join("\n")}\n`);
    run();
    expect(count("SELECT COUNT(*) AS n FROM calls WHERE session_id = ?", A)).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM calls WHERE id = 'toolu_sub1'")).toBe(1);
    expect(one<{ n_calls: number; title: string }>("SELECT n_calls, title FROM sessions WHERE id = ?", A)).toEqual({
      n_calls: 2,
      title: "Fix the failing build in alpha",
    });
    expect(count("SELECT COUNT(*) AS n FROM prs")).toBe(0);
  });

  test("a rewritten transcript (old offset no longer on a line boundary) is re-read", () => {
    run();
    const full = readFileSync(mainPath, "utf8");
    writeFileSync(mainPath, `{"type":"mode","mode":"normal","sessionId":"${A}"}\n${full}`);
    const r = run();
    expect(r.callsAdded).toBe(12);
    expect(count("SELECT COUNT(*) AS n FROM calls")).toBe(12);
    expect(count("SELECT COUNT(*) AS n FROM fts WHERE kind = 'command'")).toBe(4);
  });

  test("reports progress per updated file", () => {
    const messages: string[] = [];
    updateIndex(db, { claudeDir: tmp.path, home: HOME, onProgress: (m) => messages.push(m) });
    expect(messages).toHaveLength(4);
  });
});
