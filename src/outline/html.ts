/**
 * HTML outlines: landmark elements and anything with an id, nested by
 * containment, plus inline <script>/<style> blocks outlined as JS/CSS with
 * their real line numbers (single-file sites keep most code there).
 */
import { outlineCss } from "./css";
import { outlineJs } from "./js";
import { node, type OutlineNode } from "./types";

const LANDMARKS = new Set(["head", "body", "header", "nav", "main", "section", "article", "aside", "footer", "form", "dialog", "template", "table"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
const ID_ATTR = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const SRC_ATTR = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

interface Open {
  readonly tag: string;
  readonly line: number;
  readonly label: string | null;
  readonly children: OutlineNode[];
}

function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function shift(nodes: readonly OutlineNode[], by: number): OutlineNode[] {
  return nodes.map((n) => node(n.kind, n.name, n.start + by, n.end + by, shift(n.children, by), n.exported));
}

function attr(re: RegExp, attrs: string): string | null {
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** Outline an inline <script>/<style> body, padded so line numbers match the document. */
function embedded(source: string, tag: string, attrs: string, from: number, to: number, startLine: number): OutlineNode[] {
  if (tag === "style") return shift(outlineCss(source.slice(from, to)), startLine - 1);
  const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? "";
  if (type !== "" && !/javascript|module|babel|jsx/.test(type)) return [];
  return shift(outlineJs(source.slice(from, to)), startLine - 1);
}

function sortTree(nodes: readonly OutlineNode[]): OutlineNode[] {
  return [...nodes]
    .sort((a, b) => a.start - b.start)
    .map((n) => node(n.kind, n.name, n.start, n.end, sortTree(n.children), n.exported));
}

export function outlineHtml(source: string): OutlineNode[] {
  const starts: number[] = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") starts.push(i + 1);
  const lower = source.toLowerCase();
  const root: Open = { tag: "#root", line: 1, label: null, children: [] };
  const stack: Open[] = [root];
  let comment = source.indexOf("<!--");
  TAG.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(source)) !== null) {
    let insideComment = false;
    while (comment !== -1 && m.index > comment) {
      const end = source.indexOf("-->", comment + 4);
      const after = end === -1 ? source.length : end + 3;
      comment = end === -1 ? -1 : source.indexOf("<!--", after);
      if (m.index < after) {
        insideComment = true;
        TAG.lastIndex = after;
        break;
      }
    }
    if (insideComment) continue;
    const closing = m[1] === "/";
    const tag = (m[2] as string).toLowerCase();
    const attrs = m[3] ?? "";
    const line = lineAt(starts, m.index);
    if (!closing && (tag === "script" || tag === "style")) {
      const close = lower.indexOf(`</${tag}`, TAG.lastIndex);
      const bodyEnd = close === -1 ? source.length : close;
      const endLine = lineAt(starts, bodyEnd);
      const src = tag === "script" ? attr(SRC_ATTR, attrs) : null;
      const label = src !== null ? `<script src="${src}">` : `<${tag}>`;
      const children = src !== null ? [] : embedded(source, tag, attrs, TAG.lastIndex, bodyEnd, lineAt(starts, TAG.lastIndex));
      (stack[stack.length - 1] as Open).children.push(node("element", label, line, endLine, children));
      TAG.lastIndex = close === -1 ? source.length : close;
      while (comment !== -1 && comment < TAG.lastIndex) comment = source.indexOf("<!--", comment + 4);
      continue;
    }
    if (closing) {
      const at = stack.map((o) => o.tag).lastIndexOf(tag);
      if (at <= 0) continue;
      while (stack.length > at) {
        const open = stack.pop() as Open;
        const parent = stack[stack.length - 1] as Open;
        if (open.label !== null) parent.children.push(node("element", open.label, open.line, line, open.children));
        else parent.children.push(...open.children);
      }
      continue;
    }
    if (VOID.has(tag) || m[4] === "/") continue;
    const id = attr(ID_ATTR, attrs);
    const label = id !== null ? `<${tag}#${id}>` : LANDMARKS.has(tag) ? `<${tag}>` : null;
    stack.push({ tag, line, label, children: [] });
  }
  const lastLine = starts.length;
  while (stack.length > 1) {
    const open = stack.pop() as Open;
    const parent = stack[stack.length - 1] as Open;
    if (open.label !== null) parent.children.push(node("element", open.label, open.line, lastLine, open.children));
    else parent.children.push(...open.children);
  }
  return sortTree(root.children);
}
