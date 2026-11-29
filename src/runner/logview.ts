/**
 * Views over a stored run log for `maggi-cl log`: line ranges, grep, and
 * error/warning blocks, all rendered as `  412│ text` numbered lines.
 */
import { UsageError } from "../core/io";
import { estimateTokens, plural } from "../core/text";
import { findBlocks } from "../distill/blocks";
import { classifyLine } from "../distill/classify";
import { numbered, numberWidth } from "./format";

export const MAX_GREP_MATCHES = 200;

/** 0-based inclusive range. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Parse `A:B`, `A:`, `:B`, or `A` (1-based, inclusive) against a log of `total` lines. */
export function parseLineRange(spec: string, total: number): Range {
  const m = /^\s*(\d*)\s*(?:([:-])\s*(\d*))?\s*$/.exec(spec);
  if (!m || (m[1] === "" && (m[3] ?? "") === "")) throw new UsageError(`--lines expects A:B (1-based), got "${spec}"`);
  const a = m[1] === "" ? 1 : Number(m[1]);
  const b = m[2] === undefined ? a : (m[3] ?? "") === "" ? total : Number(m[3]);
  if (a < 1 || b < a) throw new UsageError(`--lines range "${spec}" is empty or reversed`);
  return { start: a - 1, end: Math.min(b, total) - 1 };
}

/** Case-insensitive regex; an invalid pattern is matched literally. */
export function grepPattern(pattern: string): RegExp {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
}

export function renderRange(lines: readonly string[], range: Range): string[] {
  const width = numberWidth(range.end + 1);
  const out: string[] = [];
  for (let i = Math.max(0, range.start); i <= range.end && i < lines.length; i++) out.push(numbered(i + 1, lines[i] as string, width));
  return out;
}

export function renderGrep(lines: readonly string[], pattern: string, range: Range): string[] {
  const re = grepPattern(pattern);
  const width = numberWidth(range.end + 1);
  const out: string[] = [];
  let matches = 0;
  for (let i = Math.max(0, range.start); i <= range.end && i < lines.length; i++) {
    const line = lines[i] as string;
    if (!re.test(line)) continue;
    matches++;
    if (matches <= MAX_GREP_MATCHES) out.push(numbered(i + 1, line, width));
  }
  if (matches === 0) return [`(no lines match /${pattern}/i)`];
  if (matches > MAX_GREP_MATCHES) out.push(`… ${plural(matches - MAX_GREP_MATCHES, "more match", "more matches")} (narrow with --lines A:B)`);
  return out;
}

/** Error and warning blocks with line numbers, separated by `⋯`, cut off at the token budget. */
export function renderErrorBlocks(lines: readonly string[], budgetTokens: number): string[] {
  const blocks = findBlocks(lines, lines.map(classifyLine), { includeWarnings: true });
  if (blocks.length === 0) return ["(no error or warning blocks)"];
  const width = numberWidth(lines.length);
  const out: string[] = [];
  let tokens = 0;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b] as Range;
    const rendered = renderRange(lines, block);
    const cost = estimateTokens(rendered.join("\n"));
    if (b > 0 && tokens + cost > budgetTokens) {
      out.push(`… ${plural(blocks.length - b, "more block")} (raise --budget or use --lines A:B)`);
      break;
    }
    if (b > 0) out.push(`${" ".repeat(width)}⋯`);
    out.push(...rendered);
    tokens += cost;
  }
  return out;
}
