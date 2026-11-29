/** CSS (and SCSS/LESS) outlines: rules, at-rules with their nested rules, @import runs. */
import { CSS_MASK, maskCode, type MaskOptions } from "./mask";
import { node, type OutlineNode } from "./types";

const SCSS_MASK: MaskOptions = { ...CSS_MASK, lineComments: true };
const NESTING_AT_RULES = /^@(?:media|supports|layer|container|document|scope|starting-style)\b/;
const MAX_SELECTOR = 70;

interface Block {
  readonly prelude: string;
  readonly start: number;
  readonly end: number;
  readonly bodyFrom: number;
  readonly bodyTo: number;
}

/** Offsets → 1-based line numbers. */
function lineIndex(text: string): (offset: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] as number) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Top-level statements between [from, to) of masked CSS: blocks and `;`-terminated at-rules. */
function statements(masked: string, from: number, to: number): Array<Block | { readonly prelude: string; readonly start: number; readonly end: number }> {
  const out: Array<Block | { prelude: string; start: number; end: number }> = [];
  let i = from;
  while (i < to) {
    while (i < to && /\s/.test(masked[i] as string)) i++;
    if (i >= to) break;
    const start = i;
    let j = i;
    while (j < to && masked[j] !== "{" && masked[j] !== ";" && masked[j] !== "}") j++;
    if (j >= to || masked[j] === "}") {
      i = j + 1;
      continue;
    }
    if (masked[j] === ";") {
      out.push({ prelude: masked.slice(start, j), start, end: j });
      i = j + 1;
      continue;
    }
    let depth = 0;
    let k = j;
    for (; k < to; k++) {
      if (masked[k] === "{") depth++;
      else if (masked[k] === "}" && --depth === 0) break;
    }
    out.push({ prelude: masked.slice(start, j), start, end: Math.min(k, to - 1), bodyFrom: j + 1, bodyTo: k });
    i = k + 1;
  }
  return out;
}

function clipSelector(prelude: string, source: string, start: number): string {
  const original = source.slice(start, start + prelude.length).replace(/\s+/g, " ").trim();
  return original.length > MAX_SELECTOR ? `${original.slice(0, MAX_SELECTOR - 1)}…` : original;
}

function outlineBlocks(source: string, masked: string, from: number, to: number, line: (o: number) => number): OutlineNode[] {
  const out: OutlineNode[] = [];
  const run = { first: 0, last: 0, count: 0 };
  const flushImports = (): void => {
    if (run.count > 0) out.push(node("imports", `@import (${run.count})`, run.first, run.last));
    run.count = 0;
  };
  for (const st of statements(masked, from, to)) {
    const prelude = st.prelude.trim();
    if (!("bodyFrom" in st)) {
      if (/^@(?:import|use|forward)\b/.test(prelude)) {
        if (run.count === 0) run.first = line(st.start);
        run.last = line(st.end);
        run.count++;
      }
      continue;
    }
    flushImports();
    const isAtRule = prelude.startsWith("@");
    // @media-like at-rules and (nested-CSS/SCSS) rules can contain rules; @font-face/@keyframes steps are not listed.
    const children = NESTING_AT_RULES.test(prelude) || !isAtRule ? outlineBlocks(source, masked, st.bodyFrom, st.bodyTo, line) : [];
    out.push(node(isAtRule ? "at-rule" : "rule", clipSelector(prelude, source, st.start), line(st.start), line(st.end), children));
  }
  flushImports();
  return out;
}

export function outlineCss(source: string, scss: boolean = false): OutlineNode[] {
  const masked = maskCode(source, scss ? SCSS_MASK : CSS_MASK);
  return outlineBlocks(source, masked, 0, masked.length, lineIndex(masked));
}
