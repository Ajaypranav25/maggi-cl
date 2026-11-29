import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ALL_TABLES, DDL, SCHEMA_VERSION } from "./schema";

export { Database };

/** Generous: a concurrent engram may hold the write lock while it indexes one large transcript. */
const BUSY_TIMEOUT_MS = 20_000;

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
 * Create or upgrade the schema exactly once when several engram processes open a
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
  db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  if (path !== ":memory:") db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");
  ensureSchema(db);
  return db;
}

/** Drop and recreate all tables (used by `engram index --rebuild`). */
export function resetDb(db: Database): void {
  db.transaction(() => rebuildTables(db)).immediate();
}
