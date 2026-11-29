import { flagBool, flagNumber, flagString } from "../core/args";
import { UsageError, type CommandModule, type FlagSpec, type IO, type ParsedArgs } from "../core/io";
import { maggiClHome } from "../core/paths";
import { fmtDay, oneLine, shortId } from "../core/text";
import type { RecallContext } from "../recall/context";
import { errorTextFromLines } from "../recall/deja";
import { openLogStore } from "../runner/logstore";
import { findFixes, type FixMatch, type FixResult } from "../recall/fix";
import { MEMORY_FLAGS, openFor, printJson } from "../recall/flags";
import { describeCall, inputDelta, projectName } from "../recall/render";
import { sessionTitle } from "../recall/rows";
import { resolveProjectRef } from "../recall/scope";

const DEFAULT_LIMIT = 4;
const MAX_ACTIONS = 5;
const OUTCOME_LABEL: Readonly<Record<string, string>> = {
  resolved: "✓ resolved",
  "worked-around": "~ a similar command later succeeded",
  unresolved: "✗ unresolved",
};

function renderMatch(m: FixMatch, i: number, ctx: RecallContext): string[] {
  const f = m.failure;
  const title = sessionTitle(ctx.db, f.session_id);
  const exit = f.exit_code !== null && f.exit_code !== 0 ? ` → exit ${f.exit_code}` : "";
  const match = `${Math.round(m.similarity * 100)}% match`;
  const lines = [
    `${i + 1}. ${OUTCOME_LABEL[m.recovery.outcome] ?? m.recovery.outcome} · ${match} · ${fmtDay(f.ts)} · ${projectName(f.project, ctx.home)} · ${shortId(f.session_id)} "${oneLine(title ?? "untitled", 50)}"`,
    `   ${describeCall(f, f.project, ctx.home, 100)}${exit}`,
    `   ${oneLine(m.digest.headline, 160)}`,
  ];
  const r = m.recovery;
  if (r.resolvedBy !== null) {
    const retried = r.retries > 0 ? `, ${r.retries} failed retr${r.retries === 1 ? "y" : "ies"}` : "";
    const when = r.gap === 0 ? "on the next call" : `${r.gap} calls later${retried}`;
    const what = `${describeCall(r.resolvedBy, f.project, ctx.home, 90)}${inputDelta(f, r.resolvedBy)}`;
    lines.push(`   ${r.outcome === "resolved" ? "succeeded" : "then succeeded"} ${when}: ${what}`);
  }
  if (r.actions.length > 0) {
    lines.push(`   ${r.outcome === "unresolved" ? "what came next" : "changes in between"}:`);
    for (const a of r.actions.slice(0, MAX_ACTIONS)) lines.push(`     ${describeCall(a, f.project, ctx.home, 110)}`);
    if (r.actions.length > MAX_ACTIONS) lines.push(`     … +${r.actions.length - MAX_ACTIONS} more`);
  }
  return lines;
}

function render(result: FixResult, ctx: RecallContext): string {
  const head = `maggi-cl fix · ${oneLine(result.query.headline, 140)}`;
  if (result.matches.length === 0) {
    const searched = result.terms.length > 0 ? ` (searched: ${result.terms.join(", ")})` : "";
    return `${head}\nno similar past failures${searched}`;
  }
  const lines = [head, `${result.matches.length} best of ${result.candidates} similar past failures`, ""];
  result.matches.forEach((m, i) => {
    lines.push(...renderMatch(m, i, ctx), "");
  });
  return lines.join("\n").trimEnd();
}

async function errorText(args: ParsedArgs, io: IO): Promise<string> {
  const logKey = flagString(args, "log");
  if (logKey !== undefined) {
    const store = openLogStore(maggiClHome(io.env));
    const run = store.get(logKey);
    if (run === null) throw new UsageError(`no run log "${logKey}" (see: maggi-cl log --list)`);
    return errorTextFromLines(store.readLines(run.id)).trim();
  }
  const inline = [...args.positionals, ...args.rest].join(" ").trim();
  if (inline !== "") return inline;
  return io.stdinIsTTY ? "" : (await io.readStdin()).trim();
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const text = await errorText(args, io);
  if (text === "") {
    io.err('maggi-cl fix: give the error text: maggi-cl fix "<error line>", or pipe output into it');
    return 2;
  }
  const ctx = openFor(args, io);
  try {
    const here = resolveProjectRef(ctx, io.cwd, undefined);
    const result = findFixes(ctx.db, {
      text,
      project: here.ok ? here.project : null,
      excludeSession: flagBool(args, "include-current") ? null : ctx.currentSession,
      limit: flagNumber(args, "limit") ?? DEFAULT_LIMIT,
    });
    if (flagBool(args, "json")) printJson(io, result);
    else io.out(render(result, ctx));
    return 0;
  } finally {
    ctx.close();
  }
}

const JSON_FLAG = MEMORY_FLAGS.json as FlagSpec;
const STALE_FLAG = MEMORY_FLAGS.stale as FlagSpec;

export const command: CommandModule = {
  spec: {
    name: "fix",
    group: "memory",
    summary: "find past occurrences of an error and what fixed them",
    usage: ['fix "<error text>"', "fix --log last", "<command> 2>&1 | maggi-cl fix"],
    flags: {
      json: JSON_FLAG,
      stale: STALE_FLAG,
      log: { type: "string", describe: "take the error from an maggi-cl run log (id or last)" },
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "matches to show" },
      "include-current": { type: "boolean", describe: "also match failures from the live session" },
    },
    details: "Paste the most specific error line you have (codes like TS2307 or ENOENT help). Matches from this repo rank higher.",
  },
  main,
};
