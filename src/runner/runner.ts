/**
 * `maggi-cl run` orchestration: build the invocation, open a log, stream the
 * child's output into it, and return the finished record plus the lines.
 */
import { existsSync } from "node:fs";
import { buildInvocation, childEnv, type ShellHost } from "./shell";
import { execStreaming } from "./exec";
import { openLogStore } from "./logstore";
import type { RunOptions, RunRecord } from "./types";

type Env = Readonly<Record<string, string | undefined>>;

export interface RunDeps {
  readonly maggiClHome: string;
  readonly env: Env;
  now(): Date;
  /** Override shell discovery (tests). */
  readonly host?: ShellHost;
  /** Called once the run has a log id, before the command starts. */
  readonly onStart?: (id: number) => void;
}

export interface RunOutcome {
  readonly record: RunRecord;
  /** Normalized output lines, in arrival order. */
  readonly lines: readonly string[];
  readonly spawnError: string | null;
}

export function defaultHost(env: Env): ShellHost {
  return {
    env,
    windows: process.platform === "win32",
    which: (cmd) => Bun.which(cmd, { PATH: env.PATH ?? env.Path ?? "" }),
    exists: (p) => existsSync(p),
  };
}

/** Git Bash ships `ps.exe` beside `bash.exe`; it can see bash's children by MSYS pid. */
export function msysPsFor(program: string | undefined, shell: string, host: ShellHost): string | null {
  if (!host.windows || (shell !== "bash" && shell !== "sh") || program === undefined) return null;
  const candidate = program.replace(/(?:bash|sh)(?:\.exe)?$/i, "ps.exe");
  return candidate !== program && host.exists(candidate) ? candidate : null;
}

export async function executeRun(opts: RunOptions, deps: RunDeps): Promise<RunOutcome> {
  const host = deps.host ?? defaultHost(deps.env);
  const inv = buildInvocation(opts.command, opts.shell, host);
  const store = openLogStore(deps.maggiClHome);
  const handle = store.create({
    command: inv.display,
    cwd: opts.cwd,
    shell: inv.shell,
    startedAt: deps.now().toISOString(),
  });
  deps.onStart?.(handle.id);
  const lines: string[] = [];
  const started = performance.now();
  const result = await execStreaming({
    argv: inv.argv,
    cwd: opts.cwd,
    env: childEnv(deps.env),
    timeoutSec: opts.timeoutSec,
    verbatim: inv.verbatim,
    windows: host.windows,
    msysPs: msysPsFor(inv.argv[0], inv.shell, host),
    onLines: (chunk) => {
      for (const line of chunk) lines.push(line);
      handle.append(chunk);
    },
  });
  if (result.spawnError !== null) {
    const message = `maggi-cl: could not start ${inv.argv[0] ?? "command"}: ${result.spawnError}`;
    lines.push(message);
    handle.append([message]);
  }
  if (result.timedOut) {
    const message = `maggi-cl: killed after ${opts.timeoutSec}s timeout`;
    lines.push(message);
    handle.append([message]);
  }
  const record = store.finalize(handle, {
    durationMs: performance.now() - started,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
  });
  return { record, lines, spawnError: result.spawnError };
}
