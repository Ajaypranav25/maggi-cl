// LANE A owns this file: implement `main` (spec may gain flags, but keep these).
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "distill",
    group: "output",
    summary: "distill text from stdin or a file down to a token budget",
    usage: ["distill [file] [--budget N]", "<command> 2>&1 | engram distill"],
    flags: {
      budget: { type: "number", alias: "b", default: 2000, describe: "token budget" },
    },
  },
  main: async () => {
    throw new Error("distill: not implemented yet");
  },
};
