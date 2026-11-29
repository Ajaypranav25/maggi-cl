/**
 * Step 3 of distillation: group the context that belongs to each error.
 * Python tracebacks (header → exception line, following chained exceptions),
 * JS/Java stacks (error line + `at` frames), rustc diagnostics (`error[..]:`
 * + ` --> ` until a blank line), tsc (`file(l,c): error TS…` + indented
 * continuation), pytest failure sections (`___ name ___` to the next header or
 * banner), and a generic rule (error line + more-indented continuation).
 */
import { classifyLine } from "./classify";
import type { Severity } from "./types";

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface BlockOptions {
  /** Also open blocks on warning lines (used by `maggi-cl log --errors`). */
  readonly includeWarnings: boolean;
}

const TRACEBACK = /Traceback \(most recent call last\)/;
const CHAINED = /^(?:During handling of the above exception|The above exception was the direct cause)/;
const PYTEST_SECTION = /^_{3,} .+ _{3,}$/;
const BANNER = /^={3,}/;
const RUSTC_HEAD = /^(?:error|warning)(?:\[\w+\])?: /;
const RUSTC_ARROW = /^\s*--> /;
const FRAME = /^\s+at\s|^\s+\.\.\. \d+ more|^\s+File "|^\s+\d+: \S|^\s+❯ |^Caused by:/;
const EXCERPT = /^\s*>?\s*\d+\s*\|/;
const CARET = /^[\s|]*[\^~]+[\s^~-]*$/;
const ASSERT_DETAIL = /^(?:Expected|Received|Actual)\b|^[-+] (?:Expected|Received)\b/;
const LOCATION = /:\d+(?::\d+)?$/;
const MAX_CONTINUATION = 8;
const MAX_LEAD_IN = 10;

const LIBRARY = /node_modules|site-packages|dist-packages|<frozen|node:internal|\binternal\/|\/rustc\/|\.cargo[\\/]registry|java\.base\//;
const FRAME_START = /^\s+at\s|^\s+File "|^\s+\d+: \S/;

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function indentOf(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].replace(/\t/g, "    ").length : 0;
}

function isContinuation(line: string, baseIndent: number): boolean {
  return FRAME.test(line) || EXCERPT.test(line) || CARET.test(line) || ASSERT_DETAIL.test(line) || indentOf(line) > baseIndent;
}

/** Generic block end: more-indented lines, frames, code excerpts; single blank gaps allowed. */
function genericEnd(lines: readonly string[], i: number): number {
  const base = indentOf(lines[i] as string);
  let last = i;
  let counted = 0;
  let j = i + 1;
  while (j < lines.length) {
    const line = lines[j] as string;
    if (isBlank(line)) {
      const next = lines[j + 1];
      if (next === undefined || isBlank(next) || !isContinuation(next, base)) break;
      j++;
      continue;
    }
    if (FRAME.test(line) || EXCERPT.test(line) || CARET.test(line)) {
      last = j++;
      continue;
    }
    if (!isContinuation(line, base) || counted >= MAX_CONTINUATION) break;
    counted++;
    last = j++;
  }
  return last;
}

/** Python traceback: indented frames, then the unindented exception line; follows chained tracebacks. */
function tracebackEnd(lines: readonly string[], i: number): number {
  let j = i + 1;
  let end = i;
  while (j < lines.length) {
    const line = lines[j] as string;
    if (!isBlank(line) && /^\s/.test(line)) {
      end = j++;
      continue;
    }
    if (isBlank(line)) return end;
    end = j;
    let k = j + 1;
    while (k < lines.length && isBlank(lines[k] as string) && k - j <= 2) k++;
    if (!CHAINED.test(lines[k] ?? "")) return end;
    k++;
    while (k < lines.length && isBlank(lines[k] as string) && k - j <= 6) k++;
    if (!TRACEBACK.test(lines[k] ?? "")) return end;
    j = k + 1;
  }
  return end;
}

function untilBlank(lines: readonly string[], i: number): number {
  let j = i;
  while (j + 1 < lines.length && !isBlank(lines[j + 1] as string)) j++;
  return j;
}

/** Pytest failure section: header to the next section header or `===` banner. Null if it holds no error. */
function pytestSectionEnd(lines: readonly string[], sev: readonly Severity[], i: number): number | null {
  let j = i + 1;
  let hasError = false;
  while (j < lines.length && !PYTEST_SECTION.test(lines[j] as string) && !BANNER.test(lines[j] as string)) {
    if (sev[j] === "error") hasError = true;
    j++;
  }
  let end = j - 1;
  while (end > i && isBlank(lines[end] as string)) end--;
  return hasError ? end : null;
}

