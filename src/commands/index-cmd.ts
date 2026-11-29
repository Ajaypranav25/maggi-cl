// LANE B owns this file: implement `main` (spec may gain flags, but keep these).
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "index",
    group: "admin",
    summary: "update the transcript index (memory commands do this automatically)",
    usage: ["index [--rebuild] [--quiet]"],
    flags: {
      rebuild: { type: "boolean", describe: "drop and rebuild the index from scratch" },
      quiet: { type: "boolean", alias: "q", describe: "print nothing on success" },
    },
  },
  main: async () => {
    throw new Error("index: not implemented yet");
  },
};
