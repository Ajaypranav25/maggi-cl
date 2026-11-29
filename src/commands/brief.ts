// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "brief",
    group: "memory",
    summary: "show what happened in a project before: sessions, working commands, hot files, open threads",
    usage: ["brief"],
    flags: {},
  },
  main: async () => {
    throw new Error("brief: not implemented yet");
  },
};
