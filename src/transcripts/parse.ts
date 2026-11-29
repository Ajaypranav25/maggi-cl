// LANE B. Pure: one JSONL line → zero or more events. Never throws.
import { stripSystemReminders } from "../core/text";
import type {
  EventBase,
  LineContext,
  PromptEvent,
  ResultStatus,
  SummaryEvent,
  ToolResultEvent,
  TranscriptEvent,
} from "./types";

type Rec = Readonly<Record<string, unknown>>;

/** Characters of a line's start that `isNoisePrefix` needs to see. */
export const PREFIX_PROBE_CHARS = 320;

/** Record types that can yield events; every other `{"type":"…"` record is skipped unparsed. */
const RELEVANT_TYPES: ReadonlySet<string> = new Set([
  "user",
  "assistant",
  "system",
  "ai-title",
  "custom-title",
  "summary",
  "pr-link",
  "cost-state",
]);
const TYPE_FIRST = /^\s*\{"type":"([^"]*)"/;
// Attachment records lead with threading fields, then "attachment"; their top-level "type" comes later.
const ATTACHMENT_FIRST =
  /^\s*\{"parentUuid":(?:null|"[^"]*"),(?:"logicalParentUuid":(?:null|"[^"]*"),)?"isSidechain":(?:true|false),(?:"agentId":"[^"]*",)?"attachment":/;

const DROPPED_PROMPT_PREFIXES: readonly string[] = [
  "<task-notification>",
  "<local-command-caveat>",
  "<local-command-stdout>",
  "<local-command-stderr>",
  "<system-reminder>",
  "<artifact-content-authored-by-others",
  "[SYSTEM NOTIFICATION",
  "[Request interrupted",
  "Caveat:",
];
/** Harness notices open with a self-closing tag (`<some-notice/>`); people do not type those. */
const HARNESS_TAG_START = /^<[a-z][a-z0-9-]*\s*\/>/;
const DENIAL_PREFIXES: readonly string[] = [
  "Permission for this action was denied",
  "The user doesn't want to proceed",
  "The user doesn't want to take this action",
  "[Request interrupted",
];
const CONTINUATION_PREFIX = "This session is being continued from a previous conversation";
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const EXIT_CODE = /^Exit code (-?\d+)/;
const PERSISTED_PATH = /<persisted-output>[\s\S]*?Full output saved to:\s*(\S+)/;

/**
 * Cheap pre-JSON.parse filter: true when the line's start proves it is a record
 * type that never yields events (api-request blobs, attachments, latches, …).
 */
export function isNoisePrefix(prefix: string): boolean {
  const m = TYPE_FIRST.exec(prefix);
  if (m) return !RELEVANT_TYPES.has(m[1] ?? "");
  return ATTACHMENT_FIRST.test(prefix);
}

function asRecord(v: unknown): Rec | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function baseOf(rec: Rec, ctx: LineContext): EventBase | null {
  const sessionId = str(rec.sessionId) ?? ctx.sessionIdHint;
  if (sessionId === null) return null;
  return {
    sessionId,
    agentId: str(rec.agentId),
    uuid: str(rec.uuid),
    ts: str(rec.timestamp) ?? ctx.lastTs,
    cwd: str(rec.cwd),
    branch: str(rec.gitBranch),
    version: str(rec.version),
  };
}

/**
 * Classify human-typed text; null when it is harness chatter rather than a prompt.
 * The post-compaction continuation message is not a human ask but a valuable recap: a summary.
 */
function promptOf(raw: string, base: EventBase, sidechain: boolean): PromptEvent | SummaryEvent | null {
  const t = raw.trimStart();
  if (t === "" || DROPPED_PROMPT_PREFIXES.some((p) => t.startsWith(p)) || HARNESS_TAG_START.test(t)) return null;
  if (t.startsWith(CONTINUATION_PREFIX)) {
    const recap = stripSystemReminders(t);
    return recap === "" ? null : { ...base, kind: "summary", source: "compact", text: recap };
  }
  const name = t.startsWith("<command-") ? COMMAND_NAME.exec(t) : null;
  if (name) {
    const cmd = (name[1] ?? "").trim();
    const args = (COMMAND_ARGS.exec(t)?.[1] ?? "").trim();
    if (cmd === "") return null;
    const text = args === "" ? cmd : `${cmd} ${args}`;
    return { ...base, kind: "prompt", source: sidechain ? "task" : "slash", text };
  }
  const text = stripSystemReminders(t);
  if (text === "") return null;
  return { ...base, kind: "prompt", source: sidechain ? "task" : "human", text };
}

function resultText(content: unknown): string {
  if (typeof content === "string") return stripSystemReminders(content);
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const b = asRecord(block);
    if (b !== null && b.type === "text" && typeof b.text === "string") parts.push(b.text);
  }
  return stripSystemReminders(parts.join("\n"));
}

