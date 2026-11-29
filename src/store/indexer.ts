// Incremental transcript → SQLite indexer (see ARCHITECTURE.md, "Event → storage mapping").
import { diskProbe, IS_WINDOWS, ProjectResolver } from "../core/paths";
import { clip } from "../core/text";
import { discoverTranscripts, type TranscriptFile } from "../transcripts/discover";
import { isNoisePrefix, parseLine, PREFIX_PROBE_CHARS } from "../transcripts/parse";
import type { ToolCallEvent, ToolResultEvent, TranscriptEvent } from "../transcripts/types";
import { describeCall, errorDoc, storedExitCode, storedResult, type FtsDoc } from "./calls";
import { resetDb, type Database } from "./db";
import { endsLineAt, readCompleteLines } from "./lines";
import { applyToDraft, loadDraft, recomputeSessions, saveDraft, type SessionDraft } from "./sessions";
import type { FileRow, NoteKind } from "./schema";

export interface IndexOptions {
  /** Claude config dir; transcripts are <claudeDir>/projects/**\/*.jsonl. */
  readonly claudeDir: string;
  /** User home (normalized); used for project attribution. */
  readonly home: string;
  /** What a leading `~` in recorded commands meant (Git Bash: $HOME, which may differ from `home`). */
  readonly tildeHome?: string | undefined;
  /** Drop everything and re-read all files from offset 0. */
  readonly rebuild?: boolean;
  readonly onProgress?: (message: string) => void;
}

export interface IndexReport {
  readonly filesSeen: number;
  readonly filesUpdated: number;
  readonly bytesRead: number;
  readonly linesParsed: number;
  readonly callsAdded: number;
  readonly notesAdded: number;
  readonly sessionsTouched: number;
  readonly durationMs: number;
}

const PROMPT_MAX = 8000;
const TEXT_MAX = 4000;
const SUMMARY_MAX = 4000;

interface CallInfo {
  readonly tool: string;
  readonly target: string | null;
  readonly project: string | null;
  readonly session_id: string;
}

interface Counters {
  callsAdded: number;
  notesAdded: number;
}

function loadFileRows(db: Database): Map<string, FileRow> {
  const rows = db.query<FileRow, []>("SELECT * FROM files").all();
  return new Map(rows.map((r) => [r.path, r]));
}

function isChanged(f: TranscriptFile, row: FileRow | undefined): boolean {
  return row === undefined || row.size !== f.size || row.mtime_ms !== f.mtimeMs;
}

/** Drop everything derived from a file (or its whole session) so it is re-read from byte 0. */
function resetForRewrite(db: Database, row: FileRow): void {
  const sid = row.session_id;
  db.transaction(() => {
    if (sid === null) {
      for (const t of ["calls", "notes", "fts"]) db.query(`DELETE FROM ${t} WHERE file_id = ?`).run(row.id);
      db.query("UPDATE files SET size = 0, mtime_ms = 0, offset = 0, last_ts = NULL WHERE id = ?").run(row.id);
      return;
    }
    for (const t of ["calls", "notes", "fts", "prs"]) db.query(`DELETE FROM ${t} WHERE session_id = ?`).run(sid);
    db.query("DELETE FROM sessions WHERE id = ?").run(sid);
    db.query("UPDATE files SET size = 0, mtime_ms = 0, offset = 0, last_ts = NULL WHERE session_id = ?").run(sid);
  })();
}

/** Truncated or rewritten files invalidate their session; returns how many resets happened. */
function resetRewritten(db: Database, files: readonly TranscriptFile[], rows: ReadonlyMap<string, FileRow>): number {
  let resets = 0;
  for (const f of files) {
    const row = rows.get(f.path);
    if (row === undefined || row.offset === 0 || !isChanged(f, row)) continue;
    if (f.size >= row.offset && endsLineAt(f.path, row.offset)) continue;
    resetForRewrite(db, row);
    resets++;
  }
  return resets;
}

class FileIndexer {
  private lastTs: string | null;
  private sessionId: string | null;
  private agentId: string | null;
  private readonly drafts = new Map<string, SessionDraft>();
  private readonly streamProject = new Map<string, string | null>();
  private readonly callCache = new Map<string, CallInfo>();

