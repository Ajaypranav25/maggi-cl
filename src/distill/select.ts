/**
 * Step 5 of distillation: choose what to show under the token budget and render
 * it in original order. Priority: error blocks → summary lines → tail → head →
 * warnings (one per template) → info lines nearest to errors. Every gap becomes
 * one marker line naming its line range, its error count, and its top templates.
 */
import { clip, fmtCount } from "../core/text";
import type { BlockItem, Item } from "./items";
import type { TemplateIndex } from "./templates";
import type { DistillOptions, Severity } from "./types";

/** Mirrors core/text.estimateTokens (chars per token) for incremental accounting. */
const CHARS_PER_TOKEN = 3.5;
/** Reserved size of one gap marker line. */
const MARKER_CHARS = 90;
const MAX_TEMPLATES_IN_MARKER = 3;
const TEMPLATE_CLIP = 60;
/** A one-line gap this short is shown instead of a marker. */
const INLINE_GAP_CHARS = 100;
/** Share of the budget held back for summary lines while error blocks are chosen. */
const SUMMARY_RESERVE = 0.2;

export interface Selection {
  readonly text: string;
  readonly shownLines: number;
  readonly clusters: number;
}

interface Ctx {
  readonly items: readonly Item[];
  readonly kept: Uint8Array;
  /** Index into items → use the forced head form of a block. */
  readonly headOnly: Set<number>;
  used: number;
  readonly limit: number;
}

function isKept(ctx: Ctx, i: number): boolean {
  return i < 0 || i >= ctx.items.length || ctx.kept[i] === 1;
}

function addCost(ctx: Ctx, i: number): number {
  const before = isKept(ctx, i - 1);
  const after = isKept(ctx, i + 1);
  const gapDelta = !before && !after ? 1 : before && after ? -1 : 0;
  return (ctx.items[i] as Item).text.length + 1 + gapDelta * MARKER_CHARS;
}

function tryAdd(ctx: Ctx, i: number): boolean {
  if (ctx.kept[i] === 1) return true;
  const cost = addCost(ctx, i);
  if (ctx.used + cost > ctx.limit) return false;
  ctx.kept[i] = 1;
  ctx.used += cost;
  return true;
}

function forceAdd(ctx: Ctx, i: number): void {
  if (ctx.kept[i] === 1) return;
  ctx.used += addCost(ctx, i);
  ctx.kept[i] = 1;
}

function selectBlocks(ctx: Ctx, blockIdx: readonly number[]): void {
  if (blockIdx.length === 0) return;
  const cost = (ids: readonly number[]): number =>
    ids.reduce((sum, i) => sum + (ctx.items[i] as Item).text.length + 1, 0) + (ids.length + 1) * MARKER_CHARS;
  if (ctx.used + cost(blockIdx) <= ctx.limit) {
    for (const i of blockIdx) forceAdd(ctx, i);
    return;
  }
  const candidates: number[][] = [];
  for (let k = Math.floor(blockIdx.length / 2); k >= 1; k--) {
    candidates.push([...blockIdx.slice(0, k), ...blockIdx.slice(blockIdx.length - k)]);
  }
  candidates.push(blockIdx.slice(0, 1));
  for (const chosen of candidates) {
    if (ctx.used + cost(chosen) <= ctx.limit) {
      for (const i of chosen) forceAdd(ctx, i);
      return;
    }
  }
  const first = blockIdx[0] as number;
  ctx.headOnly.add(first);
  ctx.kept[first] = 1;
  ctx.used += (ctx.items[first] as BlockItem).headText.length + 1 + MARKER_CHARS;
}

function nearestBlockDistance(items: readonly Item[], totalLines: number): Int32Array {
  const dist = new Int32Array(items.length).fill(totalLines + 1);
  let last = -1;
  for (let i = 0; i < items.length; i++) {
    const it = items[i] as Item;
    if (it.kind === "block") last = it.end;
    else if (last >= 0) dist[i] = it.start - last;
  }
  let next = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i] as Item;
    if (it.kind === "block") next = it.start;
    else if (next >= 0) dist[i] = Math.min(dist[i] as number, next - it.end);
  }
  return dist;
}

