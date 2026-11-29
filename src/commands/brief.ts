import { flagBool, flagNumber, flagString } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { fmtAge, fmtCount, fmtDay, oneLine, shortId } from "../core/text";
import { activeProjects, buildBrief, type Brief } from "../recall/brief";
import type { RecallContext } from "../recall/context";
import { MEMORY_FLAGS, openFor, printJson, since } from "../recall/flags";
import { projectName, relPath } from "../recall/render";
import { isHome, resolveProjectRef } from "../recall/scope";
import { listSessions } from "../recall/sessions";

const DEFAULT_LIMIT = 8;

function renderBrief(b: Brief, ctx: RecallContext): string {
  const name = projectName(b.project, ctx.home);
  const lines = [`maggi-cl brief · ${name} · ${b.project}`];
  if (b.totals.calls === 0) return `${lines[0]}\nno recorded activity here yet (try: maggi-cl brief <name>, maggi-cl sessions)`;
  lines.push(
    `${fmtCount(b.totals.sessions)} sessions · ${fmtCount(b.totals.calls)} tool calls · ${fmtCount(b.totals.errors)} errors · ${fmtDay(b.totals.firstTs)} → ${fmtDay(b.totals.lastTs)} (${fmtAge(b.totals.lastTs, ctx.now)})`,
  );
  if (b.thread !== null) {
    lines.push("", `open thread — ${fmtDay(b.thread.lastReply?.ts ?? b.thread.lastAsk?.ts)} · ${shortId(b.thread.sessionId)} "${oneLine(b.thread.title ?? "untitled", 60)}":`);
    if (b.thread.lastAsk !== null) lines.push(`  last ask:   ${oneLine(b.thread.lastAsk.text, 220)}`);
    if (b.thread.lastReply !== null) lines.push(`  last reply: ${oneLine(b.thread.lastReply.text, 420)}`);
  }
  lines.push("", "recent sessions:");
  for (const s of b.sessions.slice(0, DEFAULT_LIMIT)) {
    const err = s.errors > 0 ? ` · ${s.errors} err` : "";
    lines.push(`  ${fmtDay(s.lastTs)}  ${shortId(s.id)}  ${oneLine(s.title ?? "untitled", 52).padEnd(52)}  ${s.calls} calls${err}${s.current ? "  ← now" : ""}`);
  }
  if (b.commands.length > 0) {
    lines.push("", "commands that worked here:");
    const width = Math.min(34, Math.max(...b.commands.map((c) => c.family.length)));
    for (const c of b.commands) {
      const fail = c.failed > 0 ? ` ✗${c.failed}` : "";
      const eg = c.example !== c.family ? `  e.g. ${oneLine(c.example, 70)}` : "";
      lines.push(`  ${oneLine(c.family, 34).padEnd(width)}  ✓${c.ok}${fail}  ${fmtAge(c.lastOk, ctx.now)}${eg}`);
    }
  }
  if (b.failures.length > 0) {
    lines.push("", "recurring failures here:");
    for (const f of b.failures) {
      lines.push(`  ${f.count}× ${f.group} · ${oneLine(f.headline, 110)}`);
      const usual = f.pattern !== null ? ` · usual: ${f.pattern}` : "";
      lines.push(`     recovered ${f.recovered} of ${f.sampled} sampled${usual}${f.hint !== null ? `\n     hint: ${f.hint}` : ""}`);
    }
  }
  if (b.hotFiles.length > 0) {
    lines.push("", `hot files: ${b.hotFiles.map((f) => `${relPath(f.path, b.project, ctx.home)} ×${f.edits}`).join(" · ")}`);
  }
  if (b.prs.length > 0) {
    lines.push(`PRs: ${b.prs.map((p) => `${p.number !== null ? `#${p.number} ` : ""}${p.url} (${fmtDay(p.ts)})`).join(" · ")}`);
  }
  return lines.join("\n");
}

/** Below this many calls a "project" is an incidental touch, not a place you worked. */
const MIN_OVERVIEW_CALLS = 5;
const OVERVIEW_ROWS = 10;

function renderOverview(ctx: RecallContext, sinceTs: string | null): string {
  const projects = activeProjects(ctx.db, sinceTs, 60)
    .filter((p) => !isHome(ctx, p.project) && p.calls >= MIN_OVERVIEW_CALLS)
    .slice(0, OVERVIEW_ROWS);
  const sessions = listSessions(ctx.db, { project: null, since: sinceTs, limit: 8 });
  const lines = ["maggi-cl brief · ~ (home is not one project — here is the landscape)", "", "recently active projects:"];
  for (const p of projects) {
    lines.push(`  ${fmtDay(p.lastTs)}  ${projectName(p.project, ctx.home).padEnd(22)}  ${fmtCount(p.calls).padStart(6)} calls · ${p.sessions} sessions  ${p.project}`);
  }
  lines.push("", "recent sessions:");
  for (const s of sessions) {
    const now = s.id === ctx.currentSession ? "  ← now" : "";
    lines.push(`  ${fmtDay(s.last_ts)}  ${shortId(s.id)}  ${oneLine(s.title ?? s.first_prompt ?? "untitled", 56).padEnd(56)}  ${projectName(s.project, ctx.home)}${now}`);
  }
  lines.push("", "next: maggi-cl brief <project-name-or-path>");
  return lines.join("\n");
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const ctx = openFor(args, io);
  try {
    const explicit = args.positionals[0] ?? flagString(args, "project");
    const ref = resolveProjectRef(ctx, io.cwd, explicit);
    if (!ref.ok) {
      io.err(`maggi-cl brief: ${ref.message}`);
      return 1;
    }
    const sinceTs = since(args, ctx);
    if (isHome(ctx, ref.project) && explicit === undefined) {
      if (flagBool(args, "json")) printJson(io, { projects: activeProjects(ctx.db, sinceTs, 12) });
      else io.out(renderOverview(ctx, sinceTs));
      return 0;
    }
    const brief = buildBrief(ctx.db, {
      project: ref.project,
      currentSession: ctx.currentSession,
      since: sinceTs,
      limit: flagNumber(args, "limit") ?? DEFAULT_LIMIT,
    });
    if (flagBool(args, "json")) printJson(io, { ...brief, alternatives: ref.alternatives });
    else {
      io.out(renderBrief(brief, ctx));
      if (ref.alternatives.length > 0) io.out(`\nalso matches "${explicit}": ${ref.alternatives.join(" · ")} (pass a path to choose)`);
    }
    return 0;
  } finally {
    ctx.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "brief",
    group: "memory",
    summary: "what happened in this project before: open thread, sessions, working commands, failures, hot files",
    usage: ["brief [path-or-name]", "brief --days 14"],
    flags: {
      ...MEMORY_FLAGS,
      project: { type: "string", alias: "p", describe: "project path or name fragment (same as the positional)" },
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "rows per section" },
    },
    details: "Run it first when (re)entering a repo. In the home dir it shows the landscape of recent projects.",
  },
  main,
};
