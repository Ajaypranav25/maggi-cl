/**
 * A small but realistic index: two projects, four sessions (one "current"),
 * failures with recoveries, notes, a PR. FTS docs mirror the indexer mapping.
 */
import { openDb, type Database } from "../../src/store/db";
import type { CallStatus, NoteKind } from "../../src/store/schema";

export const HOME = "C:/Users/me";
export const APP = "C:/gitrepos/app";
export const SITE = "C:/gitrepos/site";
export const S1 = "11111111-aaaa-4aaa-8aaa-000000000001";
export const S2 = "22222222-bbbb-4bbb-8bbb-000000000002";
export const S3 = "33333333-cccc-4ccc-8ccc-000000000003";
export const SC = "cccccccc-dddd-4ddd-8ddd-00000000000c";
export const NOT_READ = "<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>";
export const TS2307 = "Exit code 2\nsrc/main.ts(3,20): error TS2307: Cannot find module './lexer.js' or its corresponding type declarations.";

interface CallSeed {
  readonly id: string;
  readonly session: string;
  readonly file: number;
  readonly seq: number;
  readonly ts: string;
  readonly tool: string;
  readonly target: string;
  readonly project: string | null;
  readonly status?: CallStatus;
  readonly exit?: number | null;
  readonly result?: string;
  readonly input?: Record<string, unknown>;
  readonly agent?: string | null;
}

interface NoteSeed {
  readonly session: string;
  readonly file: number;
  readonly seq: number;
  readonly ts: string;
  readonly kind: NoteKind;
  readonly text: string;
  readonly project: string | null;
  readonly agent?: string | null;
}

