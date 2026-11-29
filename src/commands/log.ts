// LANE A owns this file.
import { flagBool, flagNumber, flagString } from "../core/args";
import { UsageError, type CommandModule } from "../core/io";
import { maggiClHome } from "../core/paths";
import { distillLines } from "../distill/index";
import { listRow, logHeader } from "../runner/format";
import { openLogStore } from "../runner/logstore";
import { parseLineRange, renderErrorBlocks, renderGrep, renderRange, type Range } from "../runner/logview";
import { checkedNumber } from "./run";

function selectRange(head: number | undefined, tail: number | undefined, lines: string | undefined, total: number): Range | null {
  if (lines !== undefined) return parseLineRange(lines, total);
  if (head !== undefined) return { start: 0, end: Math.min(total, Math.floor(checkedNumber(head, "head", 0, true))) - 1 };
  if (tail !== undefined) return { start: Math.max(0, total - Math.floor(checkedNumber(tail, "tail", 0, true))), end: total - 1 };
  return null;
}

export const command: CommandModule = {
  spec: {
    name: "log",
    group: "output",
    summary: "inspect saved run logs: grep, line ranges, error blocks, re-distill",
    usage: ["log [id|last] [flags]", "log --list", "log last --grep 'TypeError'", "log 12 --lines 400:460"],
    flags: {
      list: { type: "boolean", alias: "l", describe: "list recent runs" },
      grep: { type: "string", alias: "g", describe: "print matching lines (regex, case-insensitive) with line numbers" },
      lines: { type: "string", alias: "n", describe: "print a 1-based inclusive line range A:B" },
      head: { type: "number", describe: "print the first N lines" },
      tail: { type: "number", describe: "print the last N lines" },
      errors: { type: "boolean", alias: "e", describe: "print only error and warning blocks" },
      budget: { type: "number", alias: "b", default: 4000, describe: "token budget when re-distilling" },
      limit: { type: "number", default: 20, describe: "rows for --list" },
    },
    details: "--grep combines with --lines/--head/--tail to search inside that range.",
  },
  main: async (args, io) => {
    const store = openLogStore(maggiClHome(io.env));
    if (flagBool(args, "list")) {
      const runs = store.list(Math.floor(checkedNumber(flagNumber(args, "limit"), "limit", 20, false)));
      if (runs.length === 0) {
        io.out("(no runs logged yet — try: maggi-cl run -- <command>)");
        return 0;
      }
      const idWidth = String(runs[0]?.id ?? 0).length;
      io.out(runs.map((r) => listRow(r, idWidth)).join("\n"));
      return 0;
    }
    if (args.positionals.length > 1) throw new UsageError(`expected one run id, got ${args.positionals.join(" ")}`);
    const key = args.positionals[0] ?? "last";
    const run = store.get(key);
    if (run === null) {
      io.err(key === "last" ? "maggi-cl log: no runs logged yet" : `maggi-cl log: no run #${key.replace(/^#/, "")} (see: maggi-cl log --list)`);
      return 1;
    }
    const lines = store.readLines(run.id);
    const budget = checkedNumber(flagNumber(args, "budget"), "budget", 4000, false);
    io.out(logHeader(run));
    if (flagBool(args, "errors")) {
      io.out(renderErrorBlocks(lines, budget).join("\n"));
      return 0;
    }
    const range = selectRange(flagNumber(args, "head"), flagNumber(args, "tail"), flagString(args, "lines"), lines.length);
    const grep = flagString(args, "grep");
    const full: Range = { start: 0, end: lines.length - 1 };
    if (grep !== undefined) {
      io.out(renderGrep(lines, grep, range ?? full).join("\n"));
      return 0;
    }
    if (range !== null) {
      const rendered = renderRange(lines, range);
      io.out(rendered.length > 0 ? rendered.join("\n") : `(range is past the end: the log has ${lines.length} lines)`);
      return 0;
    }
    const result = distillLines(lines, { budgetTokens: budget });
    if (result.text !== "") io.out(result.text);
    return 0;
  },
};
