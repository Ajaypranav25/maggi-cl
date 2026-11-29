import { statSync } from "node:fs";
import { flagBool, flagNumber, flagString } from "../core/args";
import { UsageError, type CommandModule, type IO } from "../core/io";
import { maggiClHome, normPath, ProjectResolver, userHome } from "../core/paths";
import { distillLines } from "../distill/index";
import { dejaVuLine, errorTextFromLines } from "../recall/deja";
import { SPAWN_FAILED_EXIT } from "../runner/exec";
import { runHeader } from "../runner/format";
import { openLogStore } from "../runner/logstore";
import { executeRun, type RunDeps } from "../runner/runner";
import { isShellName } from "../runner/shell";
import type { RunOptions, RunRecord } from "../runner/types";

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const STILL_RUNNING_MS = 15_000;

/** When the "still running" line appears (MAGGI_CL_STILL_RUNNING_MS overrides, mainly for tests). */
function stillRunningMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = Number(env.MAGGI_CL_STILL_RUNNING_MS);
  return env.MAGGI_CL_STILL_RUNNING_MS !== undefined && Number.isFinite(raw) && raw >= 0 ? raw : STILL_RUNNING_MS;
}

/** After a real failure (not a timeout or a spawn error), point at a past fix if one is known. */
function failureDejaVu(io: IO, cwd: string, record: RunRecord, lines: readonly string[]): string | null {
  if (record.exitCode === 0 || record.timedOut || record.exitCode === SPAWN_FAILED_EXIT) return null;
  const project = new ProjectResolver(userHome(io.env)).resolve(cwd);
  return dejaVuLine(io, errorTextFromLines(lines), project, `maggi-cl fix --log ${record.id}`);
}

/** setTimeout takes a signed 32-bit millisecond count; anything larger fires at once. */
export const MAX_TIMEOUT_SEC = 2_147_483;

export function checkedTimeout(value: number | undefined): number {
  const sec = checkedNumber(value, "timeout", 0, true);
  if (sec > MAX_TIMEOUT_SEC) throw new UsageError(`--timeout must be at most ${MAX_TIMEOUT_SEC} seconds`);
  return sec;
}

export function checkedNumber(value: number | undefined, flag: string, fallback: number, allowZero: boolean): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new UsageError(`--${flag} must be ${allowZero ? "zero or more" : "greater than zero"}`);
  }
  return value;
}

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
    details: [
      "One argument runs as a shell string; several are quoted for the shell and joined.",
      "Exits with the command's exit code (124 on timeout, 127 if it could not start).",
      "Git Bash (MSYS) halves a trailing backslash pair in arguments to native programs; use --shell cmd or none for those.",
      "On Windows, exit codes of 256 and above arrive modulo 256 (a Bun limitation).",
      "Follow up with: maggi-cl log last --grep PAT | --lines A:B | --errors",
    ].join("\n"),
  },
  main: async (args, io) => {
    const raw = args.rest.length > 0 ? args.rest : args.positionals;
    const cmd = raw.length === 1 && (raw[0] as string).trim() === "" ? [] : raw;
    if (cmd.length === 0) throw new UsageError("missing command (maggi-cl run -- <command...>)");
    const shell = flagString(args, "shell") ?? "auto";
    if (!isShellName(shell)) throw new UsageError(`--shell must be one of auto|bash|sh|cmd|powershell|pwsh|none, got "${shell}"`);
    const cwdFlag = flagString(args, "cwd");
    const cwd = normPath(cwdFlag ?? io.cwd, { base: io.cwd });
    if (!isDirectory(cwd)) throw new UsageError(`--cwd: no such directory: ${cwd}`);
    const opts: RunOptions = {
      command: cmd,
      shell,
      cwd,
      budgetTokens: checkedNumber(flagNumber(args, "budget"), "budget", 2000, false),
      full: flagBool(args, "full"),
      timeoutSec: checkedTimeout(flagNumber(args, "timeout")),
    };
    const notice = { timer: null as ReturnType<typeof setTimeout> | null };
    const deps: RunDeps = {
      maggiClHome: maggiClHome(io.env),
      env: io.env,
      now: () => io.now(),
      onStart: (id) => {
        // Only long runs say anything early: if the caller's own timeout kills us, the log id is already out.
        const after = stillRunningMs(io.env);
        notice.timer = setTimeout(() => {
          io.out(`[maggi-cl #${id}] still running after ${Math.round(after / 1000)}s; if this call times out, all output so far is in: maggi-cl log ${id}`);
        }, after);
      },
    };
    let outcome: Awaited<ReturnType<typeof executeRun>>;
    try {
      outcome = await executeRun(opts, deps);
    } finally {
      if (notice.timer !== null) clearTimeout(notice.timer);
    }
    if (outcome.spawnError !== null) io.err(`maggi-cl run: could not start the command: ${outcome.spawnError}`);
    const printed: string[] = [];
    if (opts.full) {
      printed.push(runHeader(outcome.record, null));
      if (outcome.lines.length > 0) printed.push(outcome.lines.join("\n"));
    } else {
      const result = distillLines(outcome.lines, { budgetTokens: opts.budgetTokens });
      printed.push(runHeader(outcome.record, result.stats.passthrough ? null : result.stats.shownLines, result.text.length));
      if (result.text !== "") printed.push(result.text);
    }
    const deja = failureDejaVu(io, cwd, outcome.record, outcome.lines);
    if (deja !== null) printed.push(deja);
    for (const part of printed) io.out(part);
    openLogStore(deps.maggiClHome).annotate(outcome.record.id, { shownBytes: Buffer.byteLength(printed.join("\n")) });
    return outcome.record.exitCode;
  },
};
