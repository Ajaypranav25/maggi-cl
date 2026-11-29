/**
 * TypeScript / JavaScript outlines: imports, functions (declarations and
 * arrow consts), classes with their members, interfaces, types, enums,
 * namespaces, exported/multi-line consts, and describe/test suites.
 */
import { JS_MASK, maskCode } from "./mask";
import { blockEnd, depthAtLineStart, matchParen } from "./scan";
import { node, type OutlineNode } from "./types";

const DECLS: ReadonlyArray<{ readonly kind: string; readonly re: RegExp }> = [
  { kind: "function", re: /^(export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)?/ },
  { kind: "class", re: /^(export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+([\w$]+)/ },
  { kind: "interface", re: /^(export\s+)?(?:declare\s+)?interface\s+([\w$]+)/ },
  { kind: "type", re: /^(export\s+)?(?:declare\s+)?type\s+([\w$]+)\s*(?:<[^=]*>)?\s*=/ },
  { kind: "enum", re: /^(export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([\w$]+)/ },
  { kind: "namespace", re: /^(export\s+)?(?:declare\s+)?(?:namespace|module)\s+([\w$.]+)\s*\{/ },
];
const VARIABLE = /^(export\s+)?(?:declare\s+)?(?:const|let|var)\s+([\w$]+)/;
const ARROW_VALUE = /=\s*(?:async\s+)?(?:<[^>]*>\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::\s*[^=]+?)?\s*=>/;
const FUNCTION_VALUE = /=\s*(?:async\s+)?function\b/;
const IMPORT = /^import\b|^export\s+(?:\*|type\s+\{|\{[^}]*\})\s*(?:as\s+[\w$]+\s+)?from\b|^export\s+\{[^}]*\}\s*;?$/;
const EXPORT_DEFAULT = /^export\s+default\b/;
const TEST_CALL = /^(describe|suite|test|it|bench)\b[\w.$]*(?:\([^)]*\))?\s*\(/;
const MEMBER = /^(?:(?:public|private|protected|static|readonly|abstract|override|declare|async|get|set|accessor)\s+)*\*?\s*(#?[\w$]+)\s*(?:<[^>]*>)?\s*\(/;
const MEMBER_ARROW = /^(?:(?:public|private|protected|static|readonly)\s+)*(#?[\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>/;
const NOT_A_MEMBER = new Set(["if", "for", "while", "switch", "catch", "return", "function", "else", "do", "try", "with", "super", "new", "throw", "typeof", "await", "yield", "case", "default", "this"]);
const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/;
const MAX_SIGNATURE = 60;

interface Ctx {
  readonly src: readonly string[];
  readonly masked: readonly string[];
  readonly depth: readonly number[];
}

/** Include the doc comment / decorators directly above a declaration. */
function leadingStart(ctx: Ctx, li: number): number {
  let s = li;
  while (s > 0) {
    const prev = (ctx.src[s - 1] as string).trim();
    if (prev.startsWith("@") || prev.startsWith("*") || prev.startsWith("/*") || prev.startsWith("//") || prev.endsWith("*/")) s--;
    else break;
  }
  return s;
}

/** `(db, q)` from the parameter list that starts at or after `col` on line `li`. */
function params(ctx: Ctx, li: number, col: number): string {
  const lineMasked = ctx.masked[li] as string;
  const open = lineMasked.indexOf("(", col);
  if (open === -1) return "";
  const close = matchParen(ctx.masked, li, open);
  if (close === null) return "(…)";
  const parts: string[] = [];
  for (let l = li; l <= close[0]; l++) {
    const from = l === li ? open + 1 : 0;
    const to = l === close[0] ? close[1] : (ctx.src[l] as string).length;
    parts.push((ctx.masked[l] as string).slice(from, to).replace(/\s+/g, " "));
  }
  const names: string[] = [];
  let depth = 0;
  let current = "";
  let prev = "";
  for (const c of parts.join(" ")) {
    if ("({[<".includes(c)) depth++;
    else if (")}]".includes(c) || (c === ">" && prev !== "=")) depth--;
    prev = c;
    if (c === "," && depth === 0) {
      names.push(current);
      current = "";
    } else current += c;
  }
  names.push(current);
  const simplified = names
    .map((p) => p.trim().replace(/^(?:(?:public|private|protected|readonly|override)\s+)+/, ""))
    .filter((p) => p !== "")
    .map((p) => (p.startsWith("{") ? "{…}" : p.startsWith("[") ? "[…]" : (/^(\.\.\.)?[\w$]+/.exec(p)?.[0] ?? p)));
  const text = `(${simplified.join(", ")})`;
  return text.length > MAX_SIGNATURE ? `${text.slice(0, MAX_SIGNATURE - 2)}…)` : text;
}

function testName(ctx: Ctx, li: number, kind: string): string {
  const m = STRING_LITERAL.exec((ctx.src[li] as string).slice((ctx.src[li] as string).indexOf("(")));
  const name = m?.[2] ?? "";
  return `${kind} "${name.length > 70 ? `${name.slice(0, 69)}…` : name}"`;
}

function classMembers(ctx: Ctx, from: number, to: number, depth: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (let li = from; li <= to; li++) {
    if (ctx.depth[li] !== depth) continue;
    const text = (ctx.masked[li] as string).trim();
    const m = MEMBER.exec(text) ?? MEMBER_ARROW.exec(text);
    const name = m?.[1];
    if (name === undefined || NOT_A_MEMBER.has(name)) continue;
    const end = blockEnd(ctx.masked, li);
    const col = (ctx.masked[li] as string).indexOf(name);
    out.push(node("method", `${name}${params(ctx, li, col + name.length)}`, leadingStart(ctx, li) + 1, end + 1));
    li = end;
  }
  return out;
}

function importsRun(ctx: Ctx, li: number): { end: number; count: number } {
  let end = blockEnd(ctx.masked, li);
  let count = 1;
  for (let next = end + 1; next < ctx.masked.length; next++) {
    const text = (ctx.masked[next] as string).trim();
    if (text === "") continue;
    if (!IMPORT.test(text)) break;
    end = blockEnd(ctx.masked, next);
    next = end;
    count++;
  }
  return { end, count };
}

function variableNode(ctx: Ctx, li: number, end: number, m: RegExpExecArray): OutlineNode {
  const name = m[2] as string;
  const exported = m[1] !== undefined;
  const statement = ctx.masked.slice(li, Math.min(end + 1, li + 3)).join(" ");
  const isFunction = ARROW_VALUE.test(statement) || FUNCTION_VALUE.test(statement);
  const col = (ctx.masked[li] as string).indexOf(name) + name.length;
  return isFunction
    ? node("function", `${name}${params(ctx, li, col)}`, leadingStart(ctx, li) + 1, end + 1, [], exported)
    : node("const", name, leadingStart(ctx, li) + 1, end + 1, [], exported);
}

/** Collapse runs of adjacent one-line, unexported consts into one entry. */
function groupConsts(nodes: readonly OutlineNode[]): OutlineNode[] {
  const out: OutlineNode[] = [];
  let run: OutlineNode[] = [];
  const flush = (): void => {
    if (run.length >= 3) {
      const names = run.map((n) => n.name);
      const shown = names.slice(0, 4).join(", ") + (names.length > 4 ? ", …" : "");
      out.push(node("consts", `${shown} (${names.length})`, (run[0] as OutlineNode).start, (run[run.length - 1] as OutlineNode).end));
    } else out.push(...run);
    run = [];
  };
  for (const n of nodes) {
    const groupable = n.kind === "const" && !n.exported && n.start === n.end;
    const adjacent = run.length > 0 && n.start - (run[run.length - 1] as OutlineNode).end <= 2;
    if (groupable && (run.length === 0 || adjacent)) run.push(n);
    else {
      flush();
      if (groupable) run.push(n);
      else out.push(n);
    }
  }
  flush();
  return out;
}

function outlineRange(ctx: Ctx, from: number, to: number, depth: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (let li = from; li <= to; li++) {
    if (ctx.depth[li] !== depth) continue;
    const text = (ctx.masked[li] as string).trim();
    if (text === "" || text.startsWith("@")) continue;
    const made = declarationAt(ctx, li, text, depth);
    if (made === null) continue;
    out.push(made);
    li = Math.max(li, made.end - 1);
  }
  return groupConsts(out);
}

function declarationAt(ctx: Ctx, li: number, text: string, depth: number): OutlineNode | null {
  if (depth === 0 && IMPORT.test(text)) {
    const run = importsRun(ctx, li);
    return node("imports", `imports (${run.count})`, li + 1, run.end + 1);
  }
  for (const d of DECLS) {
    const m = d.re.exec(text);
    if (!m) continue;
    const name = m[2] ?? "default";
    const exported = m[1] !== undefined;
    const end = blockEnd(ctx.masked, li);
    const start = leadingStart(ctx, li) + 1;
    if (d.kind === "function") {
      const col = (ctx.masked[li] as string).indexOf("function") + "function".length;
      return node("function", `${name}${params(ctx, li, col)}`, start, end + 1, [], exported);
    }
    if (d.kind === "class") return node("class", name, start, end + 1, classMembers(ctx, li + 1, end - 1, depth + 1), exported);
    if (d.kind === "namespace") return node("namespace", name, start, end + 1, outlineRange(ctx, li + 1, end - 1, depth + 1), exported);
    return node(d.kind, name, start, end + 1, [], exported);
  }
  const t = TEST_CALL.exec(text);
  if (t) {
    const kind = t[1] === "describe" || t[1] === "suite" ? "describe" : "test";
    const end = blockEnd(ctx.masked, li);
    const children = kind === "describe" ? outlineRange(ctx, li + 1, end - 1, depth + 1) : [];
    return node(kind, testName(ctx, li, kind), li + 1, end + 1, children);
  }
  const v = VARIABLE.exec(text);
  if (v) return variableNode(ctx, li, blockEnd(ctx.masked, li), v);
  if (depth === 0 && EXPORT_DEFAULT.test(text)) return node("export", "export default", li + 1, blockEnd(ctx.masked, li) + 1, [], true);
  return null;
}

export function outlineJs(source: string): OutlineNode[] {
  const masked = maskCode(source, JS_MASK).split("\n");
  const ctx: Ctx = { src: source.split("\n"), masked, depth: depthAtLineStart(masked) };
  return outlineRange(ctx, 0, masked.length - 1, 0);
}
