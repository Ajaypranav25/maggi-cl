// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "stats",
    group: "memory",
    summary: "usage overview across all sessions",
    usage: ["stats"],
    flags: {},
  },
  main: async () => {
    throw new Error("stats: not implemented yet");
  },
};
