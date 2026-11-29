/**
 * Step 1 of distillation: turn raw terminal output into plain lines.
 * CRLF → LF; per line, carriage returns are resolved terminal-style, backspaces
 * applied, ANSI escapes stripped, other control characters dropped (tab kept),
 * trailing whitespace trimmed. Line numbers elsewhere refer to these lines.
 */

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

/**
 * Resolve `\r` overwrites for a reader, not a terminal: the last segment with
 * visible text wins. (Terminal-faithful merging turns "Downloading x\rDone"
 * into "Doneloading x", which helps nobody reading a log.)
 */
function resolveCarriageReturns(text: string): string {
  const segments = text.split("\r");
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i] as string;
    if (seg.replace(ANSI, "").trim() !== "") return seg;
  }
  return "";
}

/** Normalize one raw line (no `\n` inside). */
export function normalizeLine(raw: string): string {
  if (!NEEDS_WORK.test(raw)) return raw.trimEnd();
  const resolved = raw.includes("\r") ? resolveCarriageReturns(raw) : raw;
  const plain = resolved.replace(ANSI, "");
  return applyBackspaces(plain).replace(OTHER_CONTROL, "").trimEnd();
}

/** Split raw output into normalized lines. A trailing newline does not produce an extra empty line. */
export function normalizeLines(raw: string): string[] {
  if (raw === "") return [];
  const parts = raw.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.map(normalizeLine);
}