/** Code excerpt + caret lines (and a Node-style location line) printed just above an error. */
function leadInStart(lines: readonly string[], i: number): number {
  let k = i - 1;
  if (k >= 1 && isBlank(lines[k] as string) && CARET.test(lines[k - 1] as string)) k--;
  let start = i;
  while (k >= 0 && i - k <= MAX_LEAD_IN && (EXCERPT.test(lines[k] as string) || CARET.test(lines[k] as string))) {
    start = k--;
  }
  if (start < i && CARET.test(lines[start] as string) && !EXCERPT.test(lines[start - 1] ?? "")) {
    const code = lines[start - 1];
    if (code !== undefined && !isBlank(code)) {
      start--;
      if (LOCATION.test(lines[start - 1] ?? "")) start--;
    }
  }
  return start;
}

function blockAt(lines: readonly string[], sev: readonly Severity[], i: number): LineRange | null {
  const line = lines[i] as string;
  if (PYTEST_SECTION.test(line)) {
    const end = pytestSectionEnd(lines, sev, i);
    return end === null ? null : { start: i, end };
  }
  if (TRACEBACK.test(line)) return { start: i, end: tracebackEnd(lines, i) };
  if (RUSTC_HEAD.test(line) && RUSTC_ARROW.test(lines[i + 1] ?? "")) return { start: i, end: untilBlank(lines, i) };
  return { start: leadInStart(lines, i), end: genericEnd(lines, i) };
}

/** Merge overlapping blocks, and adjacent ones unless the later one is a self-contained section. */
function merge(lines: readonly string[], ranges: readonly LineRange[]): LineRange[] {
  const out: LineRange[] = [];
  for (const r of ranges) {
    const prev = out[out.length - 1];
    const head = lines[r.start] as string;
    const standalone = PYTEST_SECTION.test(head) || TRACEBACK.test(head);
    if (prev !== undefined && (r.start <= prev.end || (r.start === prev.end + 1 && !standalone))) {
      out[out.length - 1] = { start: prev.start, end: Math.max(prev.end, r.end) };
    } else {
      out.push(r);
    }
  }
  return out;
}

/** Error (and optionally warning) blocks as 0-based inclusive, sorted, non-overlapping ranges. */
export function findBlocks(lines: readonly string[], sev: readonly Severity[], opts: BlockOptions): LineRange[] {
  const found: LineRange[] = [];
  let i = 0;
  while (i < lines.length) {
    const s = sev[i];
    const opens = s === "error" || (opts.includeWarnings && s === "warning") || PYTEST_SECTION.test(lines[i] as string);
    const block = opens ? blockAt(lines, sev, i) : null;
    if (block === null) {
      i++;
      continue;
    }
    found.push(block);
    i = Math.max(block.end, i) + 1;
  }
  return merge(lines, found);
}

/** Public helper: error blocks of already-normalized lines (same logic `distill` uses). */
export function findErrorBlocks(lines: readonly string[]): ReadonlyArray<LineRange> {
  return findBlocks(lines, lines.map(classifyLine), { includeWarnings: false });
}

export interface RenderedLine {
  /** 0-based source line, or -1 for a synthesized line (fold / elision marker). */
  readonly index: number;
  readonly text: string;
}

/** Collapse runs of library stack frames (and their continuation lines) into one `… N library frames` line. */
export function foldLibraryFrames(lines: readonly string[], start: number, end: number): RenderedLine[] {
  const out: RenderedLine[] = [];
  let i = start;
  while (i <= end) {
    const line = lines[i] as string;
    if (!FRAME_START.test(line)) {
      out.push({ index: i, text: line });
      i++;
      continue;
    }
    let j = i;
    let folded = 0;
    while (j <= end && FRAME_START.test(lines[j] as string)) {
      let unitEnd = j;
      const base = indentOf(lines[j] as string);
      while (unitEnd + 1 <= end && !FRAME_START.test(lines[unitEnd + 1] as string) && !isBlank(lines[unitEnd + 1] as string) && indentOf(lines[unitEnd + 1] as string) > base) unitEnd++;
      const isLib = lines.slice(j, unitEnd + 1).some((l) => LIBRARY.test(l));
      if (!isLib) break;
      folded++;
      j = unitEnd + 1;
    }
    if (folded >= 2) {
      out.push({ index: -1, text: `${" ".repeat(indentOf(line))}… ${folded} library frames` });
      i = j;
    } else {
      out.push({ index: i, text: line });
      i++;
    }
  }
  return out;
}
