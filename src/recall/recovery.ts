/**
 * Failure → recovery linking. Given a failed tool call, look at what the agent
 * did next in the same transcript stream: the first later success of the
 * "same" action, and the changes made in between (the likely fix).
 */
import { commandFamily, commandKey, isReadOnlyCommand, programName, splitTopLevel, tokenize } from "../core/commands";
import { pathKey } from "../core/paths";
import type { Database } from "../store/db";
import type { CallRow } from "../store/schema";
import { callsAfter, EDIT_TOOLS, FILE_TOOLS, SHELL_TOOLS } from "./rows";

export type Outcome = "resolved" | "worked-around" | "unresolved";

export interface Recovery {
  readonly outcome: Outcome;
  /** The later successful equivalent call (strong match → resolved, weak → worked-around). */
  readonly resolvedBy: CallRow | null;
  /** Changes between failure and resolution: edits, mutating commands, Reads of the failed file. */
  readonly actions: readonly CallRow[];
  /** Failed retries of the same action in between. */
  readonly retries: number;
  /** Tool calls between the failure and the resolution. */
  readonly gap: number;
}

export const DEFAULT_WINDOW = 40;
const UNRESOLVED_ACTIONS = 4;
/** Inline scripts sharing a first line are "the same action" only when their bodies overlap this much. */
const SCRIPT_SIMILARITY = 0.4;
/** Families too generic to imply "the same action" (file plumbing, control flow). */
const GENERIC_PROGRAMS = new Set([
  "cat", "echo", "printf", "mkdir", "cp", "mv", "rm", "sed", "tee", "touch", "cd", "ls", "head", "tail", "grep",
  "find", "chmod", "for", "while", "if", "set", "export", "test", "sleep", "until",
]);
const INLINE_SCRIPT_FLAGS = new Set(["-c", "-e", "-", "-p", "--eval", "-command"]);
const INLINE_SCRIPT = /<<|\s-(?:c|e|p|-eval|Command)\s/;
const HELP_INVOCATION = /(?:^|\s)(?:--help|-h|help|--version|-V)(?:\s|$)/;
const SCRIPT_FILE = /\.(?:py|[cm]?[jt]s|sh|ps1|rb|pl|php|lua)$/i;
const HEREDOC_TARGET = /(?:^|[;&|]\s*)(?:cat\s*>{1,2}|tee(?:\s+-a)?)\s*("[^"]+"|'[^']+'|[^\s<>|;&]+)\s*<</;
/** Runs that check the work rather than change it (matched on the command family, i.e. the program position). */
const CHECK_FAMILY =
  /^(?:(?:npx|bunx|pnpx|uvx|pnpm dlx|yarn dlx) )?(?:vitest|jest|pytest|mocha|playwright test|tsc|eslint|ruff|mypy|flake8|pylint)\b|^(?:bun|npm|pnpm|yarn) (?:run )?(?:test|lint|typecheck|check)\b|^cargo (?:test|check|clippy)\b|^go (?:test|vet)\b|^python3? -m (?:pytest|mypy|unittest)\b/;

type Strength = "strong" | "weak" | "none";

function samePath(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && pathKey(a) === pathKey(b);
}

