/**
 * CONTRACT — `maggi-cl run` and its log store (src/runner/). See
 * docs/ARCHITECTURE.md, "Runner" and "Log store".
 */

export type ShellName = "auto" | "bash" | "sh" | "cmd" | "powershell" | "pwsh" | "none";

export interface RunOptions {
  /** One element = a shell command string; several = argv to quote and join. */
  readonly command: readonly string[];
  readonly shell: ShellName;
  readonly cwd: string;
  readonly budgetTokens: number;
  /** Print the whole normalized output instead of distilling (still logged). */
  readonly full: boolean;
  /** Kill the process tree after this many seconds (0 = no limit). */
  readonly timeoutSec: number;
}

/** Metadata stored next to each log as <id>.json. */
export interface RunRecord {
  readonly id: number;
  readonly command: string;
  readonly cwd: string;
  readonly shell: string;
  readonly startedAt: string;
  readonly durationMs: number;
  /** Child exit code; 124 on timeout; 127 when the command could not be started. */
  readonly exitCode: number;
  readonly lines: number;
  /** Size of the full normalized output (what a plain run would have put in context). */
  readonly bytes: number;
  readonly timedOut: boolean;
  /** Size of what maggi-cl actually printed (header + digest); absent for runs logged before 0.3. */
  readonly shownBytes?: number;
}
