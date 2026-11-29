/**
 * Shared CLI plumbing. Every command module exports `command: CommandModule`;
 * `src/cli.ts` dispatches to it. Commands never touch `process.*` directly so
 * they stay testable: all I/O goes through the injected `IO`.
 */

export type FlagType = "string" | "number" | "boolean";
export type FlagValue = string | number | boolean;
export type CommandGroup = "memory" | "output" | "admin";

export interface FlagSpec {
  readonly type: FlagType;
  readonly alias?: string;
  readonly default?: FlagValue;
  readonly describe: string;
}

export interface CommandSpec {
  readonly name: string;
  readonly group: CommandGroup;
  readonly summary: string;
  /** Usage lines without the leading "engram ". */
  readonly usage: readonly string[];
  readonly flags: Readonly<Record<string, FlagSpec>>;
  /** Stop flag parsing at the first positional; it and everything after land in `rest`. */
  readonly stopAtFirstPositional?: boolean;
  /** Extra help text (examples, notes) printed after the flag table. */
  readonly details?: string;
}

export interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, FlagValue | undefined>>;
  /** Tokens after a bare `--`, or from the first positional on when `stopAtFirstPositional`. */
  readonly rest: readonly string[];
}

export interface IO {
  /** Write text plus a trailing newline to stdout. */
  out(text: string): void;
  /** Write text plus a trailing newline to stderr. */
  err(text: string): void;
  readStdin(): Promise<string>;
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  now(): Date;
}

export interface CommandModule {
  readonly spec: CommandSpec;
  main(args: ParsedArgs, io: IO): Promise<number>;
}

/** Bad invocation: the CLI prints the message plus a help hint and exits 2. */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

export function processIO(): IO {
  return {
    out: (text) => {
      process.stdout.write(`${text}\n`);
    },
    err: (text) => {
      process.stderr.write(`${text}\n`);
    },
    readStdin: async () => (process.stdin.isTTY ? "" : await Bun.stdin.text()),
    stdinIsTTY: Boolean(process.stdin.isTTY),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    cwd: process.cwd(),
    env: process.env,
    now: () => new Date(),
  };
}