const SHELL = new Set(["Bash", "PowerShell"]);
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export class Fixture {
  readonly db: Database;
  private noteId = 0;

  constructor(path: string = ":memory:") {
    this.db = openDb(path);
  }

  session(id: string, title: string, firstTs: string, lastTs: string, project: string | null, extra: { cost?: number } = {}): this {
    this.db
      .query(
        `INSERT INTO sessions (id, first_ts, last_ts, title, title_source, first_prompt, cwd, branch, version, project, cost_usd, n_prompts, n_calls, n_errors, n_agents)
         VALUES (?, ?, ?, ?, 'ai', ?, ?, 'main', '2.1.0', ?, ?, 0, 0, 0, 0)`,
      )
      .run(id, firstTs, lastTs, title, title.toLowerCase(), HOME, project, extra.cost ?? null);
    return this;
  }

  call(c: CallSeed): this {
    const status = c.status ?? "ok";
    const input = JSON.stringify(c.input ?? (SHELL.has(c.tool) ? { command: c.target } : { file_path: c.target }));
    this.db
      .query(
        `INSERT INTO calls (id, file_id, session_id, agent_id, seq, ts, tool, target, input, cwd, project, status, exit_code, result, result_ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(c.id, c.file, c.session, c.agent ?? null, c.seq, c.ts, c.tool, c.target, input, HOME, c.project, status, c.exit ?? (SHELL.has(c.tool) ? (status === "ok" ? 0 : null) : null), c.result ?? "", c.ts);
    const doc = (kind: string, text: string): void => {
      this.db
        .query("INSERT INTO fts (text, kind, ref, session_id, project, ts, file_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(text, kind, `c:${c.id}`, c.session, c.project, c.ts, c.file);
    };
    if (SHELL.has(c.tool)) doc("command", c.target);
    if (EDITS.has(c.tool)) doc("edit", `${c.target}\n${String(c.input?.new_string ?? c.input?.content ?? "")}`);
    if (status === "error") doc("error", `${c.tool} ${c.target}\n${c.result ?? ""}`);
    return this;
  }

  note(n: NoteSeed): this {
    this.noteId++;
    this.db
      .query("INSERT INTO notes (id, uuid, file_id, session_id, agent_id, seq, ts, kind, project, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(this.noteId, `u-${this.noteId}`, n.file, n.session, n.agent ?? null, n.seq, n.ts, n.kind, n.project, n.text);
    this.db
      .query("INSERT INTO fts (text, kind, ref, session_id, project, ts, file_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(n.text, n.kind, `n:${this.noteId}`, n.session, n.project, n.ts, n.file);
    return this;
  }

  pr(session: string, url: string, num: number, ts: string): this {
    this.db.query("INSERT INTO prs (session_id, url, number, repo, ts) VALUES (?, ?, ?, 'me/app', ?)").run(session, url, num, ts);
    return this;
  }

  /** Recompute session counters the way the indexer does. */
  finalize(): this {
    this.db.run(`UPDATE sessions SET
      n_calls = (SELECT count(*) FROM calls WHERE session_id = sessions.id),
      n_errors = (SELECT count(*) FROM calls WHERE session_id = sessions.id AND status = 'error'),
      n_prompts = (SELECT count(*) FROM notes WHERE session_id = sessions.id AND kind IN ('prompt','slash')),
      n_agents = (SELECT count(DISTINCT agent_id) FROM calls WHERE session_id = sessions.id)`);
    return this;
  }
}

/** The shared scenario used across recall tests. */
export function scenario(path: string = ":memory:"): Fixture {
  const f = new Fixture(path);
  const t = (d: string, hhmm: string): string => `2026-11-${d}T${hhmm}:00.000Z`;
  f.session(S1, "Set up app build", t("10", "09:00"), t("10", "10:00"), APP, { cost: 1.5 })
    .note({ session: S1, file: 1, seq: 10, ts: t("10", "09:00"), kind: "prompt", text: "make the build work", project: APP })
    .call({ id: "s1-build-fail", session: S1, file: 1, seq: 20, ts: t("10", "09:01"), tool: "Bash", target: "cd /c/gitrepos/app && bun run build", project: APP, status: "error", exit: 2, result: TS2307 })
    .call({ id: "s1-read-tsconfig", session: S1, file: 1, seq: 30, ts: t("10", "09:02"), tool: "Read", target: `${APP}/tsconfig.json`, project: APP })
    .call({ id: "s1-edit-tsconfig", session: S1, file: 1, seq: 40, ts: t("10", "09:03"), tool: "Edit", target: `${APP}/tsconfig.json`, project: APP, input: { file_path: `${APP}/tsconfig.json`, old_string: '"moduleResolution": "node",', new_string: '"moduleResolution": "bundler",' } })
    .call({ id: "s1-build-ok", session: S1, file: 1, seq: 50, ts: t("10", "09:04"), tool: "Bash", target: "cd /c/gitrepos/app && bun run build 2>&1 | tail -5", project: APP })
    .call({ id: "s1-test-ok", session: S1, file: 1, seq: 60, ts: t("10", "09:05"), tool: "Bash", target: "cd /c/gitrepos/app && bun test", project: APP })
    .call({ id: "s1-edit-unread", session: S1, file: 1, seq: 70, ts: t("10", "09:06"), tool: "Edit", target: `${APP}/src/a.ts`, project: APP, status: "error", result: NOT_READ, input: { file_path: `${APP}/src/a.ts`, old_string: "x", new_string: "y" } })
    .call({ id: "s1-read-a", session: S1, file: 1, seq: 80, ts: t("10", "09:07"), tool: "Read", target: `${APP}/src/a.ts`, project: APP })
    .call({ id: "s1-edit-a", session: S1, file: 1, seq: 90, ts: t("10", "09:08"), tool: "Edit", target: `${APP}/src/a.ts`, project: APP, input: { file_path: `${APP}/src/a.ts`, old_string: "const x = 1;", new_string: "const x = 2;" } })
    .note({ session: S1, file: 1, seq: 95, ts: t("10", "09:09"), kind: "text", text: "Build fixed by switching moduleResolution to bundler.", project: APP });
  f.session(S2, "Add lexer tests", t("20", "09:00"), t("20", "10:00"), APP)
    .note({ session: S2, file: 2, seq: 10, ts: t("20", "09:00"), kind: "prompt", text: "add tests for the lexer", project: APP })
    .call({ id: "s2-write-unread", session: S2, file: 2, seq: 20, ts: t("20", "09:01"), tool: "Write", target: `${APP}/test/lexer.test.ts`, project: APP, status: "error", result: NOT_READ, input: { file_path: `${APP}/test/lexer.test.ts`, content: "test()" } })
    .call({ id: "s2-read", session: S2, file: 2, seq: 30, ts: t("20", "09:02"), tool: "Read", target: `${APP}/test/lexer.test.ts`, project: APP })
    .call({ id: "s2-write", session: S2, file: 2, seq: 40, ts: t("20", "09:03"), tool: "Write", target: `${APP}/test/lexer.test.ts`, project: APP, input: { file_path: `${APP}/test/lexer.test.ts`, content: "test('lexes', () => {})" } })
    .call({ id: "s2-test-fail", session: S2, file: 2, seq: 50, ts: t("20", "09:04"), tool: "Bash", target: "bun test", project: APP, status: "error", exit: 1, result: "Exit code 1\nerror: expect(received).toBe(expected)\nExpected: 3\nReceived: 4" })
    .call({ id: "s2-edit-lexer", session: S2, file: 2, seq: 60, ts: t("20", "09:05"), tool: "Edit", target: `${APP}/src/lexer.ts`, project: APP, input: { file_path: `${APP}/src/lexer.ts`, old_string: "return 4", new_string: "return 3" } })
    .call({ id: "s2-test-ok", session: S2, file: 2, seq: 70, ts: t("20", "09:06"), tool: "Bash", target: "bun test", project: APP })
    .note({ session: S2, file: 2, seq: 80, ts: t("20", "09:07"), kind: "summary", text: "Lexer tests pass; next: publish the package.", project: APP })
    .pr(S2, "https://github.com/me/app/pull/3", 3, t("20", "09:30"));
  f.session(S3, "Site tweaks", t("25", "09:00"), t("25", "10:00"), SITE)
    .note({ session: S3, file: 3, seq: 10, ts: t("25", "09:00"), kind: "prompt", text: "tweak the site header", project: SITE })
    .call({ id: "s3-dev", session: S3, file: 3, seq: 20, ts: t("25", "09:01"), tool: "Bash", target: "cd /c/gitrepos/site && npm run dev", project: SITE })
    .call({ id: "s3-grep", session: S3, file: 3, seq: 30, ts: t("25", "09:02"), tool: "Bash", target: "grep -rn header src", project: SITE, status: "error", exit: 1, result: "Exit code 1" })
    .call({ id: "s3-edit-unread", session: S3, file: 3, seq: 40, ts: t("25", "09:03"), tool: "Edit", target: `${SITE}/index.html`, project: SITE, status: "error", result: NOT_READ })
    .call({ id: "s3-read", session: S3, file: 3, seq: 50, ts: t("25", "09:04"), tool: "Read", target: `${SITE}/index.html`, project: SITE })
    .call({ id: "s3-edit", session: S3, file: 3, seq: 60, ts: t("25", "09:05"), tool: "Edit", target: `${SITE}/index.html`, project: SITE, input: { file_path: `${SITE}/index.html`, old_string: "<h1>Old</h1>", new_string: "<h1>New</h1>" } });
  f.session(SC, "Current work", t("29", "09:00"), t("29", "10:00"), APP)
    .note({ session: SC, file: 4, seq: 10, ts: t("29", "09:00"), kind: "prompt", text: "current work on app", project: APP })
    .call({ id: "sc-build-fail", session: SC, file: 4, seq: 20, ts: t("29", "09:01"), tool: "Bash", target: "bun run build", project: APP, status: "error", exit: 2, result: TS2307 });
  return f.finalize();
}
