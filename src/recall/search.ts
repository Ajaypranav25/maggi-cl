/** Full-text search over the index (prompts, replies, commands, errors, edits). */
import type { Database } from "../store/db";
import type { FtsKind } from "../store/schema";

export interface SearchOptions {
  readonly query: string;
  readonly kinds: readonly FtsKind[];
  readonly project: string | null;
  readonly since: string | null;
  readonly excludeSession: string | null;
  readonly limit: number;
}

export interface SearchHit {
  readonly kind: string;
  readonly ref: string;
  readonly sessionId: string;
  readonly project: string | null;
  readonly ts: string | null;
  readonly snippet: string;
  readonly rank: number;
}

export interface SearchResult {
  readonly mode: "raw" | "all-terms" | "any-term" | "none";
  readonly ftsQuery: string;
  readonly hits: readonly SearchHit[];
}

export const SEARCH_KINDS: readonly FtsKind[] = ["prompt", "task", "slash", "text", "summary", "command", "error", "edit", "call"];

export interface PrHit {
  readonly number: number;
  readonly repo: string | null;
  readonly url: string;
  readonly sessionId: string;
  readonly ts: string | null;
}

const PR_QUERY = /^(?:pr\s*#?|#)(\d{1,7})$|(?:^|\/)pull\/(\d{1,7})\/?$/i;
const BARE_NUMBER = /^\d{1,7}$/;

/** `#11`, `PR 11`, `…/pull/11` (or a bare number that is a known PR) → the recorded pull requests. */
export function findPrs(db: Database, query: string): PrHit[] {
  const q = query.trim();
  const m = PR_QUERY.exec(q);
  const n = m !== null ? Number(m[1] ?? m[2]) : BARE_NUMBER.test(q) ? Number(q) : null;
  if (n === null) return [];
  const rows = db
    .query<{ number: number; repo: string | null; url: string; session_id: string; ts: string | null }, [number]>(
      "SELECT number, repo, url, session_id, ts FROM prs WHERE number = ? ORDER BY ts DESC",
    )
    .all(n);
  const byUrl = new Map<string, PrHit>();
  for (const r of rows) if (!byUrl.has(r.url)) byUrl.set(r.url, { number: r.number, repo: r.repo, url: r.url, sessionId: r.session_id, ts: r.ts });
  return [...byUrl.values()];
}

/** FTS phrase query matching mentions of a URL (the tokenizer splits it on punctuation). */
export function urlPhrase(url: string): string {
  return `"${url.split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "").join(" ")}"`;
}
const FTS_SYNTAX = /["*()]|\b(?:AND|OR|NOT|NEAR)\b/;
const SNIPPET_TOKENS = 14;

function terms(query: string): string[] {
  return [...new Set(query.split(/[^\p{L}\p{N}_]+/u).filter((t) => t.length > 0))];
}

function quoted(list: readonly string[], joiner: string): string {
  return list.map((t) => `"${t.replace(/"/g, '""')}"`).join(joiner);
}

function run(db: Database, ftsQuery: string, o: SearchOptions): SearchHit[] {
  const where = ["fts MATCH ?"];
  const params: string[] = [ftsQuery];
  if (o.kinds.length > 0) where.push(`kind IN (${o.kinds.map((k) => `'${k}'`).join(",")})`);
  if (o.project !== null) {
    where.push("project = ? COLLATE NOCASE");
    params.push(o.project);
  }
  if (o.since !== null) {
    where.push("ts >= ?");
    params.push(o.since);
  }
  if (o.excludeSession !== null) {
    where.push("session_id != ?");
    params.push(o.excludeSession);
  }
  return db
    .query<{ kind: string; ref: string; session_id: string; project: string | null; ts: string | null; snippet: string; rank: number }, string[]>(
      `SELECT kind, ref, session_id, project, ts, snippet(fts, 0, '«', '»', '…', ${SNIPPET_TOKENS}) AS snippet, bm25(fts) AS rank
       FROM fts WHERE ${where.join(" AND ")} ORDER BY rank LIMIT ${Math.max(1, Math.floor(o.limit))}`,
    )
    .all(...params)
    .map((r) => ({ kind: r.kind, ref: r.ref, sessionId: r.session_id, project: r.project, ts: r.ts, snippet: r.snippet, rank: r.rank }));
}

function attempt(db: Database, ftsQuery: string, o: SearchOptions): SearchHit[] | null {
  try {
    return run(db, ftsQuery, o);
  } catch {
    return null;
  }
}

/**
 * Raw FTS5 syntax is honored when the query uses it; otherwise all terms must
 * match, falling back to any term when that finds nothing.
 */
export function searchIndex(db: Database, o: SearchOptions): SearchResult {
  if (FTS_SYNTAX.test(o.query)) {
    const raw = attempt(db, o.query, o);
    if (raw !== null && raw.length > 0) return { mode: "raw", ftsQuery: o.query, hits: raw };
  }
  const t = terms(o.query);
  if (t.length === 0) return { mode: "none", ftsQuery: "", hits: [] };
  const all = quoted(t, " ");
  const allHits = attempt(db, all, o) ?? [];
  if (allHits.length > 0 || t.length === 1) return { mode: "all-terms", ftsQuery: all, hits: allHits };
  const any = quoted(t, " OR ");
  return { mode: "any-term", ftsQuery: any, hits: attempt(db, any, o) ?? [] };
}
