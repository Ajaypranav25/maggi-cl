// LANE B: `maggi-cl index` — bring the transcript index up to date.
import { flagBool } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { claudeDir, maggiClHome, userHome } from "../core/paths";
import { fmtCount, fmtDuration } from "../core/text";
import { openDb, type Database } from "../store/db";
import { updateIndex, type IndexReport } from "../store/indexer";

interface DbTotals {
  readonly sessions: number;
  readonly calls: number;
}

function dbTotals(db: Database): DbTotals {
  const row = db
    .query<DbTotals, []>("SELECT (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM calls) AS calls")
    .get();
  return row ?? { sessions: 0, calls: 0 };
}

export function formatReport(r: IndexReport, totals: DbTotals): string {
  return [
    `indexed ${fmtCount(r.filesUpdated)}/${fmtCount(r.filesSeen)} files`,
    `+${fmtCount(r.linesParsed)} lines`,
    `+${fmtCount(r.callsAdded)} calls`,
    `+${fmtCount(r.notesAdded)} notes`,
    fmtDuration(r.durationMs),
    `db: ${fmtCount(totals.sessions)} sessions, ${fmtCount(totals.calls)} calls`,
  ].join(" · ");
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const db = openDb(`${maggiClHome(io.env)}/index.db`);
  try {
    const report = updateIndex(db, {
      claudeDir: claudeDir(io.env),
      home: userHome(io.env),
      tildeHome: io.env.HOME,
      rebuild: flagBool(args, "rebuild"),
    });
    if (!flagBool(args, "quiet")) io.out(formatReport(report, dbTotals(db)));
    return 0;
  } finally {
    db.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "index",
    group: "admin",
    summary: "update the transcript index (memory commands do this automatically)",
    usage: ["index [--rebuild] [--quiet]"],
    flags: {
      rebuild: { type: "boolean", describe: "drop and rebuild the index from scratch" },
      quiet: { type: "boolean", alias: "q", describe: "print nothing on success" },
    },
  },
  main,
};
