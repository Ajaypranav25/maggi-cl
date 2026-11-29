// LANE B. Pure mapping of tool calls/results to `calls` columns and FTS docs.
import { splitCdPrefix } from "../core/commands";
import { normPath, type ProjectResolver } from "../core/paths";
import { clip, headTail } from "../core/text";
import type { ResultStatus, ToolCallEvent } from "../transcripts/types";
import type { FtsKind } from "./schema";

export const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);
const PATH_TOOLS: ReadonlySet<string> = new Set(["Read", "Edit", "Write", "MultiEdit"]);
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const CALL_DOC_TOOLS: ReadonlySet<string> = new Set(["WebFetch", "WebSearch", "Agent", "Task", "Skill", "Workflow"]);

const INPUT_STRING_MAX = 1500;
const WRITE_CONTENT_MAX = 300;
const OTHER_TARGET_MAX = 300;
const EDIT_DOC_CHARS = 400;
const ERROR_RESULT_MAX = 4000;
const OK_HEAD = 400;
const OK_TAIL = 400;
const ERROR_DOC_CHARS = 2000;

type Input = Readonly<Record<string, unknown>>;

export interface FtsDoc {
  readonly kind: FtsKind;
  readonly text: string;
}

export interface CallFields {
  readonly target: string | null;
  /** Compact JSON with long strings clipped. */
  readonly input: string;
  readonly project: string | null;
  /** The call's own FTS doc (command / edit / call), if its tool gets one. */
  readonly doc: FtsDoc | null;
}

function s(input: Input, key: string): string | null {
  const v = input[key];
  return typeof v === "string" && v !== "" ? v : null;
}

function clipStrings(value: unknown, max: number): unknown {
  if (typeof value === "string") return clip(value, max);
  if (Array.isArray(value)) return value.map((v) => clipStrings(v, max));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clipStrings(v, max)]));
  }
  return value;
}

export function compactInput(tool: string, input: Input): string {
  const content = s(input, "content");
  const base = tool === "Write" && content !== null ? { ...input, content: clip(content, WRITE_CONTENT_MAX) } : input;
  try {
    return JSON.stringify(clipStrings(base, INPUT_STRING_MAX)) ?? "{}";
  } catch {
    return "{}";
  }
}

function normalizedPath(raw: string | null, cwd: string | null): string | null {
  if (raw === null) return null;
  const p = normPath(raw, { base: cwd ?? undefined });
  return p === "" ? null : p;
}

export function callTarget(tool: string, input: Input, cwd: string | null): string | null {
  if (SHELL_TOOLS.has(tool)) return s(input, "command");
  if (PATH_TOOLS.has(tool)) return normalizedPath(s(input, "file_path"), cwd);
  switch (tool) {
    case "NotebookEdit":
      return normalizedPath(s(input, "notebook_path"), cwd);
    case "Grep":
    case "Glob":
      return s(input, "pattern");
    case "WebFetch":
      return s(input, "url");
    case "WebSearch":
      return s(input, "query");
    case "Agent":
    case "Task":
      return s(input, "description");
    case "Skill":
      return s(input, "skill");
    case "Workflow":
      return s(input, "name") ?? s(input, "description");
    default:
      return clip(compactInput(tool, input), OTHER_TARGET_MAX);
  }
}

export function callProject(ev: ToolCallEvent, resolver: ProjectResolver): string | null {
  const { tool, input, cwd } = ev;
  if (SHELL_TOOLS.has(tool)) {
    const dir = splitCdPrefix(s(input, "command") ?? "").dir;
    return resolver.resolve(dir, cwd) ?? resolver.resolve(cwd);
  }
  if (PATH_TOOLS.has(tool)) return resolver.resolve(s(input, "file_path"), cwd);
  if (tool === "NotebookEdit") return resolver.resolve(s(input, "notebook_path"), cwd);
  if (tool === "Grep" || tool === "Glob") return resolver.resolve(s(input, "path"), cwd) ?? resolver.resolve(cwd);
  return resolver.resolve(cwd);
}

function editedText(tool: string, input: Input): string {
  if (tool === "Write") return s(input, "content") ?? "";
  if (tool === "NotebookEdit") return s(input, "new_source") ?? "";
  if (tool === "MultiEdit") {
    const edits = Array.isArray(input.edits) ? input.edits : [];
    return edits
      .map((e: unknown) => (typeof e === "object" && e !== null ? (e as Input).new_string : undefined))
      .filter((v): v is string => typeof v === "string")
      .join("\n");
  }
  return s(input, "new_string") ?? "";
}

function callDoc(tool: string, input: Input, target: string | null): FtsDoc | null {
  if (SHELL_TOOLS.has(tool)) return target === null ? null : { kind: "command", text: target };
  if (EDIT_TOOLS.has(tool)) {
    const body = editedText(tool, input).slice(0, EDIT_DOC_CHARS);
    return { kind: "edit", text: `${target ?? ""}\n${body}` };
  }
  if (CALL_DOC_TOOLS.has(tool)) return target === null ? null : { kind: "call", text: target };
  return null;
}

export function describeCall(ev: ToolCallEvent, resolver: ProjectResolver): CallFields {
  const target = callTarget(ev.tool, ev.input, ev.cwd);
  return {
    target,
    input: compactInput(ev.tool, ev.input),
    project: callProject(ev, resolver),
    doc: callDoc(ev.tool, ev.input, target),
  };
}

/** What the `result` column stores: errors keep their head, successes keep head + tail. */
export function storedResult(status: ResultStatus, text: string): string {
  return status === "ok" ? headTail(text, OK_HEAD, OK_TAIL) : text.slice(0, ERROR_RESULT_MAX);
}

/** Shell tools: the parsed exit code, 0 for a plain success. Other tools: null. */
export function storedExitCode(tool: string, status: ResultStatus, parsed: number | null): number | null {
  if (!SHELL_TOOLS.has(tool)) return null;
  return status === "ok" ? (parsed ?? 0) : parsed;
}

export function errorDoc(tool: string, target: string | null, text: string): FtsDoc {
  return { kind: "error", text: `${tool} ${target ?? ""}\n${text.slice(0, ERROR_DOC_CHARS)}` };
}