function resultOf(block: Rec, base: EventBase, trusted: Rec | null): ToolResultEvent | null {
  const callId = str(block.tool_use_id);
  if (callId === null) return null;
  const text = resultText(block.content);
  const head = text.trimStart();
  const isError = block.is_error === true;
  const status: ResultStatus = !isError ? "ok" : DENIAL_PREFIXES.some((p) => head.startsWith(p)) ? "denied" : "error";
  const exitMatch = EXIT_CODE.exec(head);
  const shellOk = status === "ok" && trusted !== null && typeof trusted.stdout === "string";
  return {
    ...base,
    kind: "result",
    callId,
    status,
    text,
    exitCode: exitMatch ? Number(exitMatch[1]) : shellOk ? 0 : null,
    interrupted: trusted?.interrupted === true,
    persistedPath: str(trusted?.persistedOutputPath) ?? PERSISTED_PATH.exec(text)?.[1] ?? null,
  };
}

function parseUser(rec: Rec, base: EventBase, ctx: LineContext): TranscriptEvent[] {
  const content = asRecord(rec.message)?.content;
  const isMeta = rec.isMeta === true;
  const sidechain = ctx.sidechainFile || base.agentId !== null;
  if (typeof content === "string") {
    const p = isMeta ? null : promptOf(content, base, sidechain);
    return p ? [p] : [];
  }
  if (!Array.isArray(content)) return [];
  const blocks = content.map(asRecord).filter((b): b is Rec => b !== null);
  const nResults = blocks.filter((b) => b.type === "tool_result").length;
  const trusted = nResults === 1 ? asRecord(rec.toolUseResult) : null;
  const out: TranscriptEvent[] = [];
  for (const b of blocks) {
    if (b.type === "tool_result") {
      const r = resultOf(b, base, trusted);
      if (r) out.push(r);
    } else if (b.type === "text" && !isMeta && typeof b.text === "string") {
      const p = promptOf(b.text, base, sidechain);
      if (p) out.push(p);
    }
  }
  return out;
}

function parseAssistant(rec: Rec, base: EventBase): TranscriptEvent[] {
  const content = asRecord(rec.message)?.content;
  if (typeof content === "string") return content.trim() === "" ? [] : [{ ...base, kind: "text", text: content.trim() }];
  if (!Array.isArray(content)) return [];
  const out: TranscriptEvent[] = [];
  for (const block of content) {
    const b = asRecord(block);
    if (b === null) continue;
    if (b.type === "text" && typeof b.text === "string" && b.text.trim() !== "") {
      out.push({ ...base, kind: "text", text: b.text.trim() });
    } else if (b.type === "tool_use") {
      const callId = str(b.id);
      const tool = str(b.name);
      if (callId !== null && tool !== null) out.push({ ...base, kind: "call", callId, tool, input: asRecord(b.input) ?? {} });
    }
  }
  return out;
}

function parseTitle(rec: Rec, base: EventBase): TranscriptEvent[] {
  const ai = rec.type === "ai-title";
  const title = str(ai ? rec.aiTitle : rec.customTitle)?.trim();
  return title ? [{ ...base, kind: "title", source: ai ? "ai" : "custom", title }] : [];
}

function parseRecord(rec: Rec, base: EventBase, ctx: LineContext): TranscriptEvent[] {
  switch (rec.type) {
    case "user":
      return parseUser(rec, base, ctx);
    case "assistant":
      return parseAssistant(rec, base);
    case "ai-title":
    case "custom-title":
      return parseTitle(rec, base);
    case "system": {
      const text = rec.subtype === "away_summary" ? str(rec.content)?.trim() : undefined;
      return text ? [{ ...base, kind: "summary", source: "away", text }] : [];
    }
    case "summary": {
      const text = str(rec.summary)?.trim();
      return text ? [{ ...base, uuid: base.uuid ?? str(rec.leafUuid), kind: "summary", source: "legacy", text }] : [];
    }
    case "pr-link": {
      const url = str(rec.prUrl);
      return url ? [{ ...base, kind: "pr", url, number: num(rec.prNumber), repo: str(rec.prRepository) }] : [];
    }
    case "cost-state":
      return [
        {
          ...base,
          kind: "cost",
          costUsd: num(rec.totalCostUSD) ?? 0,
          linesAdded: num(rec.totalLinesAdded) ?? 0,
          linesRemoved: num(rec.totalLinesRemoved) ?? 0,
          durationMs: num(rec.totalDuration) ?? 0,
        },
      ];
    default:
      return [];
  }
}

export function parseLine(line: string, ctx: LineContext): TranscriptEvent[] {
  if (isNoisePrefix(line.slice(0, PREFIX_PROBE_CHARS))) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return [];
  }
  const rec = asRecord(parsed);
  if (rec === null || typeof rec.type !== "string") return [];
  const base = baseOf(rec, ctx);
  return base === null ? [] : parseRecord(rec, base, ctx);
}
