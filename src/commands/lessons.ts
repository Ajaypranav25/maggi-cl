// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "lessons",
    group: "memory",
    summary: "recurring failure patterns across sessions, with the usual recovery",
    usage: ["lessons"],
    flags: {},
  },
  main: async () => {
    throw new Error("lessons: not implemented yet");
  },
};
