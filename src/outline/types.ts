/**
 * CONTRACT — structural outlines of source files: what is where, with exact
 * 1-based inclusive line ranges, so an agent can Read just the part it needs.
 */

export type Language = "ts" | "js" | "python" | "markdown" | "css" | "json" | "yaml" | "html" | "clike";

export interface OutlineNode {
  /** function, class, method, interface, type, enum, const, imports, describe, test, heading, rule, key, element, … */
  readonly kind: string;
  /** Display name, e.g. `findFixes(db, q)`, `## Install`, `.card:hover`, `scripts`. */
  readonly name: string;
  /** First line (1-based, inclusive). */
  readonly start: number;
  /** Last line (1-based, inclusive). */
  readonly end: number;
  readonly exported: boolean;
  readonly children: readonly OutlineNode[];
}

export interface FileOutline {
  readonly path: string;
  readonly language: Language | null;
  readonly lines: number;
  /** Estimated tokens to Read the whole file (so the reader can decide whether to). */
  readonly tokens: number;
  readonly nodes: readonly OutlineNode[];
}

export function node(
  kind: string,
  name: string,
  start: number,
  end: number,
  children: readonly OutlineNode[] = [],
  exported: boolean = false,
): OutlineNode {
  return { kind, name, start, end: Math.max(start, end), exported, children };
}
