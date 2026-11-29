/**
 * Public entry point of the distillation engine: normalize → classify →
 * blocks → templates → select. Pure and deterministic.
 */
import { estimateTokens } from "../core/text";
import { findBlocks } from "./blocks";
import { classifyLine } from "./classify";
import { buildItems, collapseRuns } from "./items";
import { normalizeLines } from "./normalize";
import { renderCollapsed, selectAndRender, type Selection } from "./select";
import { buildTemplates, type TemplateIndex } from "./templates";
import { DEFAULT_DISTILL_OPTIONS, type DistillOptions, type DistillResult, type Severity } from "./types";

export { findErrorBlocks, findBlocks, type LineRange } from "./blocks";
export { classifyLine } from "./classify";
export { expandLine, normalizeLine, normalizeLines } from "./normalize";

function resolveOptions(opts: Partial<DistillOptions>): DistillOptions {
  const merged: DistillOptions = { ...DEFAULT_DISTILL_OPTIONS, ...opts };
  const num = (v: number, fallback: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback);
  return {
    ...merged,
    budgetTokens: num(merged.budgetTokens, DEFAULT_DISTILL_OPTIONS.budgetTokens),
    headLines: num(merged.headLines, DEFAULT_DISTILL_OPTIONS.headLines),
    tailLines: num(merged.tailLines, DEFAULT_DISTILL_OPTIONS.tailLines),
    minClusterSize: Math.max(2, num(merged.minClusterSize, DEFAULT_DISTILL_OPTIONS.minClusterSize)),
    maxBlockLines: Math.max(3, num(merged.maxBlockLines, DEFAULT_DISTILL_OPTIONS.maxBlockLines)),
  };
}

/** Output that fits the budget is still condensed when one template has at least this many lines. */
const REPETITION_MIN = 10;

function count(sev: readonly Severity[], s: Severity): number {
  let n = 0;
  for (const x of sev) if (x === s) n++;
  return n;
}

interface Analysis {
  readonly blocks: ReturnType<typeof findBlocks>;
  readonly templates: TemplateIndex;
}

function analyze(lines: readonly string[], sev: readonly Severity[]): Analysis {
  const blocks = findBlocks(lines, sev, { includeWarnings: false });
  const inBlock = new Uint8Array(lines.length);
  for (const b of blocks) inBlock.fill(1, b.start, b.end + 1);
  const templates = buildTemplates(lines, (i) => inBlock[i] === 0 && sev[i] !== "summary" && (lines[i] as string).trim() !== "");
  return { blocks, templates };
}

/**
 * Output under the budget that is mostly repetition: collapse templates with
 * at least REPETITION_MIN lines into gap markers and keep every other line.
 * Null when nothing repeats that much or collapsing would not make it shorter.
 */
function collapseRepetition(lines: readonly string[], sev: readonly Severity[], o: DistillOptions, fullText: string): Selection | null {
  const { blocks, templates } = analyze(lines, sev);
  if (!templates.sizes.some((n) => n >= REPETITION_MIN)) return null;
  const sel = renderCollapsed(buildItems(lines, sev, blocks, o), sev, templates, REPETITION_MIN);
  return sel.text.length < fullText.length ? sel : null;
}

function selectedResult(lines: readonly string[], sev: readonly Severity[], sel: Selection): DistillResult {
  return {
    text: sel.text,
    stats: {
      totalLines: lines.length,
      shownLines: sel.shownLines,
      elidedLines: Math.max(0, lines.length - sel.shownLines),
      errorLines: count(sev, "error"),
      warningLines: count(sev, "warning"),
      clusters: sel.clusters,
      estTokens: estimateTokens(sel.text),
      passthrough: false,
    },
  };
}

/** Distill lines that are already normalized (e.g. a stored run log). */
export function distillLines(lines: readonly string[], opts: Partial<DistillOptions> = {}): DistillResult {
  const o = resolveOptions(opts);
  const sev = lines.map(classifyLine);
  const collapsed = collapseRuns(lines)
    .map((r) => r.text)
    .join("\n");
  const fullTokens = estimateTokens(collapsed);
  if (fullTokens <= o.budgetTokens) {
    const condensed = collapseRepetition(lines, sev, o, collapsed);
    if (condensed !== null) return selectedResult(lines, sev, condensed);
    return {
      text: collapsed,
      stats: {
        totalLines: lines.length,
        shownLines: lines.length,
        elidedLines: 0,
        errorLines: count(sev, "error"),
        warningLines: count(sev, "warning"),
        clusters: 0,
        estTokens: fullTokens,
        passthrough: true,
      },
    };
  }
  const { blocks, templates } = analyze(lines, sev);
  const items = buildItems(lines, sev, blocks, o);
  return selectedResult(lines, sev, selectAndRender(items, sev, templates, o));
}

/** Distill raw command output to a token budget. */
export function distill(raw: string, opts: Partial<DistillOptions> = {}): DistillResult {
  return distillLines(normalizeLines(raw), opts);
}
