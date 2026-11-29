// LANE A owns this file: implement `main` (spec may gain flags, but keep these).
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "log",
    group: "output",
    summary: "inspect saved run logs: grep, line ranges, error blocks, re-distill",
    usage: ["log [id|last] [flags]", "log --list"],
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
  },
  main: async () => {
    throw new Error("log: not implemented yet");
  },
};