  constructor(
    private readonly db: Database,
    private readonly fileId: number,
    private readonly file: TranscriptFile,
    row: FileRow | undefined,
    private readonly resolver: ProjectResolver,
    private readonly touched: Set<string>,
    private readonly counters: Counters,
  ) {
    this.lastTs = row?.last_ts ?? null;
    this.sessionId = row?.session_id ?? null;
    this.agentId = row?.agent_id ?? null;
  }

  onLine(buf: Buffer, start: number, end: number, seq: number): void {
    if (isNoisePrefix(buf.toString("latin1", start, Math.min(end, start + PREFIX_PROBE_CHARS)))) return;
    const events = parseLine(buf.toString("utf8", start, end), {
      sessionIdHint: this.sessionId ?? this.file.sessionHint,
      sidechainFile: this.file.sidechain,
      lastTs: this.lastTs,
    });
    const noteOrdinals = new Map<string, number>();
    for (const ev of events) {
      if (ev.ts !== null) this.lastTs = ev.ts;
      this.sessionId ??= ev.sessionId;
      this.agentId ??= ev.agentId;
      this.touched.add(ev.sessionId);
      applyToDraft(this.draftFor(ev.sessionId), ev);
      this.store(ev, seq, noteOrdinals);
    }
  }

  finish(endOffset: number): void {
    for (const d of this.drafts.values()) saveDraft(this.db, d);
    this.db
      .query("UPDATE files SET size = ?, mtime_ms = ?, offset = ?, last_ts = ?, session_id = ?, agent_id = ? WHERE id = ?")
      .run(this.file.size, this.file.mtimeMs, endOffset, this.lastTs, this.sessionId, this.agentId, this.fileId);
  }

  private draftFor(id: string): SessionDraft {
    let d = this.drafts.get(id);
    if (d === undefined) {
      d = loadDraft(this.db, id);
      this.drafts.set(id, d);
    }
    return d;
  }

  private store(ev: TranscriptEvent, seq: number, ordinals: Map<string, number>): void {
    switch (ev.kind) {
      case "call":
        return this.storeCall(ev, seq);
      case "result":
        return this.storeResult(ev);
      case "prompt":
        return this.storeNote(ev, seq, ordinals, ev.source === "human" ? "prompt" : ev.source, clip(ev.text, PROMPT_MAX));
      case "text":
        return this.storeNote(ev, seq, ordinals, "text", clip(ev.text, TEXT_MAX));
      case "summary":
        return this.storeNote(ev, seq, ordinals, "summary", clip(ev.text, SUMMARY_MAX));
      case "pr":
        this.db
          .query("INSERT OR REPLACE INTO prs (session_id, url, number, repo, ts) VALUES (?, ?, ?, ?, ?)")
          .run(ev.sessionId, ev.url, ev.number, ev.repo, ev.ts);
        return;
      default:
        return;
    }
  }

