/**
 * Project dossier: everything an agent should know when returning to a repo —
 * recent sessions, commands that worked, recurring failures, hot files, PRs,
 * and the open thread (last ask and last reply) of the previous session.
 */
import { commandFamily, commandKey, isReadOnlyCommand, programName, tokenize } from "../core/commands";
import type { Database } from "../store/db";
import type { NoteRow, PrRow } from "../store/schema";
import { findLessons, type Lesson } from "./lessons";
import { EDIT_TOOLS, SHELL_TOOLS, sqlList } from "./rows";

export interface BriefSession {
  readonly id: string;
  readonly title: string | null;
  readonly calls: number;
  readonly errors: number;
  readonly firstTs: string | null;
  readonly lastTs: string | null;
  readonly current: boolean;
}

export interface CommandStat {
  readonly family: string;
  readonly example: string;
  readonly ok: number;
  readonly failed: number;
  readonly lastOk: string | null;
}

export interface FileStat {
  readonly path: string;
  readonly edits: number;
  readonly lastTs: string | null;
}

export interface OpenThread {
  readonly sessionId: string;
  readonly title: string | null;
  readonly lastAsk: NoteRow | null;
  readonly lastReply: NoteRow | null;
}

export interface Brief {
  readonly project: string;
  readonly totals: { readonly calls: number; readonly errors: number; readonly sessions: number; readonly firstTs: string | null; readonly lastTs: string | null };
  readonly sessions: readonly BriefSession[];
  readonly commands: readonly CommandStat[];
  readonly failures: readonly Lesson[];
  readonly hotFiles: readonly FileStat[];
  readonly thread: OpenThread | null;
  readonly prs: readonly PrRow[];
}

export interface BriefOptions {
  readonly project: string;
  readonly currentSession: string | null;
  readonly since: string | null;
  readonly limit: number;
}

const MIN_SESSION_CALLS = 2;
const NOISE_PROGRAMS = new Set([
  "mkdir", "cat", "sed", "cp", "mv", "rm", "touch", "echo", "printf", "chmod", "ln", "tee", "cd", "export", "set",
  "for", "while", "if", "test", "sleep", "true", "false", "wc", "sort", "head", "tail", "grep", "ls", "kill", "taskkill",
  "start", "explorer", "code", "open", "curl", "wget",
]);
const INLINE_FLAGS = new Set(["-c", "-e", "-", "-p", "--eval", "-command"]);

function timeFilter(since: string | null): string {
  return since === null ? "" : " AND c.ts >= ?";
}

function params(project: string, since: string | null): string[] {
  return since === null ? [project] : [project, since];
}

function loadSessions(db: Database, o: BriefOptions): BriefSession[] {
  return db
    .query<{ id: string; title: string | null; calls: number; errors: number; first_ts: string | null; last_ts: string | null }, string[]>(
      `SELECT c.session_id AS id, s.title AS title, count(*) AS calls, sum(c.status = 'error') AS errors,
              min(c.ts) AS first_ts, max(c.ts) AS last_ts
       FROM calls c LEFT JOIN sessions s ON s.id = c.session_id
       WHERE c.project = ? COLLATE NOCASE${timeFilter(o.since)}
       GROUP BY c.session_id HAVING count(*) >= ${MIN_SESSION_CALLS}
       ORDER BY last_ts DESC`,
    )
    .all(...params(o.project, o.since))
    .map((r) => ({ id: r.id, title: r.title, calls: r.calls, errors: r.errors, firstTs: r.first_ts, lastTs: r.last_ts, current: r.id === o.currentSession }));
}

/** Throwaway scripts in temp dirs and scratchpads are not "how this project is built or tested". */
const SCRATCH_REFERENCE = /[\\/](?:scratchpad|tmp|temp)[\\/]|AppData[\\/]Local[\\/]Temp/i;

function isUsefulCommand(command: string): boolean {
  if (isReadOnlyCommand(command) || SCRATCH_REFERENCE.test(command)) return false;
  const tokens = tokenize(commandKey(command));
  const prog = tokens[0] !== undefined ? programName(tokens[0]) : "";
  // git housekeeping is the same everywhere; `gh` stays (it tells you CI/PRs exist).
  if (prog === "" || prog === "git" || NOISE_PROGRAMS.has(prog)) return false;
  return !(tokens[1] !== undefined && INLINE_FLAGS.has(tokens[1].toLowerCase()));
}

