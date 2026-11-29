import { flagBool, flagNumber, flagString } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { fmtCount, fmtDay, fmtDuration, oneLine, shortId } from "../core/text";
import type { RecallContext } from "../recall/context";
import { MEMORY_FLAGS, openFor, printJson, since } from "../recall/flags";
import { projectName, relPath } from "../recall/render";
import { findSessionByPrefix } from "../recall/rows";
import { resolveProjectRef } from "../recall/scope";
import { listSessions, pickTurns, replaySession, type Replay, type Turn } from "../recall/sessions";
import type { SessionRow } from "../store/schema";

const DEFAULT_LIMIT = 15;
/** A replay beyond this many turns shows the first 2 and the most recent ones (keeps it around 1.5k tokens). */
const DEFAULT_TURNS = 12;
const MAX_EDITED = 4;

function hhmm(iso: string | null): string {
  return iso !== null && iso.length >= 16 ? iso.slice(11, 16) : "--:--";
}

function renderList(rows: readonly SessionRow[], ctx: RecallContext): string {
  const lines = [`maggi-cl sessions · ${rows.length} most recent`];
  for (const s of rows) {
    const err = s.n_errors > 0 ? ` · ${s.n_errors} err` : "";
    const agents = s.n_agents > 0 ? ` · ${s.n_agents} agents` : "";
    const now = s.id === ctx.currentSession ? "  ← now" : "";
    lines.push(
      `${fmtDay(s.last_ts)}  ${shortId(s.id)}  ${projectName(s.project, ctx.home).slice(0, 16).padEnd(16)}  ${String(s.n_calls).padStart(5)} calls${err}${agents}  ${oneLine(s.title ?? s.first_prompt ?? "untitled", 60)}${now}`,
    );
  }
  return lines.join("\n");
}

function renderTurn(t: Turn, n: number, s: SessionRow, ctx: RecallContext): string[] {
  const lines = [`${n}. ${hhmm(t.prompt.ts)} › ${oneLine(t.prompt.text, 200)}`];
  if (t.calls.length > 0) {
    const tools = t.toolCounts.slice(0, 5).map(([tool, count]) => `${tool} ${count}`).join(", ");
    const err = t.errors > 0 ? ` · ${t.errors} errors` : "";
    const shown = t.edited.slice(0, MAX_EDITED).map((p) => relPath(p, s.project, ctx.home));
    const more = t.edited.length > MAX_EDITED ? ` (+${t.edited.length - MAX_EDITED})` : "";
    const edited = shown.length > 0 ? ` · edited: ${shown.join(", ")}${more}` : "";
    lines.push(`   ${t.calls.length} calls (${tools})${err}${edited}`);
  }
  if (t.reply !== null) lines.push(`   ⤷ ${oneLine(t.reply.text, 240)}`);
  return lines;
}

function renderReplay(r: Replay, ctx: RecallContext, maxTurns: number): string {
  const s = r.session;
  const span = s.first_ts !== null && s.last_ts !== null ? fmtDuration(Date.parse(s.last_ts) - Date.parse(s.first_ts)) : "?";
  const cost = s.cost_usd !== null ? ` · $${s.cost_usd.toFixed(2)}` : "";
  const delta = s.lines_added !== null ? ` · +${fmtCount(s.lines_added)} −${fmtCount(s.lines_removed ?? 0)} lines` : "";
  const lines = [
    `session ${s.id} · "${oneLine(s.title ?? "untitled", 80)}"`,
    `${fmtDay(s.first_ts)} ${hhmm(s.first_ts)} → ${fmtDay(s.last_ts)} ${hhmm(s.last_ts)} (${span}) · ${projectName(s.project, ctx.home)} (${s.project ?? "-"}) · branch ${s.branch ?? "-"}`,
    `${fmtCount(s.n_calls)} calls · ${s.n_errors} errors · ${s.n_agents} agents (${fmtCount(r.agentCalls)} agent calls)${cost}${delta}`,
    "",
  ];
  const w = pickTurns(r.turns, maxTurns);
  w.head.forEach((t, i) => lines.push(...renderTurn(t, i + 1, s, ctx)));
  if (w.hidden.length > 0) {
    const first = w.hidden[0] as Turn;
    const last = w.hidden[w.hidden.length - 1] as Turn;
    const calls = w.hidden.reduce((sum, t) => sum + t.calls.length, 0);
    lines.push(
      `   ⋯ ${w.hidden.length} more turns ${hhmm(first.prompt.ts)}–${hhmm(last.prompt.ts)} (${fmtCount(calls)} calls) · maggi-cl sessions ${shortId(s.id)} --turns ${r.turns.length}`,
    );
  }
  const offset = w.head.length + w.hidden.length;
  w.tail.forEach((t, i) => lines.push(...renderTurn(t, offset + i + 1, s, ctx)));
  if (r.prs.length > 0) lines.push("", `PRs: ${r.prs.map((p) => p.url).join(" · ")}`);
  return lines.join("\n");
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const ctx = openFor(args, io);
  try {
    const id = args.positionals[0];
    if (id !== undefined) {
      const found = findSessionByPrefix(ctx.db, id);
      if (found.length !== 1 || found[0] === undefined) {
        io.err(found.length === 0 ? `maggi-cl sessions: no session matches "${id}"` : `maggi-cl sessions: "${id}" is ambiguous: ${found.map((f) => shortId(f.id)).join(", ")}`);
        return 1;
      }
      const replay = replaySession(ctx.db, found[0]);
      if (flagBool(args, "json")) printJson(io, replay);
      else io.out(renderReplay(replay, ctx, Math.max(1, Math.floor(flagNumber(args, "turns") ?? DEFAULT_TURNS))));
      return 0;
    }
    let project: string | null = null;
    const ref = flagString(args, "project") ?? (flagBool(args, "here") ? "" : undefined);
    if (ref !== undefined) {
      const resolved = resolveProjectRef(ctx, io.cwd, ref === "" ? undefined : ref);
      if (!resolved.ok) {
        io.err(`maggi-cl sessions: ${resolved.message}`);
        return 1;
      }
      project = resolved.project;
    }
    const rows = listSessions(ctx.db, { project, since: since(args, ctx), limit: flagNumber(args, "limit") ?? DEFAULT_LIMIT });
    if (flagBool(args, "json")) printJson(io, rows);
    else io.out(renderList(rows, ctx));
    return 0;
  } finally {
    ctx.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "sessions",
    group: "memory",
    summary: "list past sessions, or replay one turn by turn",
    usage: ["sessions [--here | --project name]", "sessions <id-prefix>"],
    flags: {
      ...MEMORY_FLAGS,
      project: { type: "string", alias: "p", describe: "only sessions that touched this project" },
      here: { type: "boolean", describe: "only sessions that touched the current directory's project" },
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "rows to list" },
      turns: { type: "number", default: DEFAULT_TURNS, describe: "turns to replay before eliding the middle of a long session" },
    },
  },
  main,
};
