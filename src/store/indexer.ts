// LANE B owns this file (stub). Incremental transcript → SQLite indexer. Keep these exported types.
import type { Database } from "./db";

export interface IndexOptions {
  /** Claude config dir; transcripts are <claudeDir>/projects/**\/*.jsonl. */
  readonly claudeDir: string;
  /** User home (normalized); used for project attribution. */
  readonly home: string;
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

export function updateIndex(_db: Database, _opts: IndexOptions): IndexReport {
  throw new Error("updateIndex: not implemented yet");
}