function loadCommands(db: Database, o: BriefOptions): CommandStat[] {
  const rows = db
    .query<{ target: string | null; status: string; ts: string | null }, string[]>(
      `SELECT c.target, c.status, c.ts FROM calls c
       WHERE c.project = ? COLLATE NOCASE AND c.tool IN (${sqlList(SHELL_TOOLS)})${timeFilter(o.since)}
       ORDER BY c.ts`,
    )
    .all(...params(o.project, o.since));
  const stats = new Map<string, { ok: number; failed: number; lastOk: string | null; keys: Map<string, number> }>();
  for (const r of rows) {
    const cmd = r.target ?? "";
    if (r.status === "denied" || r.status === "pending" || !isUsefulCommand(cmd)) continue;
    const family = commandFamily(cmd);
    if (family === "") continue;
    const s = stats.get(family) ?? { ok: 0, failed: 0, lastOk: null, keys: new Map<string, number>() };
    if (r.status === "ok") {
      s.ok++;
      s.lastOk = r.ts ?? s.lastOk;
    } else s.failed++;
    const key = commandKey(cmd);
    s.keys.set(key, (s.keys.get(key) ?? 0) + 1);
    stats.set(family, s);
  }
  return [...stats]
    .map(([family, s]) => ({ family, example: [...s.keys].sort((a, b) => b[1] - a[1])[0]?.[0] ?? family, ok: s.ok, failed: s.failed, lastOk: s.lastOk }))
    .filter((c) => c.ok > 0)
    .sort((a, b) => b.ok - a.ok || (b.lastOk ?? "").localeCompare(a.lastOk ?? ""))
    .slice(0, o.limit);
}

function loadHotFiles(db: Database, o: BriefOptions): FileStat[] {
  return db
    .query<{ path: string; edits: number; last_ts: string | null }, string[]>(
      `SELECT min(c.target) AS path, count(*) AS edits, max(c.ts) AS last_ts FROM calls c
       WHERE c.project = ? COLLATE NOCASE AND c.tool IN (${sqlList(EDIT_TOOLS)}) AND c.status = 'ok'
         AND c.target IS NOT NULL${timeFilter(o.since)}
       GROUP BY lower(c.target) ORDER BY edits DESC, last_ts DESC LIMIT ${o.limit}`,
    )
    .all(...params(o.project, o.since))
    .map((r) => ({ path: r.path, edits: r.edits, lastTs: r.last_ts }));
}

function loadThread(db: Database, sessions: readonly BriefSession[]): OpenThread | null {
  const previous = sessions.find((s) => !s.current);
  if (previous === undefined) return null;
  const notes = db
    .query<NoteRow, [string]>(
      `SELECT * FROM notes WHERE session_id = ? AND agent_id IS NULL AND kind IN ('prompt','slash','text','summary')
       ORDER BY file_id DESC, seq DESC LIMIT 60`,
    )
    .all(previous.id);
  return {
    sessionId: previous.id,
    title: previous.title,
    lastAsk: notes.find((n) => n.kind === "prompt") ?? null,
    lastReply: notes.find((n) => n.kind === "summary" || n.kind === "text") ?? null,
  };
}

function loadPrs(db: Database, sessions: readonly BriefSession[]): PrRow[] {
  if (sessions.length === 0) return [];
  const ids = sqlList(sessions.map((s) => s.id));
  const rows = db.query<PrRow, []>(`SELECT * FROM prs WHERE session_id IN (${ids}) ORDER BY ts DESC`).all();
  const latestByUrl = new Map<string, PrRow>();
  for (const r of rows) if (!latestByUrl.has(r.url)) latestByUrl.set(r.url, r);
  return [...latestByUrl.values()].slice(0, 5);
}

export function buildBrief(db: Database, o: BriefOptions): Brief {
  const sessions = loadSessions(db, o);
  const totalsRow = db
    .query<{ calls: number; errors: number | null; first_ts: string | null; last_ts: string | null }, string[]>(
      `SELECT count(*) AS calls, sum(c.status = 'error') AS errors, min(c.ts) AS first_ts, max(c.ts) AS last_ts
       FROM calls c WHERE c.project = ? COLLATE NOCASE${timeFilter(o.since)}`,
    )
    .get(...params(o.project, o.since));
  return {
    project: o.project,
    totals: {
      calls: totalsRow?.calls ?? 0,
      errors: totalsRow?.errors ?? 0,
      sessions: sessions.length,
      firstTs: totalsRow?.first_ts ?? null,
      lastTs: totalsRow?.last_ts ?? null,
    },
    sessions,
    commands: loadCommands(db, o),
    failures: findLessons(db, { project: o.project, since: o.since, minCount: 2, limit: 4, sample: 4 }).lessons,
    hotFiles: loadHotFiles(db, o),
    thread: loadThread(db, sessions),
    prs: loadPrs(db, sessions),
  };
}

/** Projects with recorded activity, most active first (for suggestions and overviews). */
export function activeProjects(db: Database, since: string | null, limit: number): Array<{ project: string; calls: number; lastTs: string | null; sessions: number }> {
  const filter = since === null ? "" : " AND ts >= ?";
  return db
    .query<{ project: string; calls: number; last_ts: string | null; sessions: number }, string[]>(
      `SELECT project, count(*) AS calls, max(ts) AS last_ts, count(DISTINCT session_id) AS sessions FROM calls
       WHERE project IS NOT NULL${filter} GROUP BY lower(project) ORDER BY last_ts DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
    )
    .all(...(since === null ? [] : [since]))
    .map((r) => ({ project: r.project, calls: r.calls, lastTs: r.last_ts, sessions: r.sessions }));
}
