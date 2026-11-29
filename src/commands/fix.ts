// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "fix",
    group: "memory",
    summary: "find past occurrences of an error and what fixed them",
    usage: ["fix"],
    flags: {},
  },
  main: async () => {
    throw new Error("fix: not implemented yet");
  },
};