/** True when `abs` is `rel` or ends with `/rel` (a relative path recorded in a command). */
function pathEndsWith(abs: string | null, rel: string): boolean {
  if (abs === null) return false;
  const a = pathKey(abs);
  const r = pathKey(rel.replace(/^["']|["']$/g, "")).replace(/^\.\//, "");
  return r !== "" && r !== "." && (a === r || a.endsWith(`/${r}`));
}

/** A probe only looks (read-only, --help, --version): it cannot be the thing that fixed a failure. */
export function isProbeCommand(command: string): boolean {
  return isReadOnlyCommand(command) || HELP_INVOCATION.test(commandKey(command));
}

export function isCheckCommand(command: string): boolean {
  const family = commandFamily(command);
  if (CHECK_FAMILY.test(family)) return true;
  return /^(?:(?:npx|bunx) )?prettier\b/.test(family) && /\s--check\b/.test(commandKey(command));
}

/** `python tools/info.py` and `python -E -P tools/info.py` run the same script. */
function scriptIdentity(command: string): string | null {
  const tokens = tokenize(splitTopLevel(commandKey(command))[0]?.text ?? "");
  const prog = tokens[0] !== undefined ? programName(tokens[0]) : "";
  const script = tokens.slice(1).find((t) => SCRIPT_FILE.test(t));
  return prog === "" || script === undefined ? null : `${prog} ${pathKey(script).replace(/^\.\//, "")}`;
}

function heredocTarget(command: string): string | null {
  return HEREDOC_TARGET.exec(command)?.[1] ?? null;
}

/** Jaccard similarity of word sets: a cheap "is this the same script, edited?" test. */
export function textSimilarity(a: string, b: string): number {
  const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[a-z0-9_]{2,}/g) ?? []);
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

function meaningfulFamily(family: string): boolean {
  const [prog, flag] = family.split(" ");
  if (prog === undefined || prog === "" || GENERIC_PROGRAMS.has(prog)) return false;
  return flag === undefined || !INLINE_SCRIPT_FLAGS.has(flag.toLowerCase());
}

function shellEquivalence(fTarget: string, lTarget: string): Strength {
  if (commandKey(fTarget) === commandKey(lTarget)) {
    if (!INLINE_SCRIPT.test(fTarget)) return "strong";
    return textSimilarity(fTarget, lTarget) >= SCRIPT_SIMILARITY ? "strong" : "none";
  }
  const script = scriptIdentity(fTarget);
  if (script !== null && script === scriptIdentity(lTarget)) return "strong";
  // In a chain (a && b && c) we cannot know which link failed, so a sibling command proves nothing.
  if (splitTopLevel(commandKey(fTarget)).length > 1) return "none";
  const family = commandFamily(fTarget);
  return meaningfulFamily(family) && family === commandFamily(lTarget) ? "weak" : "none";
}

function equivalence(failure: CallRow, later: CallRow): Strength {
  const fTarget = failure.target ?? "";
  const lTarget = later.target ?? "";
  if (SHELL_TOOLS.has(failure.tool)) {
    if (EDIT_TOOLS.has(later.tool)) {
      const target = heredocTarget(fTarget);
      return target !== null && pathEndsWith(later.target, target) ? "strong" : "none";
    }
    if (!SHELL_TOOLS.has(later.tool)) return "none";
    if (isProbeCommand(lTarget) && !isProbeCommand(fTarget)) return "none";
    return shellEquivalence(fTarget, lTarget);
  }
  if (EDIT_TOOLS.has(failure.tool)) {
    if (!EDIT_TOOLS.has(later.tool)) return "none";
    return samePath(failure.target, later.target) ? "strong" : "none";
  }
  if (later.tool !== failure.tool) return "none";
  return fTarget === lTarget ? "strong" : "weak";
}

function isAction(failure: CallRow, call: CallRow): boolean {
  if (call.status !== "ok") return false;
  if (EDIT_TOOLS.has(call.tool)) return true;
  if (SHELL_TOOLS.has(call.tool)) return !isProbeCommand(call.target ?? "") && !isCheckCommand(call.target ?? "");
  return call.tool === "Read" && FILE_TOOLS.has(failure.tool) && samePath(call.target, failure.target);
}

/** Pure core: decide the recovery from the calls that followed the failure. */
export function recoverFrom(failure: CallRow, following: readonly CallRow[]): Recovery {
  let weakHit: { index: number; call: CallRow } | null = null;
  let retries = 0;
  for (let i = 0; i < following.length; i++) {
    const call = following[i] as CallRow;
    const strength = equivalence(failure, call);
    if (strength === "none") continue;
    if (call.status !== "ok") {
      if (strength === "strong") retries++;
      continue;
    }
    if (strength === "strong") {
      return build("resolved", call, following.slice(0, i), failure, retries);
    }
    weakHit ??= { index: i, call };
  }
  if (weakHit !== null) return build("worked-around", weakHit.call, following.slice(0, weakHit.index), failure, retries);
  const actions = following.filter((c) => isAction(failure, c)).slice(0, UNRESOLVED_ACTIONS);
  return { outcome: "unresolved", resolvedBy: null, actions, retries, gap: following.length };
}

function build(outcome: Outcome, by: CallRow, between: readonly CallRow[], failure: CallRow, retries: number): Recovery {
  return { outcome, resolvedBy: by, actions: between.filter((c) => isAction(failure, c)), retries, gap: between.length };
}

export function findRecovery(db: Database, failure: CallRow, window: number = DEFAULT_WINDOW): Recovery {
  return recoverFrom(failure, callsAfter(db, failure, window));
}

/**
 * Short pattern label for clustering recoveries, e.g. "Read same file → retry".
 * The most explanatory action wins, not merely the first: a Read of the failed
 * file for file-tool failures, else the first edit, else the first command.
 */
export function recoveryPattern(failure: CallRow, recovery: Recovery): string {
  if (recovery.outcome === "unresolved") return "no recovery in view";
  const tail = recovery.outcome === "resolved" ? "retry" : "different approach";
  const acts = recovery.actions;
  if (acts.length === 0) return recovery.retries > 0 ? `retried ×${recovery.retries + 1}` : `immediate ${tail}`;
  if (acts.some((a) => a.tool === "Read" && samePath(a.target, failure.target))) return `Read same file → ${tail}`;
  const edit = acts.find((a) => EDIT_TOOLS.has(a.tool));
  if (edit !== undefined) return samePath(edit.target, failure.target) ? `edit same file → ${tail}` : `edit other file → ${tail}`;
  const first = acts[0] as CallRow;
  if (SHELL_TOOLS.has(first.tool)) return `$ ${commandFamily(first.target ?? "") || "command"} → ${tail}`;
  return `${first.tool} → ${tail}`;
}