/** Cluster id when the item is a line of a template big enough to be summarized in a gap marker, else -1. */
function largeTemplateOf(it: Item, templates: TemplateIndex, opts: DistillOptions): number {
  if (it.kind !== "line") return -1;
  const c = templates.clusterOf[it.start] ?? -1;
  return c >= 0 && (templates.sizes[c] ?? 0) >= opts.minClusterSize ? c : -1;
}

/**
 * Keep the head/tail window, but only one representative per large template:
 * the rest of a repetitive run is already summarized by the gap marker.
 */
function keepWindow(ctx: Ctx, order: readonly number[], templates: TemplateIndex, opts: DistillOptions): void {
  const represented = new Set<number>();
  for (const i of order) {
    const c = largeTemplateOf(ctx.items[i] as Item, templates, opts);
    if (c >= 0) {
      if (represented.has(c)) continue;
      represented.add(c);
    }
    tryAdd(ctx, i);
  }
}

function selectRest(ctx: Ctx, templates: TemplateIndex, opts: DistillOptions, totalLines: number): void {
  const { items } = ctx;
  for (let i = items.length - 1; i >= 0; i--) if ((items[i] as Item).sev === "summary") tryAdd(ctx, i);
  const tail: number[] = [];
  for (let i = items.length - 1; i >= 0 && (items[i] as Item).end >= totalLines - opts.tailLines; i--) tail.push(i);
  keepWindow(ctx, tail, templates, opts);
  const head: number[] = [];
  for (let i = 0; i < items.length && (items[i] as Item).start < opts.headLines; i++) head.push(i);
  keepWindow(ctx, head, templates, opts);
  const seen = new Set<number>();
  items.forEach((it, i) => {
    if (it.kind !== "line" || it.sev !== "warning") return;
    const c = templates.clusterOf[it.start] ?? -1;
    if (c >= 0 && seen.has(c)) return;
    if (tryAdd(ctx, i) && c >= 0) seen.add(c);
  });
  const hasBlocks = items.some((it) => it.kind === "block");
  const dist = nearestBlockDistance(items, totalLines);
  const candidates: number[] = [];
  items.forEach((it, i) => {
    if (it.kind !== "line" || it.sev !== "info" || ctx.kept[i] === 1) return;
    const c = templates.clusterOf[it.start] ?? -1;
    if (c >= 0 && (templates.sizes[c] ?? 0) >= opts.minClusterSize) return;
    candidates.push(i);
  });
  const key = (i: number): number => (hasBlocks ? (dist[i] as number) : totalLines - (items[i] as Item).end);
  candidates.sort((a, b) => key(a) - key(b) || a - b);
  for (const i of candidates) {
    if (ctx.limit - ctx.used < 16) break;
    tryAdd(ctx, i);
  }
}

interface GapSummary {
  readonly text: string;
  readonly clusterIds: readonly number[];
}

