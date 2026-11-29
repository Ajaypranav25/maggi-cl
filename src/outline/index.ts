/** Outline dispatch by file type, plus budgeted rendering for an agent reader. */
import { readFileSync } from "node:fs";
import { estimateTokens, fmtCount, fmtTokens } from "../core/text";
import { outlineClike } from "./clike";
import { outlineCss } from "./css";
import { outlineJson, outlineYaml } from "./data";
import { outlineHtml } from "./html";
import { outlineJs } from "./js";
import { outlineMarkdown } from "./markdown";
import { outlinePython } from "./python";
import { node, type FileOutline, type Language, type OutlineNode } from "./types";

export type { FileOutline, Language, OutlineNode } from "./types";

const BY_EXTENSION: Readonly<Record<string, Language>> = {
  ts: "ts", tsx: "ts", mts: "ts", cts: "ts",
  js: "js", jsx: "js", mjs: "js", cjs: "js",
  py: "python", pyw: "python", pyi: "python",
  md: "markdown", markdown: "markdown", mdx: "markdown",
  css: "css", scss: "css", less: "css",
  json: "json", jsonc: "json", json5: "json",
  yml: "yaml", yaml: "yaml",
  html: "html", htm: "html", vue: "html", svelte: "html",
  rs: "clike", go: "clike", java: "clike", cs: "clike", kt: "clike", kts: "clike", swift: "clike",
  c: "clike", h: "clike", cc: "clike", cpp: "clike", hpp: "clike", php: "clike", dart: "clike", scala: "clike",
};
const TRUNCATED_KIND = "more";

export function extensionOf(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path);
  return m ? (m[1] as string).toLowerCase() : "";
}

export function languageOf(path: string): Language | null {
  return BY_EXTENSION[extensionOf(path)] ?? null;
}

/** Normalize newlines and strip a BOM; line numbers are what an editor shows. */
export function normalizeSource(raw: string): string {
  return raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

export function outlineSource(source: string, language: Language, extension: string = ""): OutlineNode[] {
  switch (language) {
    case "ts":
    case "js":
      return outlineJs(source);
    case "python":
      return outlinePython(source);
    case "markdown":
      return outlineMarkdown(source);
    case "css":
      return outlineCss(source, extension === "scss" || extension === "less");
    case "json":
      return outlineJson(source);
    case "yaml":
      return outlineYaml(source);
    case "html":
      return outlineHtml(source);
    case "clike":
      return outlineClike(source);
  }
}

/** Safety net: an unbalanced file must never yield a range past its last line. */
function clamp(nodes: readonly OutlineNode[], lines: number): OutlineNode[] {
  const last = Math.max(1, lines);
  return nodes.map((n) => node(n.kind, n.name, Math.min(n.start, last), Math.min(n.end, last), clamp(n.children, lines), n.exported));
}

export function outlineFile(path: string): FileOutline {
  const source = normalizeSource(readFileSync(path, "utf8"));
  const language = languageOf(path);
  const lines = source === "" ? 0 : source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
  const nodes = language === null ? [] : outlineSource(source, language, extensionOf(path));
  return { path, language, lines, tokens: estimateTokens(source), nodes: clamp(nodes, lines) };
}

/** What a node looks like in the outline. */
export function label(n: OutlineNode): string {
  const prefix = n.exported ? "export " : "";
  switch (n.kind) {
    case "imports":
    case "consts":
    case "front-matter":
    case "heading":
    case "rule":
    case "at-rule":
    case "key":
    case "element":
    case "describe":
    case "test":
    case "main":
    case "export":
    case TRUNCATED_KIND:
      return n.name;
    case "method":
      return n.name;
    default:
      return `${prefix}${n.kind} ${n.name}`;
  }
}

interface Row {
  readonly level: number;
  readonly node: OutlineNode;
}

function flatten(nodes: readonly OutlineNode[], maxDepth: number, level: number = 0): Row[] {
  if (level >= maxDepth) return [];
  return nodes.flatMap((n) => [{ level, node: n }, ...flatten(n.children, maxDepth, level + 1)]);
}

/** Fit an outline into `maxRows` rows: drop deep levels first, then truncate the tail with a summary row. */
export function fitRows(nodes: readonly OutlineNode[], maxDepth: number, maxRows: number): Row[] {
  for (let depth = Math.max(1, maxDepth); depth >= 1; depth--) {
    const rows = flatten(nodes, depth);
    if (rows.length <= maxRows) return rows;
    if (depth === 1) {
      const kept = rows.slice(0, Math.max(1, maxRows - 1));
      const rest = rows.slice(kept.length);
      const first = rest[0]?.node.start ?? 0;
      const last = rest[rest.length - 1]?.node.end ?? 0;
      return [...kept, { level: 0, node: node(TRUNCATED_KIND, `… +${fmtCount(rest.length)} more (lines ${first}–${last})`, first, last) }];
    }
  }
  return [];
}

export interface RenderOptions {
  readonly maxDepth: number;
  readonly maxRows: number;
}

export function renderOutline(o: FileOutline, opts: RenderOptions): string {
  const header = `${o.path} · ${fmtCount(o.lines)} lines · ~${fmtTokens(o.tokens)} tokens to read in full · ${o.language ?? "unknown type"}`;
  if (o.language === null) return `${header} (no outliner for this file type)`;
  if (o.nodes.length === 0) return `${header} (no structure found)`;
  const width = String(o.lines).length;
  // A lone root (a document's single `# Title`, a file's only class) is a wrapper: count depth below it.
  const loneRoot = o.nodes.length === 1 && (o.nodes[0]?.children.length ?? 0) > 0;
  const rows = fitRows(o.nodes, opts.maxDepth + (loneRoot ? 1 : 0), opts.maxRows).map(({ level, node: n }) => {
    const range = n.kind === TRUNCATED_KIND ? "".padEnd(width * 2 + 1) : `${String(n.start).padStart(width)}–${String(n.end).padEnd(width)}`;
    return `  ${range}  ${"  ".repeat(level)}${label(n)}`;
  });
  return [header, ...rows].join("\n");
}
