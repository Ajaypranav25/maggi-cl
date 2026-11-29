/** Formatting for recall output: compact, agent-readable, stable references. */
import { commandKey } from "../core/commands";
import { baseName, isUnder, normPath } from "../core/paths";
import { oneLine } from "../core/text";
import type { CallRow } from "../store/schema";
import { callInput, inputString, SHELL_TOOLS } from "./rows";

const DIFF_CONTEXT_BEFORE = 24;
const DIFF_CONTEXT_AFTER = 12;
const DIFF_PART = 48;

/** Short display name for a project root: its last path segment. */
export function projectName(project: string | null, home: string): string {
  if (project === null) return "(none)";
  if (normPath(project).toLowerCase() === normPath(home).toLowerCase()) return "~";
  return baseName(project) || project;
}

/** Path relative to the project when inside it; `~/…` when under home. */
export function relPath(path: string | null, project: string | null, home: string): string {
  if (path === null) return "?";
  const p = normPath(path);
  if (project !== null && isUnder(p, project) && normPath(project).toLowerCase() !== normPath(home).toLowerCase()) {
    const rel = p.slice(normPath(project).length).replace(/^\//, "");
    return rel === "" ? baseName(p) : rel;
  }
  if (isUnder(p, home)) return `~${p.slice(normPath(home).length)}`;
  return p;
}

/**
 * Smallest readable diff between two strings: shared prefix/suffix trimmed,
 * a little context kept, change shown as [old → new].
 */
export function compactDiff(before: string, after: string): string {
  const a = before.replace(/\s+/g, " ");
  const b = after.replace(/\s+/g, " ");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const oldMid = a.slice(p, a.length - s);
  const newMid = b.slice(p, b.length - s);
  const before_ = a.slice(Math.max(0, p - DIFF_CONTEXT_BEFORE), p);
  const after_ = a.slice(a.length - s, a.length - s + DIFF_CONTEXT_AFTER);
  const lead = p > DIFF_CONTEXT_BEFORE ? "…" : "";
  const tail = s > DIFF_CONTEXT_AFTER ? "…" : "";
  const change =
    oldMid === "" ? `[+${oneLine(newMid, DIFF_PART)}]` : newMid === "" ? `[-${oneLine(oldMid, DIFF_PART)}]` : `[${oneLine(oldMid, DIFF_PART)} → ${oneLine(newMid, DIFF_PART)}]`;
  return `${lead}${before_}${change}${after_}${tail}`.trim();
}

/** One-line description of a tool call, e.g. `$ npm test` or `Edit src/a.ts: …[node → bundler]…`. */
export function describeCall(call: CallRow, project: string | null, home: string, width: number = 110): string {
  const input = callInput(call);
  if (SHELL_TOOLS.has(call.tool)) return `$ ${oneLine(commandKey(call.target ?? ""), width)}`;
  const path = relPath(call.target, project, home);
  switch (call.tool) {
    case "Edit": {
      const oldS = inputString(input, "old_string");
      const newS = inputString(input, "new_string");
      return oldS !== null && newS !== null ? `Edit ${path}: ${oneLine(compactDiff(oldS, newS), width)}` : `Edit ${path}`;
    }
    case "MultiEdit": {
      const edits = input.edits;
      return `MultiEdit ${path} (${Array.isArray(edits) ? edits.length : "?"} edits)`;
    }
    case "Write":
    case "Read":
    case "NotebookEdit":
      return `${call.tool} ${path}`;
    default:
      return `${call.tool} ${oneLine(call.target ?? "", width)}`;
  }
}

const DELTA_SKIP = new Set(["file_path", "notebook_path", "old_string", "new_string", "content", "edits", "command", "description"]);
const DELTA_VALUE_CHARS = 32;

function showValue(v: unknown): string {
  return oneLine(typeof v === "string" ? v : JSON.stringify(v) ?? String(v), DELTA_VALUE_CHARS);
}

/**
 * When a retry of the same tool on the same target succeeded, the fix is often
 * a changed parameter: `(+offset 2971, +limit 400)` or `(limit 2000 → 400)`.
 */
export function inputDelta(failure: CallRow, later: CallRow): string {
  if (failure.tool !== later.tool || SHELL_TOOLS.has(later.tool)) return "";
  const before = callInput(failure);
  const after = callInput(later);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(after)) {
    if (DELTA_SKIP.has(k) || JSON.stringify(before[k]) === JSON.stringify(v)) continue;
    parts.push(before[k] === undefined ? `+${k} ${showValue(v)}` : `${k} ${showValue(before[k])} → ${showValue(v)}`);
  }
  for (const k of Object.keys(before)) if (!(k in after) && !DELTA_SKIP.has(k)) parts.push(`-${k}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

export function statusMark(status: string): string {
  return status === "ok" ? "✓" : status === "error" ? "✗" : status === "denied" ? "⊘" : "…";
}
