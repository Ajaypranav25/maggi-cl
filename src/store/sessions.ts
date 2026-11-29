// LANE B. Session rows: per-event merge (titles, times, cost) and per-run aggregate recompute.
import { oneLine } from "../core/text";
import type { TranscriptEvent } from "../transcripts/types";
import type { Database } from "./db";

const TITLE_FROM_PROMPT_MAX = 120;
const FIRST_PROMPT_MAX = 300;

/** Mutable accumulator for one session's descriptive columns (counts are recomputed separately). */
export interface SessionDraft {
  id: string;
  first_ts: string | null;
  last_ts: string | null;
  title: string | null;
  title_source: string | null;
  first_prompt: string | null;
  cwd: string | null;
  branch: string | null;
  version: string | null;
  cost_usd: number | null;
  lines_added: number | null;
  lines_removed: number | null;
  duration_ms: number | null;
}

const DRAFT_COLUMNS = [
  "id",
  "first_ts",
  "last_ts",
  "title",
  "title_source",
  "first_prompt",
  "cwd",
  "branch",
  "version",
  "cost_usd",
  "lines_added",
  "lines_removed",
  "duration_ms",
] as const;

export function emptyDraft(id: string): SessionDraft {
  return {
    id,
    first_ts: null,
    last_ts: null,
    title: null,
    title_source: null,
    first_prompt: null,
    cwd: null,
    branch: null,
    version: null,
    cost_usd: null,
    lines_added: null,
    lines_removed: null,
    duration_ms: null,
  };
}

export function loadDraft(db: Database, id: string): SessionDraft {
  const row = db.query<SessionDraft, [string]>(`SELECT ${DRAFT_COLUMNS.join(", ")} FROM sessions WHERE id = ?`).get(id);
  return row ? { ...row } : emptyDraft(id);
}

export function saveDraft(db: Database, d: SessionDraft): void {
  const cols = DRAFT_COLUMNS.join(", ");
  const marks = DRAFT_COLUMNS.map(() => "?").join(", ");
  const updates = DRAFT_COLUMNS.filter((c) => c !== "id")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");
  db.query(`INSERT INTO sessions (${cols}) VALUES (${marks}) ON CONFLICT(id) DO UPDATE SET ${updates}`).run(
    ...DRAFT_COLUMNS.map((c) => d[c]),
  );
}

/** Fold one event into the draft (local mutation of the accumulator). */
export function applyToDraft(d: SessionDraft, ev: TranscriptEvent): void {
  if (ev.ts !== null) {
    if (d.first_ts === null || ev.ts < d.first_ts) d.first_ts = ev.ts;
    if (d.last_ts === null || ev.ts > d.last_ts) d.last_ts = ev.ts;
  }
  if (d.cwd === null && ev.cwd !== null) d.cwd = ev.cwd;
  if (ev.branch !== null) d.branch = ev.branch;
  if (ev.version !== null) d.version = ev.version;
  switch (ev.kind) {
    case "title":
      if (ev.source === "custom" || d.title_source !== "custom") {
        d.title = ev.title;
        d.title_source = ev.source;
      }
      break;
    case "prompt":
      if (ev.source !== "human" || d.first_prompt !== null) break;
      d.first_prompt = oneLine(ev.text, FIRST_PROMPT_MAX);
      if (d.title_source === null) {
        d.title = oneLine(ev.text, TITLE_FROM_PROMPT_MAX);
        d.title_source = "prompt";
      }
      break;
    case "cost":
      d.cost_usd = ev.costUsd;
      d.lines_added = ev.linesAdded;
      d.lines_removed = ev.linesRemoved;
      d.duration_ms = ev.durationMs;
      break;
    default:
      break;
  }
}

/** Recompute counts and the primary project (most frequent call project other than home). */
export function recomputeSessions(db: Database, ids: Iterable<string>, home: string): void {
  const counts = db.query(
    `UPDATE sessions SET
       n_prompts = (SELECT COUNT(*) FROM notes WHERE session_id = ?1 AND kind IN ('prompt', 'slash')),
       n_calls = (SELECT COUNT(*) FROM calls WHERE session_id = ?1),
       n_errors = (SELECT COUNT(*) FROM calls WHERE session_id = ?1 AND status = 'error'),
       n_agents = (SELECT COUNT(DISTINCT agent_id) FROM
         (SELECT agent_id FROM calls WHERE session_id = ?1 UNION SELECT agent_id FROM notes WHERE session_id = ?1)),
       project = (SELECT project FROM calls WHERE session_id = ?1 AND project IS NOT NULL AND project <> ?2
         GROUP BY project ORDER BY COUNT(*) DESC, MAX(seq) DESC LIMIT 1)
     WHERE id = ?1`,
  );
  db.transaction(() => {
    for (const id of ids) counts.run(id, home);
  })();
}
