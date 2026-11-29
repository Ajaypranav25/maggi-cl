import { flagBool, flagNumber, flagString } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { fmtAge, fmtCount, fmtDay, oneLine } from "../core/text";
import type { RecallContext } from "../recall/context";
import { MEMORY_FLAGS, openFor, printJson, since } from "../recall/flags";
import { findLessons, type LessonsResult } from "../recall/lessons";
import { projectName } from "../recall/render";
import { resolveProjectRef } from "../recall/scope";

const DEFAULT_LIMIT = 12;
const DEFAULT_MIN = 2;
const SAMPLE = 6;

function render(r: LessonsResult, ctx: RecallContext, project: string | null): string {
  const scope = project === null ? "all projects" : projectName(project, ctx.home);
  const head = `maggi-cl lessons · ${scope} · ${fmtCount(r.totalErrors)} failed tool calls in ${r.totalSessions} sessions · ${fmtDay(r.firstTs)} → ${fmtDay(r.lastTs)}`;
  if (r.lessons.length === 0) return `${head}\nno recurring failure patterns`;
  const lines = [head, `${r.clusters} recurring patterns; top ${r.lessons.length}:`, ""];
  r.lessons.forEach((l, i) => {
    lines.push(`${String(i + 1).padStart(2)}. ${l.count}× ${l.group} · ${oneLine(l.headline, 120)}`);
    const usual = l.pattern !== null && l.sampled > 0 ? ` · usual: ${l.pattern} (${l.patternCount}/${l.sampled})` : "";
    const sessions = l.sessions === 1 ? "1 session" : `${l.sessions} sessions`;
    lines.push(`    ${sessions} · last ${fmtAge(l.lastTs, ctx.now)} · recovered ${l.recovered} of ${l.sampled} sampled${usual}`);
    if (l.hint !== null) lines.push(`    → ${l.hint}`);
  });
  return lines.join("\n");
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const ctx = openFor(args, io);
  try {
    let project: string | null = null;
    const ref = flagString(args, "project") ?? (flagBool(args, "here") ? "" : undefined);
    if (ref !== undefined) {
      const resolved = resolveProjectRef(ctx, io.cwd, ref === "" ? undefined : ref);
      if (!resolved.ok) {
        io.err(`maggi-cl lessons: ${resolved.message}`);
        return 1;
      }
      project = resolved.project;
    }
    const result = findLessons(ctx.db, {
      project,
      since: since(args, ctx),
      minCount: flagNumber(args, "min") ?? DEFAULT_MIN,
      limit: flagNumber(args, "limit") ?? DEFAULT_LIMIT,
      sample: SAMPLE,
      includeHarness: flagBool(args, "all"),
    });
    if (flagBool(args, "json")) printJson(io, result);
    else io.out(render(result, ctx, project));
    return 0;
  } finally {
    ctx.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "lessons",
    group: "memory",
    summary: "recurring failure patterns across sessions, with the usual recovery and a hint",
    usage: ["lessons", "lessons --here --days 30", "lessons --project hindsight"],
    flags: {
      ...MEMORY_FLAGS,
      project: { type: "string", alias: "p", describe: "only this project (path or name fragment)" },
      here: { type: "boolean", describe: "only the current directory's project" },
      min: { type: "number", default: DEFAULT_MIN, describe: "minimum occurrences for a pattern" },
      all: { type: "boolean", describe: "include harness conditions (classifier outages, usage limits, API overload)" },
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "patterns to show" },
    },
    details:
      "Mistakes you keep repeating, mined from every failed tool call; patterns seen in more sessions rank first. Worth a look at the start of a long task.",
  },
  main,
};
