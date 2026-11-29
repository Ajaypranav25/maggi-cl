// Main-loop owned (recall). Stub until implemented.
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "sessions",
    group: "memory",
    summary: "list past sessions, or replay one compactly",
    usage: ["sessions"],
    flags: {},
  },
  main: async () => {
    throw new Error("sessions: not implemented yet");
  },
};
