// LANE A owns this file.
import { readFileSync } from "node:fs";
import { flagNumber } from "../core/args";
import { UsageError, type CommandModule } from "../core/io";
import { normPath } from "../core/paths";
import { fmtCount, plural } from "../core/text";
import { distill } from "../distill/index";
import { checkedNumber } from "./run";

export const command: CommandModule = {
  spec: {
    name: "distill",
    group: "output",
    summary: "distill text from stdin or a file down to a token budget",
    usage: ["distill [file] [--budget N]", "<command> 2>&1 | maggi-cl distill"],
    flags: {
      budget: { type: "number", alias: "b", default: 2000, describe: "token budget" },
    },
  },
  main: async (args, io) => {
    if (args.positionals.length > 1) throw new UsageError("expected at most one file");
    const budget = checkedNumber(flagNumber(args, "budget"), "budget", 2000, false);
    const file = args.positionals[0];
    let raw: string;
    if (file !== undefined && file !== "-") {
      const path = normPath(file, { base: io.cwd });
      try {
        raw = readFileSync(path, "utf8");
      } catch (error: unknown) {
        io.err(`maggi-cl distill: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
        return 1;
      }
    } else {
      if (io.stdinIsTTY) throw new UsageError("no input: pass a file or pipe text into maggi-cl distill");
      raw = await io.readStdin();
    }
    const result = distill(raw, { budgetTokens: budget });
    const s = result.stats;
    if (!s.passthrough) {
      io.out(`[distill] ${plural(s.totalLines, "line")} → ${fmtCount(s.shownLines)} shown · ~${fmtCount(s.estTokens)} tokens`);
    }
    if (result.text !== "") io.out(result.text);
    return 0;
  },
};
