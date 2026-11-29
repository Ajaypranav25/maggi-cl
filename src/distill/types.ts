/**
 * CONTRACT — the distillation engine (src/distill/). Turns long command output
 * into a token-budgeted view that keeps what an agent needs: errors with their
 * context, test/build summaries, the beginning and the end, and one-line
 * templates for repetitive noise. See docs/ARCHITECTURE.md, "Distill".
 */

export type Severity = "error" | "warning" | "summary" | "info" | "noise";

export interface DistillOptions {
  /** Target size of the rendered body in estimated tokens (core/text.estimateTokens). */
  readonly budgetTokens: number;
  /** Always keep the first N lines (command banner). */
  readonly headLines: number;
  /** Always keep the last N lines (usually the verdict). */
  readonly tailLines: number;
  /** Collapse a line template once it has at least this many members. */
  readonly minClusterSize: number;
  /** Cap per error block; longer blocks keep head + tail. */
  readonly maxBlockLines: number;
  /** Fold stack frames from node_modules, site-packages, runtime internals, etc. */
  readonly foldLibraryFrames: boolean;
}

export const DEFAULT_DISTILL_OPTIONS: DistillOptions = {
  budgetTokens: 2000,
  headLines: 5,
  tailLines: 12,
  minClusterSize: 3,
  maxBlockLines: 40,
  foldLibraryFrames: true,
};

export interface DistillStats {
  readonly totalLines: number;
  readonly shownLines: number;
  readonly elidedLines: number;
  readonly errorLines: number;
  readonly warningLines: number;
  /** Number of templates collapsed into one-line summaries. */
  readonly clusters: number;
  readonly estTokens: number;
  /** True when the input fit the budget and was returned (normalized) as-is. */
  readonly passthrough: boolean;
}

export interface DistillResult {
  /** Rendered body (no header; callers add their own). */
  readonly text: string;
  readonly stats: DistillStats;
}
