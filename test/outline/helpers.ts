import type { OutlineNode } from "../../src/outline/types";

/** 1-based line number of the first line containing `needle` (throws if absent). */
export function lineOf(source: string, needle: string, from: number = 1): number {
  const lines = source.split("\n");
  for (let i = from - 1; i < lines.length; i++) if ((lines[i] as string).includes(needle)) return i + 1;
  throw new Error(`fixture has no line containing ${JSON.stringify(needle)}`);
}

/** Compact `kind name start-end` rows (children indented) for readable assertions. */
export function rows(nodes: readonly OutlineNode[], depth: number = 0): string[] {
  return nodes.flatMap((n) => [`${"  ".repeat(depth)}${n.kind} ${n.name} ${n.start}-${n.end}${n.exported ? " exported" : ""}`, ...rows(n.children, depth + 1)]);
}