  private storeCall(ev: ToolCallEvent, seq: number): void {
    const f = describeCall(ev, this.resolver);
    this.streamProject.set(streamKey(ev.sessionId, ev.agentId), f.project);
    this.callCache.set(ev.callId, { tool: ev.tool, target: f.target, project: f.project, session_id: ev.sessionId });
    const res = this.db
      .query(
        `INSERT OR IGNORE INTO calls (id, file_id, session_id, agent_id, seq, ts, tool, target, input, cwd, project)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(ev.callId, this.fileId, ev.sessionId, ev.agentId, seq, ev.ts, ev.tool, f.target, f.input, ev.cwd, f.project);
    if (res.changes === 0) return;
    this.counters.callsAdded++;
    if (f.doc !== null) this.addDoc(f.doc, `c:${ev.callId}`, ev.sessionId, f.project, ev.ts);
  }

  private storeResult(ev: ToolResultEvent): void {
    const info =
      this.callCache.get(ev.callId) ??
      this.db.query<CallInfo, [string]>("SELECT tool, target, project, session_id FROM calls WHERE id = ?").get(ev.callId);
    if (info === null || info === undefined) return;
    const res = this.db
      .query("UPDATE calls SET status = ?, exit_code = ?, result = ?, result_ts = ? WHERE id = ? AND status = 'pending'")
      .run(ev.status, storedExitCode(info.tool, ev.status, ev.exitCode), storedResult(ev.status, ev.text), ev.ts, ev.callId);
    if (res.changes === 0 || ev.status !== "error") return;
    this.addDoc(errorDoc(info.tool, info.target, ev.text), `c:${ev.callId}`, info.session_id, info.project, ev.ts);
  }

  private storeNote(ev: TranscriptEvent, seq: number, ordinals: Map<string, number>, kind: NoteKind, text: string): void {
    let uuid = ev.uuid;
    if (uuid !== null) {
      const n = ordinals.get(uuid) ?? 0;
      ordinals.set(uuid, n + 1);
      if (n > 0) uuid = `${uuid}#${n}`;
    }
    const project = this.noteProject(ev);
    const res = this.db
      .query(
        `INSERT OR IGNORE INTO notes (uuid, file_id, session_id, agent_id, seq, ts, kind, project, text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(uuid, this.fileId, ev.sessionId, ev.agentId, seq, ev.ts, kind, project, text);
    if (res.changes === 0) return;
    this.counters.notesAdded++;
    this.addDoc({ kind, text }, `n:${String(res.lastInsertRowid)}`, ev.sessionId, project, ev.ts);
  }

  private noteProject(ev: TranscriptEvent): string | null {
    const key = streamKey(ev.sessionId, ev.agentId);
    if (!this.streamProject.has(key)) {
      const row = this.db
        .query<{ project: string | null }, [string, string | null]>(
          "SELECT project FROM calls WHERE session_id = ? AND agent_id IS ? ORDER BY seq DESC LIMIT 1",
        )
        .get(ev.sessionId, ev.agentId);
      this.streamProject.set(key, row?.project ?? null);
    }
    return this.streamProject.get(key) ?? this.resolver.resolve(ev.cwd);
  }

  private addDoc(doc: FtsDoc, ref: string, sessionId: string, project: string | null, ts: string | null): void {
    this.db
      .query("INSERT INTO fts (text, kind, ref, session_id, project, ts, file_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(doc.text, doc.kind, ref, sessionId, project, ts, this.fileId);
  }
}

function streamKey(sessionId: string, agentId: string | null): string {
  return `${sessionId}\u0000${agentId ?? ""}`;
}

/** Idempotent under concurrency: another maggi-cl process may have inserted the row first. */
function fileIdFor(db: Database, path: string, row: FileRow | undefined): number {
  if (row !== undefined) return row.id;
  db.query("INSERT OR IGNORE INTO files (path) VALUES (?)").run(path);
  const id = db.query<{ id: number }, [string]>("SELECT id FROM files WHERE path = ?").get(path)?.id;
  if (id === undefined) throw new Error(`could not register transcript ${path}`);
  return id;
}

function freshRow(db: Database, path: string): FileRow | undefined {
  return db.query<FileRow, [string]>("SELECT * FROM files WHERE path = ?").get(path) ?? undefined;
}

export function updateIndex(db: Database, opts: IndexOptions): IndexReport {
  const started = performance.now();
  if (opts.rebuild === true) resetDb(db);
  const files = discoverTranscripts(opts.claudeDir);
  let rows = loadFileRows(db);
  if (resetRewritten(db, files, rows) > 0) rows = loadFileRows(db);
  const resolver = new ProjectResolver(opts.home, diskProbe, IS_WINDOWS, opts.tildeHome);
  const touched = new Set<string>();
  const counters: Counters = { callsAdded: 0, notesAdded: 0 };
  let filesUpdated = 0;
  let bytesRead = 0;
  let linesParsed = 0;
  for (const f of files) {
    if (!isChanged(f, rows.get(f.path))) continue;
    // IMMEDIATE takes the write lock before reading, and the row is re-read under it:
    // a concurrent maggi-cl process may have indexed this file since `rows` was loaded.
    db.transaction(() => {
      const row = freshRow(db, f.path);
      if (!isChanged(f, row)) return;
      const indexer = new FileIndexer(db, fileIdFor(db, f.path, row), f, row, resolver, touched, counters);
      const r = readCompleteLines(f.path, row?.offset ?? 0, f.size, (buf, s, e, seq) => indexer.onLine(buf, s, e, seq));
      indexer.finish(r.endOffset);
      bytesRead += r.bytesRead;
      linesParsed += r.lines;
      if (r.bytesRead > 0) filesUpdated++;
    }).immediate();
    opts.onProgress?.(`indexed ${f.path}`);
  }
  if (touched.size > 0) recomputeSessions(db, touched, opts.home);
  return {
    filesSeen: files.length,
    filesUpdated,
    bytesRead,
    linesParsed,
    callsAdded: counters.callsAdded,
    notesAdded: counters.notesAdded,
    sessionsTouched: touched.size,
    durationMs: performance.now() - started,
  };
}
