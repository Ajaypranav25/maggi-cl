/** Typed row access shared by the recall queries. */
import type { Database } from "../store/db";
import type { CallRow, NoteRow, SessionRow } from "../store/schema";

export const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);
export const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
export const FILE_TOOLS: ReadonlySet<string> = new Set([...EDIT_TOOLS, "Read"]);

export function sqlList(values: ReadonlySet<string> | readonly string[]): string {
  return [...values].map((v) => `'${v.replace(/'/g, "''")}'`).join(",");
}

export function getCall(db: Database, id: string): CallRow | null {
  return db.query<CallRow, [string]>("SELECT * FROM calls WHERE id = ?").get(id) ?? null;
}

/** Calls after `call` in the same transcript stream (same file), in order. */
export function callsAfter(db: Database, call: CallRow, limit: number): CallRow[] {
  return db
    .query<CallRow, [number, number, number]>("SELECT * FROM calls WHERE file_id = ? AND seq > ? ORDER BY seq LIMIT ?")
    .all(call.file_id, call.seq, limit);
}

export function getSession(db: Database, id: string): SessionRow | null {
  return db.query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?").get(id) ?? null;
}

/** Resolve a full id or a unique prefix (≥ 4 hex chars). No LIKE: `%` and `_` must not act as wildcards. */
export function findSessionByPrefix(db: Database, prefix: string): SessionRow[] {
  if (!/^[0-9a-f-]{4,}$/i.test(prefix)) return [];
  const p = prefix.toLowerCase();
  return db
    .query<SessionRow, [number, string]>("SELECT * FROM sessions WHERE substr(id, 1, ?) = ? ORDER BY last_ts DESC LIMIT 5")
    .all(p.length, p);
}

export function sessionTitle(db: Database, id: string): string | null {
  return db.query<{ title: string | null }, [string]>("SELECT title FROM sessions WHERE id = ?").get(id)?.title ?? null;
}

export function mainNotes(db: Database, sessionId: string): NoteRow[] {
  return db
    .query<NoteRow, [string]>("SELECT * FROM notes WHERE session_id = ? AND agent_id IS NULL ORDER BY file_id, seq")
    .all(sessionId);
}

export function mainCalls(db: Database, sessionId: string): CallRow[] {
  return db
    .query<CallRow, [string]>("SELECT * FROM calls WHERE session_id = ? AND agent_id IS NULL ORDER BY file_id, seq")
    .all(sessionId);
}

/** Parse the stored compact JSON input; never throws. */
export function callInput(call: CallRow): Readonly<Record<string, unknown>> {
  if (call.input === null) return {};
  try {
    const parsed: unknown = JSON.parse(call.input);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function inputString(input: Readonly<Record<string, unknown>>, key: string): string | null {
  const v = input[key];
  return typeof v === "string" ? v : null;
}
