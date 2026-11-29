/**
 * CONTRACT — the SQLite index schema. The index is a derived cache of the
 * transcripts: on a version mismatch it is dropped and rebuilt (see db.ts).
 * Bump SCHEMA_VERSION whenever the DDL or the meaning of a column changes.
 */

/** v2: project attribution folds worktrees/vanished trees, expands ~; compaction recaps are summaries. */
export const SCHEMA_VERSION = 2;

export const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    session_id TEXT,
    agent_id TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    mtime_ms INTEGER NOT NULL DEFAULT 0,
    offset INTEGER NOT NULL DEFAULT 0,
    last_ts TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    first_ts TEXT,
    last_ts TEXT,
    title TEXT,
    title_source TEXT,
    first_prompt TEXT,
    cwd TEXT,
    branch TEXT,
    version TEXT,
    project TEXT,
    cost_usd REAL,
    lines_added INTEGER,
    lines_removed INTEGER,
    duration_ms INTEGER,
    n_prompts INTEGER NOT NULL DEFAULT 0,
    n_calls INTEGER NOT NULL DEFAULT 0,
    n_errors INTEGER NOT NULL DEFAULT 0,
    n_agents INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    file_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    agent_id TEXT,
    seq INTEGER NOT NULL,
    ts TEXT,
    tool TEXT NOT NULL,
    target TEXT,
    input TEXT,
    cwd TEXT,
    project TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    exit_code INTEGER,
    result TEXT,
    result_ts TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS calls_by_session ON calls(session_id, agent_id, seq)`,
  `CREATE INDEX IF NOT EXISTS calls_by_project ON calls(project, ts)`,
  `CREATE INDEX IF NOT EXISTS calls_by_status ON calls(status, tool)`,
  `CREATE INDEX IF NOT EXISTS calls_by_file ON calls(file_id)`,
  `CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY,
    uuid TEXT UNIQUE,
    file_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    agent_id TEXT,
    seq INTEGER NOT NULL,
    ts TEXT,
    kind TEXT NOT NULL,
    project TEXT,
    text TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS notes_by_session ON notes(session_id, seq)`,
  `CREATE INDEX IF NOT EXISTS notes_by_file ON notes(file_id)`,
  `CREATE INDEX IF NOT EXISTS notes_by_kind ON notes(kind, ts)`,
  `CREATE TABLE IF NOT EXISTS prs (
    session_id TEXT NOT NULL,
    url TEXT NOT NULL,
    number INTEGER,
    repo TEXT,
    ts TEXT,
    PRIMARY KEY (session_id, url)
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
    text,
    kind UNINDEXED,
    ref UNINDEXED,
    session_id UNINDEXED,
    project UNINDEXED,
    ts UNINDEXED,
    file_id UNINDEXED,
    tokenize = 'porter unicode61 remove_diacritics 2'
  )`,
];

/** Tables dropped (in order) when the schema version changes. */
export const ALL_TABLES: readonly string[] = ["fts", "prs", "notes", "calls", "sessions", "files", "meta"];

export type CallStatus = "pending" | "ok" | "error" | "denied";
export type NoteKind = "prompt" | "task" | "slash" | "text" | "summary";
/** FTS document kinds. `ref` is "c:<call id>" for call-derived docs, "n:<note id>" for notes. */
export type FtsKind = "command" | "error" | "edit" | "call" | NoteKind;

export interface FileRow {
  readonly id: number;
  readonly path: string;
  readonly session_id: string | null;
  readonly agent_id: string | null;
  readonly size: number;
  readonly mtime_ms: number;
  /** Byte offset just past the last fully-processed line. */
  readonly offset: number;
  readonly last_ts: string | null;
}

export interface SessionRow {
  readonly id: string;
  readonly first_ts: string | null;
  readonly last_ts: string | null;
  readonly title: string | null;
  /** "custom" | "ai" | "prompt" (fallback: first human prompt). */
  readonly title_source: string | null;
  readonly first_prompt: string | null;
  readonly cwd: string | null;
  readonly branch: string | null;
  readonly version: string | null;
  /** Primary project: most-attributed project among the session's calls, excluding home and null. */
  readonly project: string | null;
  readonly cost_usd: number | null;
  readonly lines_added: number | null;
  readonly lines_removed: number | null;
  readonly duration_ms: number | null;
  readonly n_prompts: number;
  readonly n_calls: number;
  readonly n_errors: number;
  readonly n_agents: number;
}

export interface CallRow {
  /** tool_use id. */
  readonly id: string;
  readonly file_id: number;
  readonly session_id: string;
  readonly agent_id: string | null;
  /** Byte offset of the tool_use line in its file: monotonic order within (session_id, agent_id). */
  readonly seq: number;
  readonly ts: string | null;
  readonly tool: string;
  /** Bash/PowerShell: command; file tools: normalized path; others: see ARCHITECTURE.md. */
  readonly target: string | null;
  /** Compact JSON of the tool input with long strings truncated. */
  readonly input: string | null;
  readonly cwd: string | null;
  readonly project: string | null;
  readonly status: CallStatus;
  readonly exit_code: number | null;
  /** status=error|denied: first 4000 chars; ok: head 400 + tail 400 chars. */
  readonly result: string | null;
  readonly result_ts: string | null;
}

export interface NoteRow {
  readonly id: number;
  readonly uuid: string | null;
  readonly file_id: number;
  readonly session_id: string;
  readonly agent_id: string | null;
  readonly seq: number;
  readonly ts: string | null;
  readonly kind: NoteKind;
  readonly project: string | null;
  readonly text: string;
}

export interface PrRow {
  readonly session_id: string;
  readonly url: string;
  readonly number: number | null;
  readonly repo: string | null;
  readonly ts: string | null;
}
