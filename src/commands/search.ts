// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "search",
    group: "memory",
    summary: "full-text search over past prompts, replies, commands, errors and edits",
    usage: ["search"],
    flags: {},
  },
  main: async () => {
    throw new Error("search: not implemented yet");
  },
};
