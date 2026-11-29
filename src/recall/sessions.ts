/** Session listing and compact replay. */
import type { Database } from "../store/db";
import type { CallRow, NoteRow, PrRow, SessionRow } from "../store/schema";
import { EDIT_TOOLS, mainCalls, mainNotes } from "./rows";

export interface ListOptions {
  readonly project: string | null;
  readonly since: string | null;
  readonly limit: number;
}

export function listSessions(db: Database, o: ListOptions): SessionRow[] {
  const where: string[] = ["n_calls + n_prompts > 0"];
  const params: string[] = [];
  if (o.project !== null) {
    where.push("id IN (SELECT DISTINCT session_id FROM calls WHERE project = ? COLLATE NOCASE)");
    params.push(o.project);
  }
  if (o.since !== null) {
    where.push("last_ts >= ?");
    params.push(o.since);
  }
  return db
    .query<SessionRow, string[]>(
      `SELECT * FROM sessions WHERE ${where.join(" AND ")} ORDER BY last_ts DESC LIMIT ${Math.max(1, Math.floor(o.limit))}`,
    )
    .all(...params);
}

/** One human turn and the work it triggered. */
export interface Turn {
  readonly prompt: NoteRow;
  readonly calls: readonly CallRow[];
  readonly toolCounts: ReadonlyArray<readonly [string, number]>;
  readonly errors: number;
  readonly edited: readonly string[];
  readonly reply: NoteRow | null;
}

export interface Replay {
  readonly session: SessionRow;
  readonly turns: readonly Turn[];
  readonly prs: readonly PrRow[];
  readonly agentCalls: number;
}

function summarizeTurn(prompt: NoteRow, calls: readonly CallRow[], notes: readonly NoteRow[]): Turn {
  const counts = new Map<string, number>();
  for (const c of calls) counts.set(c.tool, (counts.get(c.tool) ?? 0) + 1);
  const edited = [...new Set(calls.filter((c) => EDIT_TOOLS.has(c.tool) && c.status === "ok" && c.target !== null).map((c) => c.target as string))];
  const replies = notes.filter((n) => n.kind === "text" || n.kind === "summary");
  return {
    prompt,
    calls,
    toolCounts: [...counts].sort((a, b) => b[1] - a[1]),
    errors: calls.filter((c) => c.status === "error").length,
    edited,
    reply: replies[replies.length - 1] ?? null,
  };
}

export interface TurnWindow {
  readonly head: readonly Turn[];
  readonly hidden: readonly Turn[];
  readonly tail: readonly Turn[];
}

/**
 * Keep a long replay affordable: the first turns (how it started) and the
 * most recent ones (where it ended); the middle is summarized by the caller.
 */
export function pickTurns(turns: readonly Turn[], max: number, head: number = 2): TurnWindow {
  if (turns.length <= max) return { head: turns, hidden: [], tail: [] };
  const h = Math.min(head, Math.max(0, max - 1));
  const t = Math.max(1, max - h);
  return { head: turns.slice(0, h), hidden: turns.slice(h, turns.length - t), tail: turns.slice(turns.length - t) };
}

/** Split the main stream into turns at each human prompt (or slash command). */
export function replaySession(db: Database, session: SessionRow): Replay {
  const notes = mainNotes(db, session.id);
  const calls = mainCalls(db, session.id);
  const prompts = notes.filter((n) => n.kind === "prompt" || n.kind === "slash");
  const order = (fileId: number, seq: number): number => fileId * 1e12 + seq;
  const turns = prompts.map((prompt, i) => {
    const start = order(prompt.file_id, prompt.seq);
    const next = prompts[i + 1];
    const end = next === undefined ? Number.POSITIVE_INFINITY : order(next.file_id, next.seq);
    const inRange = (fileId: number, seq: number): boolean => order(fileId, seq) > start && order(fileId, seq) < end;
    return summarizeTurn(
      prompt,
      calls.filter((c) => inRange(c.file_id, c.seq)),
      notes.filter((n) => inRange(n.file_id, n.seq)),
    );
  });
  const prs = db.query<PrRow, [string]>("SELECT * FROM prs WHERE session_id = ? ORDER BY ts").all(session.id);
  const agentCalls =
    db.query<{ n: number }, [string]>("SELECT count(*) AS n FROM calls WHERE session_id = ? AND agent_id IS NOT NULL").get(session.id)?.n ?? 0;
  return { session, turns, prs, agentCalls };
}
