/** Data-file outlines: JSON/JSONC and YAML keys with line ranges (one nested level). */
import { maskCode, type MaskOptions } from "./mask";
import { node, type OutlineNode } from "./types";

const JSONC_MASK: MaskOptions = { lineComments: true, templates: false, regex: false, charLiterals: false };
const MAX_CHILDREN = 40;
const MAX_KEY = 60;

interface Key {
  readonly name: string;
  readonly line: number;
  readonly depth: number;
  /** Line where the key's value ends (its closing bracket for objects/arrays). */
  end: number;
}

function clipKey(k: string): string {
  return k.length > MAX_KEY ? `${k.slice(0, MAX_KEY - 1)}…` : k;
}

/**
 * Keys of objects at depth 1 and 2 (depth = enclosing `{`/`[` count) with the
 * line where each value ends: a container value ends at its closing bracket,
 * a scalar where it is written.
 */
function jsonKeys(source: string): Key[] {
  const masked = maskCode(source, JSONC_MASK);
  const keys: Key[] = [];
  const containers: Array<Key | null> = [];
  let pending: Key | null = null;
  let line = 1;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i] as string;
    if (c === "\n") line++;
    else if (c === "{" || c === "[") {
      containers.push(pending);
      pending = null;
    } else if (c === "}" || c === "]") {
      const owner = containers.pop();
      if (owner !== undefined && owner !== null) owner.end = line;
    } else if (c === '"') {
      const close = masked.indexOf('"', i + 1);
      if (close === -1) break;
      let k = close + 1;
      while (k < masked.length && /\s/.test(masked[k] as string)) k++;
      const depth = containers.length;
      if (masked[k] === ":") {
        const key: Key = { name: source.slice(i + 1, close), line, depth, end: line };
        if (depth === 1 || depth === 2) keys.push(key);
        pending = key;
      } else if (pending !== null) {
        pending.end = line;
        pending = null;
      }
      i = close;
    } else if (pending !== null && /[-\d.tfn]/.test(c)) {
      pending.end = line;
      pending = null;
    }
  }
  return keys;
}

export function outlineJson(source: string): OutlineNode[] {
  const keys = jsonKeys(source);
  return keys
    .filter((k) => k.depth === 1)
    .map((parent) => {
      const children = keys
        .filter((k) => k.depth === 2 && k.line > parent.line && k.line <= parent.end)
        .slice(0, MAX_CHILDREN)
        .map((k) => node("key", clipKey(k.name), k.line, k.end));
      return node("key", clipKey(parent.name), parent.line, parent.end, children);
    });
}

const YAML_KEY = /^([A-Za-z0-9_$"'][^:#]*?)\s*:(?:\s|$)/;

function yamlBlocks(lines: readonly string[], from: number, to: number, indent: number): OutlineNode[] {
  const starts: Array<{ name: string; line: number }> = [];
  for (let i = from; i <= to; i++) {
    const raw = lines[i] as string;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    const lead = raw.length - raw.trimStart().length;
    if (lead !== indent) continue;
    const m = YAML_KEY.exec(raw.slice(lead));
    if (m) starts.push({ name: (m[1] as string).replace(/^["']|["']$/g, ""), line: i });
  }
  return starts.map((s, idx) => {
    let end = idx + 1 < starts.length ? (starts[idx + 1] as { line: number }).line - 1 : to;
    while (end > s.line && ((lines[end] as string).trim() === "" || (lines[end] as string).trimStart().startsWith("#"))) end--;
    return node("key", clipKey(s.name), s.line + 1, end + 1);
  });
}

function firstChildIndent(lines: readonly string[], from: number, to: number): number | null {
  for (let i = from; i <= to; i++) {
    const raw = lines[i] as string;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    const lead = raw.length - raw.trimStart().length;
    return lead > 0 && YAML_KEY.test(raw.slice(lead)) ? lead : null;
  }
  return null;
}

export function outlineYaml(source: string): OutlineNode[] {
  const lines = source.split("\n");
  const out: OutlineNode[] = [];
  let docStart = 0;
  for (let i = 0; i <= lines.length; i++) {
    const boundary = i === lines.length || (lines[i] as string).trim() === "---";
    if (!boundary) continue;
    for (const top of yamlBlocks(lines, docStart, i - 1, 0)) {
      const childIndent = firstChildIndent(lines, top.start, top.end - 1);
      const children = childIndent === null ? [] : yamlBlocks(lines, top.start, top.end - 1, childIndent).slice(0, MAX_CHILDREN);
      out.push(node(top.kind, top.name, top.start, top.end, children));
    }
    docStart = i + 1;
  }
  return out;
}
