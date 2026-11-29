// LANE A owns this file: implement `main` (spec may gain flags, but keep these).
import type { CommandModule } from "../core/io";

export const command: CommandModule = {
  spec: {
    name: "run",
    group: "output",
    summary: "run a command; print a token-budgeted distillation; keep the full log",
    usage: ["run [flags] [--] <command...>", 'run "npm test && npm run lint"'],
    flags: {
      budget: { type: "number", alias: "b", default: 2000, describe: "token budget for the printed output" },
      full: { type: "boolean", describe: "print the whole normalized output instead of distilling (still logged)" },
      shell: { type: "string", default: "auto", describe: "auto|bash|sh|cmd|powershell|pwsh|none" },
      timeout: { type: "number", alias: "t", default: 0, describe: "kill the process tree after N seconds (0 = none)" },
      cwd: { type: "string", alias: "C", describe: "working directory (default: current)" },
    },
    stopAtFirstPositional: true,
  },
  main: async () => {
    throw new Error("run: not implemented yet");
  },
};
