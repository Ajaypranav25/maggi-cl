/** Markdown outlines: front matter and nested heading sections (fenced code is skipped). */
import { node, type OutlineNode } from "./types";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;
const MAX_HEADING = 80;

interface Heading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

function headings(lines: readonly string[], from: number): Heading[] {
  const out: Heading[] = [];
  let fence: string | null = null;
  for (let i = from; i < lines.length; i++) {
    const line = lines[i] as string;
    const f = FENCE.exec(line);
    if (f) {
      const marker = (f[1] as string)[0] as string;
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const atx = ATX.exec(line);
    if (atx) {
      out.push({ level: (atx[1] as string).length, text: (atx[2] as string).trim(), line: i });
      continue;
    }
    const prev = i > from ? (lines[i - 1] as string) : "";
    const st = SETEXT.exec(line);
    const prevIsText = prev.trim() !== "" && !ATX.test(prev) && !/^\s*([-*+]|\d+\.|>|\|)/.test(prev);
    if (st && prevIsText && !out.some((h) => h.line === i - 1)) {
      out.push({ level: (st[1] as string).startsWith("=") ? 1 : 2, text: prev.trim(), line: i - 1 });
    }
  }
  return out;
}

function lastContentLine(lines: readonly string[], from: number, to: number): number {
  let end = to;
  while (end > from && (lines[end] as string).trim() === "") end--;
  return end;
}

function nest(lines: readonly string[], hs: readonly Heading[], from: number, end: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (let k = from; k < hs.length; ) {
    const h = hs[k] as Heading;
    let next = k + 1;
    while (next < hs.length && (hs[next] as Heading).level > h.level) next++;
    const sectionEnd = next < hs.length ? (hs[next] as Heading).line - 1 : end;
    const children = nest(lines, hs.slice(0, next), k + 1, sectionEnd);
    const text = h.text.length > MAX_HEADING ? `${h.text.slice(0, MAX_HEADING - 1)}…` : h.text;
    out.push(node("heading", `${"#".repeat(h.level)} ${text}`, h.line + 1, lastContentLine(lines, h.line, sectionEnd) + 1, children));
    k = next;
  }
  return out;
}

export function outlineMarkdown(source: string): OutlineNode[] {
  const lines = source.split("\n");
  const out: OutlineNode[] = [];
  let from = 0;
  if ((lines[0] ?? "").trim() === "---") {
    const close = lines.findIndex((l, i) => i > 0 && (l.trim() === "---" || l.trim() === "..."));
    if (close > 0) {
      out.push(node("front-matter", "front matter", 1, close + 1));
      from = close + 1;
    }
  }
  return [...out, ...nest(lines, headings(lines, from), 0, lines.length - 1)];
}
