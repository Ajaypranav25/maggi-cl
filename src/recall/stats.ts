/** Usage overview across every indexed session. */
import type { Database } from "../store/db";

export interface ToolStat {
  readonly tool: string;
  readonly calls: number;
  readonly errors: number;
}

export interface Stats {
  readonly sessions: number;
  readonly agents: number;
  readonly calls: number;
  readonly errors: number;
  readonly denied: number;
  readonly prompts: number;
  readonly firstTs: string | null;
  readonly lastTs: string | null;
  readonly costUsd: number | null;
  readonly costSessions: number;
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly tools: readonly ToolStat[];
  readonly projects: ReadonlyArray<{ readonly project: string; readonly calls: number; readonly sessions: number }>;
  readonly days: ReadonlyArray<{ readonly day: string; readonly calls: number }>;
}

export function computeStats(db: Database, since: string | null, limit: number): Stats {
  const f = since === null ? "" : "WHERE ts >= ?";
  const fAnd = since === null ? "" : "AND ts >= ?";
  const p = since === null ? [] : [since];
  const lim = Math.max(1, Math.floor(limit));
  const totals = db
    .query<{ calls: number; errors: number | null; denied: number | null; first_ts: string | null; last_ts: string | null; sessions: number; agents: number }, string[]>(
      `SELECT count(*) AS calls, sum(status = 'error') AS errors, sum(status = 'denied') AS denied, min(ts) AS first_ts,
              max(ts) AS last_ts, count(DISTINCT session_id) AS sessions, count(DISTINCT agent_id) AS agents FROM calls ${f}`,
    )
    .get(...p);
  const prompts =
    db.query<{ n: number }, string[]>(`SELECT count(*) AS n FROM notes WHERE kind IN ('prompt','slash') ${fAnd}`).get(...p)?.n ?? 0;
  const cost = db
    .query<{ usd: number | null; n: number; added: number | null; removed: number | null }, string[]>(
      `SELECT sum(cost_usd) AS usd, count(cost_usd) AS n, sum(lines_added) AS added, sum(lines_removed) AS removed
       FROM sessions ${since === null ? "" : "WHERE last_ts >= ?"}`,
    )
    .get(...p);
  const tools = db
    .query<{ tool: string; calls: number; errors: number }, string[]>(
      `SELECT tool, count(*) AS calls, sum(status = 'error') AS errors FROM calls ${f} GROUP BY tool ORDER BY calls DESC LIMIT ${lim}`,
    )
    .all(...p);
  const projects = db
    .query<{ project: string; calls: number; sessions: number }, string[]>(
      `SELECT min(project) AS project, count(*) AS calls, count(DISTINCT session_id) AS sessions FROM calls
       WHERE project IS NOT NULL ${fAnd} GROUP BY lower(project) ORDER BY calls DESC LIMIT ${lim}`,
    )
    .all(...p);
  const days = db
    .query<{ day: string; calls: number }, string[]>(
      `SELECT substr(ts, 1, 10) AS day, count(*) AS calls FROM calls WHERE ts IS NOT NULL ${fAnd}
       GROUP BY day ORDER BY calls DESC LIMIT 5`,
    )
    .all(...p);
  return {
    sessions: totals?.sessions ?? 0,
    agents: Math.max(0, (totals?.agents ?? 0)),
    calls: totals?.calls ?? 0,
    errors: totals?.errors ?? 0,
    denied: totals?.denied ?? 0,
    prompts,
    firstTs: totals?.first_ts ?? null,
    lastTs: totals?.last_ts ?? null,
    costUsd: cost?.usd ?? null,
    costSessions: cost?.n ?? 0,
    linesAdded: cost?.added ?? 0,
    linesRemoved: cost?.removed ?? 0,
    tools,
    projects,
    days,
  };
}
