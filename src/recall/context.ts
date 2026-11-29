import type { IO } from "../core/io";
import { claudeDir, maggiClHome, ProjectResolver, userHome } from "../core/paths";
import { openDb, type Database } from "../store/db";
import { updateIndex, type IndexReport } from "../store/indexer";

/** Everything a recall query needs: an up-to-date index plus who/when/where we are. */
export interface RecallContext {
  readonly db: Database;
  readonly home: string;
  readonly now: Date;
  /** The live Claude Code session (CLAUDE_CODE_SESSION_ID), excluded from "past" answers. */
  readonly currentSession: string | null;
  readonly resolver: ProjectResolver;
  readonly report: IndexReport | null;
  close(): void;
}

export interface OpenOptions {
  /** Run an incremental index update first (cheap when nothing changed). */
  readonly refresh: boolean;
  /** Override the index location (tests). */
  readonly dbPath?: string;
}

export function indexPath(io: IO): string {
  return `${maggiClHome(io.env)}/index.db`;
}

export function openRecall(io: IO, opts: OpenOptions): RecallContext {
  const home = userHome(io.env);
  const db = openDb(opts.dbPath ?? indexPath(io));
  let report: IndexReport | null = null;
  if (opts.refresh) {
    try {
      report = updateIndex(db, { claudeDir: claudeDir(io.env), home, tildeHome: io.env.HOME });
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      io.err(`maggi-cl: index refresh failed (${reason}); answering from the existing index`);
    }
  }
  const session = io.env.CLAUDE_CODE_SESSION_ID;
  return {
    db,
    home,
    now: io.now(),
    currentSession: session !== undefined && session !== "" ? session : null,
    resolver: new ProjectResolver(home),
    report,
    close: () => db.close(),
  };
}

/** ISO timestamp `days` before `now`, or null when days is not a positive number. */
export function sinceIso(now: Date, days: number | undefined): string | null {
  if (days === undefined || !Number.isFinite(days) || days <= 0) return null;
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}
