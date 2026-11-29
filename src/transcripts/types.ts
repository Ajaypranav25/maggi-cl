/**
 * CONTRACT — normalized events parsed from Claude Code transcript JSONL lines.
 *
 * `parseLine` (src/transcripts/parse.ts) turns one raw JSONL line into zero or
 * more of these events. It is pure and never throws; unknown or malformed
 * records yield []. The indexer (src/store/indexer.ts) maps events to rows
 * (see docs/ARCHITECTURE.md, "Event → storage mapping").
 */

export interface EventBase {
  /** Session the record belongs to (subagent transcripts carry their parent's sessionId). */
  readonly sessionId: string;
  /** Non-null for subagent / workflow-agent transcripts (record.agentId). */
  readonly agentId: string | null;
  /** record.uuid when present. */
  readonly uuid: string | null;
  /** ISO timestamp; falls back to LineContext.lastTs for records without one; null if neither. */
  readonly ts: string | null;
  /** record.cwd: the shell's working directory at that moment (raw, unnormalized). */
  readonly cwd: string | null;
  readonly branch: string | null;
  readonly version: string | null;
}

/** A human turn. `slash` = `/command args`; `task` = a prompt inside a subagent transcript. */
export interface PromptEvent extends EventBase {
  readonly kind: "prompt";
  readonly source: "human" | "slash" | "task";
  readonly text: string;
}

/** Visible assistant prose (thinking blocks are never emitted). */
export interface AssistantTextEvent extends EventBase {
  readonly kind: "text";
  readonly text: string;
}

export interface ToolCallEvent extends EventBase {
  readonly kind: "call";
  /** tool_use id (e.g. "toolu_01..."); joins with ToolResultEvent.callId. */
  readonly callId: string;
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export type ResultStatus = "ok" | "error" | "denied";

export interface ToolResultEvent extends EventBase {
  readonly kind: "result";
  readonly callId: string;
  /** `denied` = the user/permission system refused; not the agent's mistake. */
  readonly status: ResultStatus;
  /** Result text with <system-reminder> blocks removed; text blocks joined by "\n". */
  readonly text: string;
  /** Shell tools: parsed from a leading "Exit code N" (errors) or 0 (ok). Others: null. */
  readonly exitCode: number | null;
  readonly interrupted: boolean;
  /** toolUseResult.persistedOutputPath when the harness saved oversized output to disk. */
  readonly persistedPath: string | null;
}

export interface TitleEvent extends EventBase {
  readonly kind: "title";
  readonly source: "custom" | "ai";
  readonly title: string;
}

/**
 * `away` = system/away_summary recap; `legacy` = old-format {"type":"summary"} line;
 * `compact` = the harness-injected "This session is being continued…" message after compaction.
 */
export interface SummaryEvent extends EventBase {
  readonly kind: "summary";
  readonly source: "away" | "legacy" | "compact";
  readonly text: string;
}

export interface PrEvent extends EventBase {
  readonly kind: "pr";
  readonly url: string;
  readonly number: number | null;
  readonly repo: string | null;
}

/** Cumulative per-session totals (record type "cost-state"); the latest one wins. */
export interface CostEvent extends EventBase {
  readonly kind: "cost";
  readonly costUsd: number;
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly durationMs: number;
}

export type TranscriptEvent =
  | PromptEvent
  | AssistantTextEvent
  | ToolCallEvent
  | ToolResultEvent
  | TitleEvent
  | SummaryEvent
  | PrEvent
  | CostEvent;

export interface LineContext {
  /** From the file name / previous lines; used when a record lacks sessionId. */
  readonly sessionIdHint: string | null;
  /** True when the file lives under a `subagents/` directory. */
  readonly sidechainFile: boolean;
  /** Last timestamp seen in this file; used for records without one. */
  readonly lastTs: string | null;
}
