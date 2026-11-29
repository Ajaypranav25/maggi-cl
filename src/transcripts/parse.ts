// LANE B owns this file (stub). Pure: one JSONL line → zero or more events. Never throws.
import type { LineContext, TranscriptEvent } from "./types";

export function parseLine(_line: string, _ctx: LineContext): TranscriptEvent[] {
  throw new Error("parseLine: not implemented yet");
}
