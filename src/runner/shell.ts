/**
 * Chooses the shell for `engram run` and builds the argv to spawn.
 * One command element = a shell string (operators allowed); several = argv
 * quoted for the chosen shell and joined. `none` spawns argv directly.
 */
import { tokenize } from "../core/commands";
import type { ShellName } from "./types";

type Env = Readonly<Record<string, string | undefined>>;
export type ConcreteShell = Exclude<ShellName, "auto">;

export const SHELL_NAMES: readonly ShellName[] = ["auto", "bash", "sh", "cmd", "powershell", "pwsh", "none"];

export interface ShellHost {
  readonly env: Env;
  readonly windows: boolean;
  /** Locate an executable on PATH (Bun.which). */
  which(cmd: string): string | null;
  exists(path: string): boolean;
}

export interface Invocation {
  readonly argv: readonly string[];
  /** Concrete shell used ("bash", "cmd", "none", ...). */
  readonly shell: ConcreteShell;
  /** The command as the user meant it (for logs and listings). */
  readonly display: string;
  /** Pass argv to Windows verbatim (cmd.exe does its own parsing). */
  readonly verbatim: boolean;
}

/** WSL's bash lives here; it would run the command inside Linux, not Git Bash. */
const BAD_BASH = /[\\/](?:system32|windowsapps)[\\/]/i;
const BASH_FALLBACKS = ["C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"];
const POSIX_SAFE = /^[\w@%+=:,./-]+$/;
const CMD_SPECIAL = /[\s"&|<>^()%!,;=]/;
const PS_SAFE = /^[\w@%+=:,./\\-]+$/;

export function isShellName(name: string): name is ShellName {
  return (SHELL_NAMES as readonly string[]).includes(name);
}

export function quoteArg(arg: string, shell: ConcreteShell): string {
  switch (shell) {
    case "bash":
    case "sh":
      return arg !== "" && POSIX_SAFE.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
    case "cmd":
      return arg !== "" && !CMD_SPECIAL.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
    case "powershell":
    case "pwsh":
      return arg !== "" && PS_SAFE.test(arg) ? arg : `'${arg.replace(/'/g, "''")}'`;
    case "none":
      return arg;
  }
}

/** Find a usable bash: PATH first, skipping WSL launchers, then Git's default install. */
export function findBash(host: ShellHost): string | null {
  const hit = host.which("bash");
  if (hit !== null && !(host.windows && BAD_BASH.test(hit))) return hit;
  if (!host.windows) return hit;
  const pathVar = host.env.PATH ?? host.env.Path ?? "";
  for (const dir of pathVar.split(";")) {
    if (dir.trim() === "") continue;
    const candidate = `${dir.replace(/[\\/]+$/, "")}\\bash.exe`;
    if (!BAD_BASH.test(candidate) && host.exists(candidate)) return candidate;
  }
  return BASH_FALLBACKS.find((p) => host.exists(p)) ?? null;
}

function resolveAuto(host: ShellHost): ConcreteShell {
  if (!host.windows) return "sh";
  const msys = host.env.MSYSTEM;
  if (msys !== undefined && msys !== "" && findBash(host) !== null) return "bash";
  return "cmd";
}

function programFor(shell: ConcreteShell, host: ShellHost): string {
  switch (shell) {
    case "bash":
      return findBash(host) ?? "bash";
    case "sh":
      return host.windows ? (findBash(host) ?? "sh") : "/bin/sh";
    case "cmd":
      return host.env.ComSpec ?? host.env.COMSPEC ?? "cmd.exe";
    case "powershell":
      return host.windows ? "powershell.exe" : "pwsh";
    case "pwsh":
      return "pwsh";
    case "none":
      return "";
  }
}

export function buildInvocation(command: readonly string[], requested: ShellName, host: ShellHost): Invocation {
  const shell: ConcreteShell = requested === "auto" ? resolveAuto(host) : requested;
  const single = command.length === 1;
  if (shell === "none") {
    const argv = single ? tokenize(command[0] as string) : [...command];
    return { argv, shell, display: single ? (command[0] as string) : command.map((a) => quoteArg(a, "bash")).join(" "), verbatim: false };
  }
  const script = single ? (command[0] as string) : command.map((a) => quoteArg(a, shell)).join(" ");
  const program = programFor(shell, host);
  switch (shell) {
    case "cmd":
      return { argv: [program, "/d", "/s", "/c", `"${script}"`], shell, display: script, verbatim: host.windows };
    case "powershell":
    case "pwsh":
      return { argv: [program, "-NoProfile", "-NonInteractive", "-Command", script], shell, display: script, verbatim: false };
    default:
      return { argv: [program, "-c", script], shell, display: script, verbatim: false };
  }
}

/** Child environment: inherit, plus color/encoding defaults when unset. */
export function childEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  const defaults: Readonly<Record<string, string>> = {
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
  };
  for (const [k, v] of Object.entries(defaults)) if (out[k] === undefined) out[k] = v;
  return out;
}
