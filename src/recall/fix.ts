/**
 * "I've seen this error before": find past failures similar to a given error
 * text and show what happened next (the likely fix).
 */
import type { Database } from "../store/db";
import type { CallRow } from "../store/schema";
import { findRecovery, type Recovery } from "./recovery";
import { getCall } from "./rows";
import { digestError, distinctiveTerms, normalizeSignature, signatureSimilarity, type ErrorDigest } from "./signature";

export interface FixQuery {
  readonly text: string;
  /** Boost (not filter) failures from this project. */
  readonly project: string | null;
  /** Usually the live session: its fresh failures are not "past" answers. */
  readonly excludeSession: string | null;
  readonly limit: number;
}

export interface FixMatch {
  readonly failure: CallRow;
  readonly digest: ErrorDigest;
  readonly similarity: number;
  readonly score: number;
  readonly recovery: Recovery;
}

export interface FixResult {
  readonly query: ErrorDigest;
  readonly terms: readonly string[];
  readonly candidates: number;
  readonly matches: readonly FixMatch[];
}

const CANDIDATE_LIMIT = 200;
/** Below this a "match" is a different problem: never shown, however well FTS ranked it. */
export const MIN_FIX_SIMILARITY = 0.25;
/** A query headline at least this long found verbatim in a past failure is exact evidence. */
const MIN_CONTAINMENT = 12;
const MAX_LINES_COMPARED = 80;
const W_SIMILARITY = 0.55;
const W_RANK = 0.35;
const W_PROJECT = 0.1;
const OUTCOME_BONUS: Readonly<Record<Recovery["outcome"], number>> = { resolved: 0.2, "worked-around": 0.1, unresolved: 0 };

/** FTS5 OR-query from plain terms (each quoted; quotes doubled). */
export function ftsOrQuery(terms: readonly string[]): string {
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(" OR ");
}

interface Candidate {
  readonly failure: CallRow;
  readonly digest: ErrorDigest;
  readonly similarity: number;
  readonly score: number;
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * How well a past failure matches the query: the best of headline vs headline,
 * headline vs any line of its output (robust to a mis-picked headline), and
 * verbatim containment of the query headline (exact evidence).
 */
export function matchSimilarity(query: ErrorDigest, failureText: string, failure: ErrorDigest): number {
  const q = squash(query.headline);
  if (q.length >= MIN_CONTAINMENT && squash(failureText).includes(q)) return 1;
  let best = signatureSimilarity(query.signature, failure.signature);
  const lines = failureText.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, MAX_LINES_COMPARED);
  for (const line of lines) best = Math.max(best, signatureSimilarity(query.signature, normalizeSignature(line.trim())));
  return best;
}

function candidates(db: Database, q: FixQuery, query: ErrorDigest, terms: readonly string[]): Candidate[] {
  const hits = db
    .query<{ ref: string; rank: number }, [string, number]>(
      "SELECT ref, bm25(fts) AS rank FROM fts WHERE fts MATCH ? AND kind = 'error' ORDER BY rank LIMIT ?",
    )
    .all(ftsOrQuery(terms), CANDIDATE_LIMIT);
  if (hits.length === 0) return [];
  const best = hits[0]?.rank ?? 0;
  const worst = hits[hits.length - 1]?.rank ?? 0;
  const span = worst - best;
  const out: Candidate[] = [];
  for (const hit of hits) {
    const failure = getCall(db, hit.ref.slice(2));
    if (failure === null || failure.status !== "error" || failure.session_id === q.excludeSession) continue;
    const digest = digestError(failure.result ?? "");
    const similarity = matchSimilarity(query, failure.result ?? "", digest);
    if (similarity < MIN_FIX_SIMILARITY) continue;
    const rankNorm = span === 0 ? 1 : (worst - hit.rank) / span;
    const sameProject = q.project !== null && failure.project?.toLowerCase() === q.project.toLowerCase();
    out.push({ failure, digest, similarity, score: W_SIMILARITY * similarity + W_RANK * rankNorm + (sameProject ? W_PROJECT : 0) });
  }
  return out;
}

/** Keep one failure per (session, signature): the earliest, whose recovery tells the story. */
function dedupe(list: readonly Candidate[]): Candidate[] {
  const byKey = new Map<string, Candidate>();
  for (const c of list) {
    const key = `${c.failure.session_id}|${c.failure.agent_id ?? ""}|${c.digest.signature}`;
    const prev = byKey.get(key);
    if (prev === undefined || c.failure.seq < prev.failure.seq) byKey.set(key, { ...c, score: Math.max(c.score, prev?.score ?? 0) });
  }
  return [...byKey.values()];
}

export function findFixes(db: Database, q: FixQuery): FixResult {
  const query = digestError(q.text);
  const terms = distinctiveTerms(q.text);
  if (terms.length === 0) return { query, terms, candidates: 0, matches: [] };
  const pool = dedupe(candidates(db, q, query, terms)).sort((a, b) => b.score - a.score);
  const matches = pool
    .slice(0, Math.max(q.limit * 3, q.limit))
    .map((c): FixMatch => {
      const recovery = findRecovery(db, c.failure);
      return { ...c, recovery, score: c.score + OUTCOME_BONUS[recovery.outcome] };
    })
    .sort((a, b) => b.score - a.score || (b.failure.ts ?? "").localeCompare(a.failure.ts ?? ""))
    .slice(0, q.limit);
  return { query, terms, candidates: pool.length, matches };
}