function gapMarker(gap: readonly Item[], sev: readonly Severity[], templates: TemplateIndex): GapSummary {
  const first = (gap[0] as Item).start;
  const last = (gap[gap.length - 1] as Item).end;
  const counts = new Map<number, number>();
  let errors = 0;
  let warnings = 0;
  let nonBlank = 0;
  let blocks = 0;
  for (const it of gap) if (it.kind === "block") blocks++;
  for (let k = first; k <= last; k++) {
    const s = sev[k];
    if (s === "error") errors++;
    else if (s === "warning") warnings++;
    const c = templates.clusterOf[k] ?? -1;
    if (c >= 0) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  for (const it of gap) {
    if (it.kind === "block") nonBlank += it.end - it.start + 1;
    else if (it.text.trim() !== "") nonBlank += it.end - it.start + 1;
  }
  const listed = [...counts.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, MAX_TEMPLATES_IN_MARKER);
  const listedLines = listed.reduce((sum, [, n]) => sum + n, 0);
  const parts = listed.map(([c, n]) => `${fmtCount(n)}× "${clip(templates.templates[c] ?? "", TEMPLATE_CLIP)}"`);
  const rest = nonBlank - listedLines;
  if (rest > 0 && parts.length > 0) parts.push(`+${fmtCount(rest)} more`);
  const flags: string[] = [];
  if (blocks > 0) flags.push(`${fmtCount(blocks)} error block${blocks === 1 ? "" : "s"}`);
  if (errors > 0) flags.push(`${fmtCount(errors)} error${errors === 1 ? "" : "s"}`);
  if (warnings > 0) flags.push(`${fmtCount(warnings)} warning${warnings === 1 ? "" : "s"}`);
  const n = last - first + 1;
  const flagText = flags.length > 0 ? ` (${flags.join(", ")})` : "";
  const pure = listed.length === 1 && rest <= 0 && flags.length === 0;
  const body = pure ? (parts[0] as string) : `${fmtCount(n)} lines${flagText}${parts.length > 0 ? `: ${parts.join(", ")}` : ""}`;
  return { text: `⋯ [lines ${first + 1}–${last + 1} · ${body}]`, clusterIds: listed.map(([c]) => c) };
}

function render(ctx: Ctx, sev: readonly Severity[], templates: TemplateIndex): Selection {
  const out: string[] = [];
  const clusterSet = new Set<number>();
  let shown = 0;
  const { items } = ctx;
  let i = 0;
  while (i < items.length) {
    const it = items[i] as Item;
    if (ctx.kept[i] === 1) {
      const head = ctx.headOnly.has(i);
      out.push(head ? (it as BlockItem).headText : it.text);
      shown += head ? (it as BlockItem).headShown : it.shown;
      i++;
      continue;
    }
    let j = i;
    while (j < items.length && ctx.kept[j] !== 1) j++;
    const gap = items.slice(i, j);
    i = j;
    if (gap.every((g) => g.kind === "line" && g.text.trim() === "")) continue;
    const only = gap[0] as Item;
    if (gap.length === 1 && only.kind === "line" && only.text.length <= INLINE_GAP_CHARS) {
      out.push(only.text);
      shown += only.shown;
      continue;
    }
    const marker = gapMarker(gap, sev, templates);
    for (const c of marker.clusterIds) clusterSet.add(c);
    out.push(marker.text);
  }
  return { text: out.join("\n"), shownLines: shown, clusters: clusterSet.size };
}

/** Select items under the budget and render them with gap markers. */
export function selectAndRender(
  items: readonly Item[],
  sev: readonly Severity[],
  templates: TemplateIndex,
  opts: DistillOptions,
): Selection {
  const totalLines = sev.length;
  const ctx: Ctx = {
    items,
    kept: new Uint8Array(items.length),
    headOnly: new Set<number>(),
    used: items.length > 0 ? MARKER_CHARS : 0,
    limit: Math.floor(Math.max(0, opts.budgetTokens) * CHARS_PER_TOKEN),
  };
  const blockIdx: number[] = [];
  items.forEach((it, i) => {
    if (it.kind === "block") blockIdx.push(i);
  });
  // Reserve room for the verdict lines (summaries) before error blocks take the budget.
  const summaryChars = items.reduce((sum, it) => sum + (it.sev === "summary" ? it.text.length + 1 : 0), 0);
  const reserve = Math.min(summaryChars, Math.floor(ctx.limit * SUMMARY_RESERVE));
  ctx.used += reserve;
  selectBlocks(ctx, blockIdx);
  ctx.used -= reserve;
  selectRest(ctx, templates, opts, totalLines);
  return render(ctx, sev, templates);
}

/**
 * Keep every item except the lines of templates with at least `minRun`
 * members; those collapse into gap markers. Used when the output fits the
 * budget but is mostly repetition.
 */
export function renderCollapsed(
  items: readonly Item[],
  sev: readonly Severity[],
  templates: TemplateIndex,
  minRun: number,
): Selection {
  const kept = new Uint8Array(items.length);
  items.forEach((it, i) => {
    const c = it.kind === "line" ? (templates.clusterOf[it.start] ?? -1) : -1;
    kept[i] = c >= 0 && (templates.sizes[c] ?? 0) >= minRun ? 0 : 1;
  });
  const ctx: Ctx = { items, kept, headOnly: new Set<number>(), used: 0, limit: Number.POSITIVE_INFINITY };
  return render(ctx, sev, templates);
}
