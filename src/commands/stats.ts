import { flagBool, flagNumber } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { fmtCount, fmtDay } from "../core/text";
import { MEMORY_FLAGS, openFor, printJson, since } from "../recall/flags";
import { displayTool } from "../recall/lessons";
import { projectName } from "../recall/render";
import { computeStats } from "../recall/stats";

const DEFAULT_LIMIT = 10;

function pct(part: number, whole: number): string {
  return whole === 0 ? "0%" : `${((100 * part) / whole).toFixed(1)}%`;
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const ctx = openFor(args, io);
  try {
    const s = computeStats(ctx.db, since(args, ctx), flagNumber(args, "limit") ?? DEFAULT_LIMIT);
    if (flagBool(args, "json")) {
      printJson(io, s);
      return 0;
    }
    const cost = s.costUsd !== null && s.costSessions > 0 ? ` · $${s.costUsd.toFixed(2)} over ${s.costSessions} sessions` : "";
    const lines = [
      `engram stats · ${fmtCount(s.sessions)} sessions · ${fmtCount(s.agents)} subagent streams · ${fmtDay(s.firstTs)} → ${fmtDay(s.lastTs)}`,
      `${fmtCount(s.calls)} tool calls · ${fmtCount(s.errors)} errors (${pct(s.errors, s.calls)}) · ${fmtCount(s.denied)} denied · ${fmtCount(s.prompts)} prompts${cost} · +${fmtCount(s.linesAdded)} −${fmtCount(s.linesRemoved)} lines`,
      "",
      "tools (calls · error rate):",
      ...s.tools.map((t) => `  ${displayTool(t.tool).padEnd(28)} ${fmtCount(t.calls).padStart(7)} · ${pct(t.errors, t.calls)}`),
      "",
      "projects (calls · sessions):",
      ...s.projects.map((p) => `  ${projectName(p.project, ctx.home).padEnd(28)} ${fmtCount(p.calls).padStart(7)} · ${p.sessions}  ${p.project}`),
      "",
      `busiest days: ${s.days.map((d) => `${d.day} (${fmtCount(d.calls)})`).join(" · ")}`,
    ];
    io.out(lines.join("\n"));
    return 0;
  } finally {
    ctx.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "stats",
    group: "memory",
    summary: "usage overview: tools, error rates, projects, busiest days, cost",
    usage: ["stats", "stats --days 7"],
    flags: {
      ...MEMORY_FLAGS,
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "rows per table" },
    },
  },
  main,
};
