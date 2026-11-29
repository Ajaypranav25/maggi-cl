/**
 * Step 1 of distillation: turn raw terminal output into plain lines.
 * CRLF → LF; per line, carriage returns are resolved for a reader, backspaces
 * applied, ANSI escapes stripped, other control characters dropped (tab kept),
 * trailing whitespace trimmed. Line numbers elsewhere refer to these lines.
 * One raw line can become several: an error or warning that a `\r` overwrote
 * survives as its own line (see expandLine).
 */
import { classifyLine } from "./classify";

// CSI (ESC [ ... final), OSC (ESC ] ... BEL | ESC \), and two-byte ESC sequences.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]/g;
// eslint-disable-next-line no-control-regex
const NEEDS_WORK = /[\x00-\x08\x0b-\x1f\x7f]/;
// eslint-disable-next-line no-control-regex
const OTHER_CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

function applyBackspaces(text: string): string {
  if (!text.includes("\b")) return text;
  const out: string[] = [];
  for (const ch of text) {
    if (ch === "\b") out.pop();
    else out.push(ch);
  }
  return out.join("");
}

/** ANSI stripped, backspaces applied, control characters dropped, trailing space trimmed. */
function cleanSegment(text: string): string {
  return applyBackspaces(text.replace(ANSI, "")).replace(OTHER_CONTROL, "").trimEnd();
}

/** An overwritten segment survives when it reports an error or a warning. */
function worthKeeping(segment: string): boolean {
  const sev = classifyLine(segment);
  return sev === "error" || sev === "warning";
}

/**
 * Resolve `\r` overwrites for a reader, not a terminal: the last segment with
 * visible text wins. (Terminal-faithful merging turns "Downloading x\rDone"
 * into "Doneloading x", which helps nobody reading a log.) Earlier segments
 * that report an error or a warning are kept as their own lines, before the
 * winner, so "error: disk full\rprogress 100%" loses nothing that matters.
 */
function resolveCarriageReturns(text: string): string[] {
  const segments = text.split("\r").map(cleanSegment);
  let last = -1;
  for (let i = segments.length - 1; i >= 0 && last < 0; i--) {
    if ((segments[i] as string).trim() !== "") last = i;
  }
  if (last < 0) return [""];
  const out: string[] = [];
  for (let i = 0; i < last; i++) {
    const seg = segments[i] as string;
    if (seg.trim() === "" || seg === out[out.length - 1] || !worthKeeping(seg)) continue;
    out.push(seg);
  }
  const final = segments[last] as string;
  if (out[out.length - 1] !== final) out.push(final);
  return out;
}

/**
 * Normalize one raw line (no `\n` inside) into one or more lines. Usually one;
 * a line that `\r` overwrote also keeps its error/warning segments, in order.
 * Both distill and the run log use this, so their line numbers agree.
 */
export function expandLine(raw: string): string[] {
  if (!NEEDS_WORK.test(raw)) return [raw.trimEnd()];
  if (raw.includes("\r")) return resolveCarriageReturns(raw);
  return [cleanSegment(raw)];
}

/** Normalize one raw line to the single line a reader sees (the `\r` winner). */
export function normalizeLine(raw: string): string {
  const lines = expandLine(raw);
  return lines[lines.length - 1] as string;
}

/** Split raw output into normalized lines. A trailing newline does not produce an extra empty line. */
export function normalizeLines(raw: string): string[] {
  if (raw === "") return [];
  const parts = raw.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.flatMap(expandLine);
}
