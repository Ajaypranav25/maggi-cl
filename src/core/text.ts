/** Small, dependency-free text helpers shared across maggi-cl. */

// CSI sequences, OSC sequences (BEL or ST terminated), and two-byte ESC sequences.
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
/** Conservative chars-per-token ratio for code and logs (slightly overestimates tokens). */
const CHARS_PER_TOKEN = 3.5;
const DAY_MS = 86_400_000;
const MIN_ELISION = 40;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function clip(text: string, max: number): string {
  if (max <= 0) return "";
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

export function oneLine(text: string, max: number = Number.POSITIVE_INFINITY): string {
  return clip(text.replace(/\s+/g, " ").trim(), max);
}

/** Keep the first `head` and last `tail` characters, marking the elided middle. */
export function headTail(text: string, head: number, tail: number): string {
  const elided = text.length - head - tail;
  if (elided <= MIN_ELISION) return text;
  return `${text.slice(0, head)}\n… [${fmtCount(elided)} chars elided] …\n${text.slice(text.length - tail)}`;
}

export function stripSystemReminders(text: string): string {
  return text.replace(SYSTEM_REMINDER, "").trim();
}

export function fmtCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** Compact token count: `640`, `7.9k`, `1.2M`. */
export function fmtTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Estimated tokens for a byte or character count (same ratio as estimateTokens). */
export function tokensForChars(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

export function plural(n: number, word: string, pluralWord: string = `${word}s`): string {
  return `${fmtCount(n)} ${n === 1 ? word : pluralWord}`;
}

export function fmtDay(iso: string | null | undefined): string {
  return iso !== null && iso !== undefined && iso.length >= 10 ? iso.slice(0, 10) : "----------";
}

export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "?";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(Math.floor(s % 60)).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}

export function fmtAge(iso: string | null | undefined, now: Date): string {
  if (iso === null || iso === undefined) return "?";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "?";
  const days = Math.floor((now.getTime() - t) / DAY_MS);
  if (days < 1) return "today";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}
