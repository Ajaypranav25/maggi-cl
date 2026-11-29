import { flagBool, flagNumber } from "../core/args";
import type { CommandModule, IO, ParsedArgs } from "../core/io";
import { maggiClHome } from "../core/paths";
import { fmtCount, fmtDay, fmtTokens } from "../core/text";
import { runSavings } from "../runner/format";
import { MAX_RUNS, openLogStore } from "../runner/logstore";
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
    const saved = runSavings(openLogStore(maggiClHome(io.env)).list(MAX_RUNS));
    if (flagBool(args, "json")) {
      printJson(io, { ...s, runSavings: saved });
      return 0;
    }
    const keptOut = saved.rawTokens === 0 ? 0 : Math.round((100 * (saved.rawTokens - saved.shownTokens)) / saved.rawTokens);
    const runLine =
      saved.runs === 0
        ? "maggi-cl run: no measured runs yet"
        : `maggi-cl run: ${fmtCount(saved.runs)} measured runs · ~${fmtTokens(saved.rawTokens)} tokens of output → ~${fmtTokens(saved.shownTokens)} shown (${keptOut}% kept out of context)`;
    const cost = s.costUsd !== null && s.costSessions > 0 ? ` · $${s.costUsd.toFixed(2)} over ${s.costSessions} sessions` : "";
    const lines = [
      `maggi-cl stats · ${fmtCount(s.sessions)} sessions · ${fmtCount(s.agents)} subagent streams · ${fmtDay(s.firstTs)} → ${fmtDay(s.lastTs)}`,
      `${fmtCount(s.calls)} tool calls · ${fmtCount(s.errors)} errors (${pct(s.errors, s.calls)}) · ${fmtCount(s.denied)} denied · ${fmtCount(s.prompts)} prompts${cost} · +${fmtCount(s.linesAdded)} −${fmtCount(s.linesRemoved)} lines`,
      "",
      "tools (calls · error rate):",
      ...s.tools.map((t) => `  ${displayTool(t.tool).padEnd(28)} ${fmtCount(t.calls).padStart(7)} · ${pct(t.errors, t.calls)}`),
      "",
      "projects (calls · sessions):",
      ...s.projects.map((p) => `  ${projectName(p.project, ctx.home).padEnd(28)} ${fmtCount(p.calls).padStart(7)} · ${p.sessions}  ${p.project}`),
      "",
      `busiest days: ${s.days.map((d) => `${d.day} (${fmtCount(d.calls)})`).join(" · ")}`,
      runLine,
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
