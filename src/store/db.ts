import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ALL_TABLES, DDL, SCHEMA_VERSION } from "./schema";

export { Database };

/** Generous: a concurrent maggi-cl may hold the write lock while it indexes one large transcript. */
const BUSY_TIMEOUT_MS = 20_000;
/** Budget for retrying when SQLite answers BUSY without waiting (see withBusyRetry). */
const BUSY_RETRY_MS = 10_000;

export function isBusyError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (typeof code === "string" && code.startsWith("SQLITE_BUSY")) || /database is locked/i.test(error.message);
}

/**
 * Run `fn`, retrying with jittered backoff while SQLite reports BUSY. The busy timeout
 * does not cover every case: SQLite returns BUSY at once when waiting could deadlock,
 * e.g. several processes switching a brand-new database to WAL at the same moment.
 */
export function withBusyRetry<T>(fn: () => T, budgetMs: number = BUSY_RETRY_MS, sleep: (ms: number) => void = Bun.sleepSync): T {
  const deadline = Date.now() + budgetMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return fn();
    } catch (error: unknown) {
      if (!isBusyError(error) || Date.now() >= deadline) throw error;
      sleep(Math.min(20 * 2 ** attempt, 200) + Math.random() * 20);
    }
  }
}

function readVersion(db: Database): number | null {
  try {
    const row = db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'schema_version'").get();
    return row ? Number(row.value) : null;
  } catch {
    return null;
  }
}

function rebuildTables(db: Database): void {
  for (const table of ALL_TABLES) db.run(`DROP TABLE IF EXISTS ${table}`);
  for (const stmt of DDL) db.run(stmt);
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]);
}

/**
 * Create or upgrade the schema exactly once when several maggi-cl processes open a
 * fresh index at the same moment: the check is repeated under the write lock, so
 * a process that lost the race never drops tables the winner is already filling.
 */
function ensureSchema(db: Database): void {
  if (readVersion(db) === SCHEMA_VERSION) return;
  db.transaction(() => {
    if (readVersion(db) !== SCHEMA_VERSION) rebuildTables(db);
  }).immediate();
}

/**
 * Open (creating if needed) the index database. The index is a derived cache,
 * so a schema-version mismatch simply drops and recreates every table.
 */
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  try {
    db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    withBusyRetry(() => {
      // WAL persists in the file: only a brand-new index needs the exclusive switch.
      if (path !== ":memory:" && db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode !== "wal") {
        db.run("PRAGMA journal_mode = WAL");
      }
      db.run("PRAGMA synchronous = NORMAL");
      ensureSchema(db);
    });
  } catch (error: unknown) {
    db.close();
    throw error;
  }
  return db;
}

/** Drop and recreate all tables (used by `maggi-cl index --rebuild`). */
export function resetDb(db: Database): void {
  db.transaction(() => rebuildTables(db)).immediate();
}
