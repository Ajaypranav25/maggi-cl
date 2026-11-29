/**
 * Chooses the shell for `maggi-cl run` and builds the argv to spawn.
 * One command element = a shell string (operators allowed); several = argv
 * quoted for the chosen shell and joined. `none` spawns argv directly.
 */
import { tokenize } from "../core/commands";
import { UsageError } from "../core/io";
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
/** Characters cmd.exe treats specially outside quotes; each gets a caret (as in cross-spawn). */
const CMD_META = /([()\][%!^"`<>&|;, *?=])/g;
const PS_SAFE = /^[\w@%+=:,./\\-]+$/;
/** Batch files re-parse their arguments, so they need a second round of carets. */
const BATCH_FILE = /\.(?:cmd|bat)$/i;
/**
 * Appended to PowerShell scripts: exit 0 when the last statement succeeded,
 * else the last native exit code (instead of PowerShell's flat 1), else 1.
 */
const PS_EXIT_SUFFIX =
  "\n$__maggiClOk = $?; if ($__maggiClOk) { exit 0 }; if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; exit 1";

export function isShellName(name: string): name is ShellName {
  return (SHELL_NAMES as readonly string[]).includes(name);
}

/**
 * Quote one argument the way the MSVC runtime (CommandLineToArgvW) splits it:
 * backslashes before a quote or the end are doubled, quotes become \", and
 * the whole argument is wrapped in quotes.
 */
export function msvcrtQuote(arg: string): string {
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}

/** Caret-escape cmd.exe metacharacters, `rounds` times. */
function caretEscape(text: string, rounds: number): string {
  let out = text;
  for (let i = 0; i < rounds; i++) out = out.replace(CMD_META, "^$1");
  return out;
}

/**
 * cmd.exe argument: MSVCRT-quoted, then every metacharacter (quotes included)
 * caret-escaped, so cmd never sees an operator, a quote toggle, or a `%var%` /
 * `!var!` to expand (cross-spawn's approach). Batch-file targets re-parse
 * their arguments and get a second round of carets.
 */
export function quoteCmdArg(arg: string, batchTarget = false): string {
  return caretEscape(msvcrtQuote(arg), batchTarget ? 2 : 1);
}

/**
 * cmd.exe program name: plain double quotes when it has spaces or
 * metacharacters. (Carets alone would let cmd find the program, but the child
 * re-splits its own command line and would cut its argv[0] at the space.) A
 * Windows path cannot contain `"`; a `%` inside a quoted path is not escaped.
 */
export function quoteCmdProgram(program: string): string {
  return CMD_SPECIAL.test(program) ? `"${program.replace(/"/g, "")}"` : program;
}

/**
 * Windows PowerShell 5.1 passes native arguments without escaping embedded
 * quotes and drops empty strings. Pre-escape for the MSVCRT parser: quotes as
 * \" with the backslashes before them doubled, trailing backslashes doubled
 * when 5.1 will wrap the argument in quotes (it contains whitespace), and
 * `""` for an empty argument.
 */
export function ps51NativeArg(arg: string): string {
  if (arg === "") return '""';
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"');
  return /\s/.test(escaped) ? escaped.replace(/(\\+)$/, "$1$1") : escaped;
}

export function quoteArg(arg: string, shell: ConcreteShell): string {
  switch (shell) {
    case "bash":
    case "sh":
      return arg !== "" && POSIX_SAFE.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
    case "cmd":
      return arg !== "" && !CMD_SPECIAL.test(arg) ? arg : quoteCmdArg(arg);
    case "powershell":
    case "pwsh":
      return arg !== "" && PS_SAFE.test(arg) ? arg : `'${arg.replace(/'/g, "''")}'`;
    case "none":
      return arg;
  }
}

/** Human-readable quoting for logs and listings (not for execution). */
function displayArg(arg: string, shell: ConcreteShell): string {
  if (shell === "cmd") return arg !== "" && !CMD_SPECIAL.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
  return quoteArg(arg, shell);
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

/** argv → one cmd.exe command line: program caret-escaped, arguments quoted (twice-escaped for batch files). */
function cmdScript(command: readonly string[], host: ShellHost): string {
  const program = command[0] as string;
  const resolved = host.windows ? host.which(program) : null;
  const batch = BATCH_FILE.test(resolved ?? program);
  const args = command.slice(1).map((a) => (a !== "" && !CMD_SPECIAL.test(a) ? a : quoteCmdArg(a, batch)));
  return [quoteCmdProgram(program), ...args].join(" ");
}

/**
 * argv → one PowerShell script. A quoted program needs the call operator
 * (`& 'C:\Program Files\x.exe' ...`); Windows PowerShell 5.1 needs native
 * arguments pre-escaped (see ps51NativeArg).
 */
function powershellScript(command: readonly string[], windowsPowerShell: boolean): string {
  const program = command[0] as string;
  const args = command.slice(1).map((a) => quoteArg(windowsPowerShell ? ps51NativeArg(a) : a, "powershell"));
  const head = quoteArg(program, "powershell");
  return [head === program ? head : `& ${head}`, ...args].join(" ");
}

export function buildInvocation(command: readonly string[], requested: ShellName, host: ShellHost): Invocation {
  const shell: ConcreteShell = requested === "auto" ? resolveAuto(host) : requested;
  const single = command.length === 1;
  if (shell === "none") {
    const argv = single ? tokenize(command[0] as string) : [...command];
    return { argv, shell, display: single ? (command[0] as string) : command.map((a) => quoteArg(a, "bash")).join(" "), verbatim: false };
  }
  const display = single ? (command[0] as string) : command.map((a) => displayArg(a, shell)).join(" ");
  const program = programFor(shell, host);
  switch (shell) {
    case "cmd": {
      if (command.some((a) => /[\r\n]/.test(a))) {
        throw new UsageError("--shell cmd cannot pass a line break inside the command (cmd.exe cuts the command there); use --shell bash, powershell or none");
      }
      const script = single ? (command[0] as string) : cmdScript(command, host);
      return { argv: [program, "/d", "/s", "/c", `"${script}"`], shell, display, verbatim: host.windows };
    }
    case "powershell":
    case "pwsh": {
      const script = single ? (command[0] as string) : powershellScript(command, shell === "powershell" && host.windows);
      return { argv: [program, "-NoProfile", "-NonInteractive", "-Command", script + PS_EXIT_SUFFIX], shell, display, verbatim: false };
    }
    default: {
      const script = single ? (command[0] as string) : command.map((a) => quoteArg(a, shell)).join(" ");
      return { argv: [program, "-c", script], shell, display: script, verbatim: false };
    }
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
