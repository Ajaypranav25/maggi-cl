/**
 * Builds the selection units for step 5: one item per error block (pre-rendered
 * with library frames folded and long blocks cut to head + tail) and one item
 * per run of identical non-block lines (`line  (×N)`).
 */
import { fmtCount, plural } from "../core/text";
import { foldLibraryFrames, type LineRange } from "./blocks";
import type { DistillOptions, Severity } from "./types";

export interface Item {
  readonly kind: "block" | "line";
  readonly start: number;
  readonly end: number;
  readonly sev: Severity;
  /** Rendered text (blocks span several lines). */
  readonly text: string;
  /** Source lines this item represents when shown. */
  readonly shown: number;
}

export interface BlockItem extends Item {
  readonly kind: "block";
  /** A short head of the block, used when not even one whole block fits. */
  readonly headText: string;
  readonly headShown: number;
}

interface Rendered {
  readonly index: number;
  readonly text: string;
  /** Source lines represented (0 for synthesized lines). */
  readonly count: number;
}

const FORCED_HEAD_LINES = 10;
/** Mirrors core/text.estimateTokens (chars per token). */
const CHARS_PER_TOKEN = 3.5;
/** Widest line ever rendered, whatever the budget. */
const MAX_LINE_WIDTH = 800;
/** Narrowest clip width, so tiny budgets still show a readable line. */
const MIN_LINE_WIDTH = 80;

/** Widest line rendered for a budget: a quarter of the budget, between 80 and 800 chars. */
export function lineWidthFor(budgetTokens: number): number {
  const quarter = Math.floor((Math.max(0, budgetTokens) * CHARS_PER_TOKEN) / 4);
  return Math.max(MIN_LINE_WIDTH, Math.min(MAX_LINE_WIDTH, quarter));
}

/** Cut a line longer than `width`, saying how much was cut and where the rest is. */
export function clipLine(text: string, width: number): string {
  if (text.length <= width) return text;
  return `${text.slice(0, width)} … (+${fmtCount(text.length - width)} chars; full line in the log)`;
}

export function dupSuffix(text: string, n: number): string {
  return n > 1 && text.trim() !== "" ? `${text}  (×${fmtCount(n)})` : text;
}

/** Collapse consecutive identical lines; blank runs collapse to one blank line. */
export function collapseRuns(lines: readonly string[]): { readonly start: number; readonly end: number; readonly text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  let i = 0;
  while (i < lines.length) {
    const text = lines[i] as string;
    let j = i;
    while (j + 1 < lines.length && lines[j + 1] === text) j++;
    out.push({ start: i, end: j, text: dupSuffix(text, j - i + 1) });
    i = j + 1;
  }
  return out;
}

/** Collapse identical rows (compared unclipped), then clip each row to `width`. */
function collapseRendered(rows: readonly Rendered[], width: number): Rendered[] {
  const out: Rendered[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i] as Rendered;
    let j = i;
    let count = row.count;
    while (j + 1 < rows.length && (rows[j + 1] as Rendered).text === row.text && row.index >= 0) {
      j++;
      count += (rows[j] as Rendered).count;
    }
    const text = clipLine(row.text, width);
    out.push({ index: row.index, text: j === i ? text : dupSuffix(text, j - i + 1), count });
    i = j + 1;
  }
  return out;
}

function sourceSpan(rows: readonly Rendered[]): { first: number; last: number; count: number } {
  let first = Number.POSITIVE_INFINITY;
  let last = -1;
  let count = 0;
  for (const r of rows) {
    count += r.count;
    if (r.index < 0) continue;
    first = Math.min(first, r.index);
    last = Math.max(last, r.index + Math.max(0, r.count - 1));
  }
  return { first, last, count };
}

function innerMarker(rows: readonly Rendered[], sev: readonly Severity[]): string {
  const span = sourceSpan(rows);
  if (span.last < 0) return `  … ${rows.length} lines elided`;
  let errors = 0;
  for (let k = span.first; k <= span.last; k++) if (sev[k] === "error") errors++;
  const errs = errors > 0 ? ` (${fmtCount(errors)} error${errors === 1 ? "" : "s"})` : "";
  return `  … [lines ${span.first + 1}–${span.last + 1} · ${plural(span.last - span.first + 1, "line")} elided${errs}]`;
}

function joinRows(rows: readonly Rendered[]): string {
  return rows.map((r) => r.text).join("\n");
}

function renderBlock(lines: readonly string[], sev: readonly Severity[], range: LineRange, opts: DistillOptions): BlockItem {
  const base: Rendered[] = opts.foldLibraryFrames
    ? foldLibraryFrames(lines, range.start, range.end).map((r) => ({ ...r, count: r.index < 0 ? 0 : 1 }))
    : lines.slice(range.start, range.end + 1).map((text, k) => ({ index: range.start + k, text, count: 1 }));
  const rows = collapseRendered(base, lineWidthFor(opts.budgetTokens));
  const max = Math.max(3, opts.maxBlockLines);
  let shownRows: Rendered[] = rows;
  if (rows.length > max + 1) {
    const head = Math.ceil(max * 0.6);
    const tail = Math.max(1, max - head - 1);
    const middle = rows.slice(head, rows.length - tail);
    shownRows = [...rows.slice(0, head), { index: -1, text: innerMarker(middle, sev), count: 0 }, ...rows.slice(rows.length - tail)];
  }
  const headRows = rows.slice(0, FORCED_HEAD_LINES);
  const headText =
    rows.length > FORCED_HEAD_LINES + 1 ? `${joinRows(headRows)}\n${innerMarker(rows.slice(FORCED_HEAD_LINES), sev)}` : joinRows(rows);
  return {
    kind: "block",
    start: range.start,
    end: range.end,
    sev: "error",
    text: joinRows(shownRows),
    shown: sourceSpan(shownRows).count,
    headText,
    headShown: sourceSpan(headRows).count,
  };
}

/** Items in source order: blocks plus runs of identical lines between them. */
export function buildItems(
  lines: readonly string[],
  sev: readonly Severity[],
  blocks: readonly LineRange[],
  opts: DistillOptions,
): Item[] {
  const items: Item[] = [];
  let cursor = 0;
  const width = lineWidthFor(opts.budgetTokens);
  const pushLines = (from: number, to: number): void => {
    for (const run of collapseRuns(lines.slice(from, to))) {
      const start = from + run.start;
      const n = run.end - run.start + 1;
      const text = dupSuffix(clipLine(lines[start] as string, width), n);
      items.push({ kind: "line", start, end: from + run.end, sev: sev[start] as Severity, text, shown: n });
    }
  };
  for (const block of blocks) {
    pushLines(cursor, block.start);
    items.push(renderBlock(lines, sev, block, opts));
    cursor = block.end + 1;
  }
  pushLines(cursor, lines.length);
  return items;
}
