/**
 * Recurring failure patterns: cluster every failed tool call by (tool group,
 * normalized headline), then sample recoveries to learn the usual way out.
 */
import type { Database } from "../store/db";
import type { CallRow } from "../store/schema";
import { hintFor } from "./hints";
import { findRecovery, recoveryPattern } from "./recovery";
import { digestError } from "./signature";

export interface LessonOptions {
  readonly project: string | null;
  readonly since: string | null;
  readonly minCount: number;
  readonly limit: number;
  /** Failures per cluster whose recovery is traced (most recent first). */
  readonly sample: number;
  /** Also report harness conditions (classifier outages, usage limits, API overload). */
  readonly includeHarness?: boolean;
}

/** Conditions of the harness, not mistakes of the agent: excluded from lessons by default. */
const HARNESS_CONDITION =
  /auto mode cannot determine the safety|is temporarily unavailable|hit your .*limit|usage limit|rate.?limit(?:ed)?|overloaded|API Error: 5\d\d|Request timed out/i;

export function isHarnessCondition(headline: string): boolean {
  return HARNESS_CONDITION.test(headline);
}

export interface Lesson {
  readonly group: string;
  readonly signature: string;
  readonly headline: string;
  readonly count: number;
  readonly sessions: number;
  readonly lastTs: string | null;
  readonly example: CallRow;
  readonly recovered: number;
  readonly sampled: number;
  readonly pattern: string | null;
  readonly patternCount: number;
  readonly hint: string | null;
}

export interface LessonsResult {
  readonly totalErrors: number;
  readonly totalSessions: number;
  readonly firstTs: string | null;
  readonly lastTs: string | null;
  readonly clusters: number;
  readonly lessons: readonly Lesson[];
}

/** Readable tool name: MCP tools become `server:tool` (`mcp__claude-in-chrome__computer` → `chrome:computer`). */
export function displayTool(tool: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (!mcp) return tool;
  const server = (mcp[1] ?? "").replace(/^claude-in-chrome$/, "chrome").replace(/^Claude_Browser$/, "browser");
  return `${server}:${mcp[2] ?? ""}`;
}

/** Collapse tool names into the groups a lesson is about. */
export function toolGroup(tool: string): string {
  if (tool === "Bash" || tool === "PowerShell") return "shell";
  if (tool === "Edit" || tool === "Write" || tool === "MultiEdit" || tool === "NotebookEdit") return "Edit/Write";
  return displayTool(tool);
}

interface Cluster {
  readonly key: string;
  readonly group: string;
  readonly signature: string;
  readonly members: CallRow[];
  readonly headlines: string[];
  readonly sessions: Set<string>;
}

function loadErrors(db: Database, opts: LessonOptions): CallRow[] {
  const where = ["status = 'error'"];
  const params: string[] = [];
  if (opts.project !== null) {
    where.push("project = ? COLLATE NOCASE");
    params.push(opts.project);
  }
  if (opts.since !== null) {
    where.push("ts >= ?");
    params.push(opts.since);
  }
  return db.query<CallRow, string[]>(`SELECT * FROM calls WHERE ${where.join(" AND ")} ORDER BY ts DESC`).all(...params);
}

function cluster(errors: readonly CallRow[], includeHarness: boolean): Cluster[] {
  const byKey = new Map<string, Cluster>();
  for (const call of errors) {
    const digest = digestError(call.result ?? "");
    if (!includeHarness && isHarnessCondition(digest.headline)) continue;
    const group = toolGroup(call.tool);
    const key = `${group}|${digest.signature}`;
    let c = byKey.get(key);
    if (c === undefined) {
      c = { key, group, signature: digest.signature, members: [], headlines: [], sessions: new Set<string>() };
      byKey.set(key, c);
    }
    c.members.push(call);
    c.headlines.push(digest.headline);
    c.sessions.add(call.session_id);
  }
  return [...byKey.values()];
}

/** Recurring across sessions beats a burst inside one session; then volume; then recency. */
function byImportance(a: Cluster, b: Cluster): number {
  return b.sessions.size - a.sessions.size || b.members.length - a.members.length || (b.members[0]?.ts ?? "").localeCompare(a.members[0]?.ts ?? "");
}

function summarize(db: Database, c: Cluster, sample: number): Lesson {
  const example = c.members[0] as CallRow;
  const sampled = c.members.slice(0, sample);
  const patterns = new Map<string, number>();
  let recovered = 0;
  for (const failure of sampled) {
    const rec = findRecovery(db, failure);
    if (rec.outcome !== "unresolved") recovered++;
    const p = recoveryPattern(failure, rec);
    patterns.set(p, (patterns.get(p) ?? 0) + 1);
  }
  const top = [...patterns].sort((a, b) => b[1] - a[1])[0];
  const headline = c.headlines[0] ?? c.signature;
  return {
    group: c.group,
    signature: c.signature,
    headline,
    count: c.members.length,
    sessions: c.sessions.size,
    lastTs: example.ts,
    example,
    recovered,
    sampled: sampled.length,
    pattern: top?.[0] ?? null,
    patternCount: top?.[1] ?? 0,
    hint: hintFor(headline) ?? hintFor(c.signature),
  };
}

export function findLessons(db: Database, opts: LessonOptions): LessonsResult {
  const errors = loadErrors(db, opts);
  const clusters = cluster(errors, opts.includeHarness === true)
    .filter((c) => c.members.length >= opts.minCount)
    .sort(byImportance);
  const timestamps = errors.map((e) => e.ts).filter((t): t is string => t !== null).sort();
  return {
    totalErrors: errors.length,
    totalSessions: new Set(errors.map((e) => e.session_id)).size,
    firstTs: timestamps[0] ?? null,
    lastTs: timestamps[timestamps.length - 1] ?? null,
    clusters: clusters.length,
    lessons: clusters.slice(0, opts.limit).map((c) => summarize(db, c, opts.sample)),
  };
}
