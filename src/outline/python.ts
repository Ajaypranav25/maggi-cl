/**
 * Python outlines from indentation: imports, classes, functions (with
 * decorators and docstring-bearing bodies), nested defs, and the __main__ guard.
 */
import { node, type OutlineNode } from "./types";

const DEF = /^(async\s+def|def|class)\s+([A-Za-z_]\w*)/;
const IMPORT = /^(?:import|from)\s+\S/;
const MAIN_GUARD = /^if\s+__name__\s*==\s*["']__main__["']\s*:/;
const MAX_SIGNATURE = 60;

export interface PythonMask {
  readonly text: string;
  /** 0-based lines that begin inside a multi-line string: never statement starts. */
  readonly insideString: ReadonlySet<number>;
}

/** Blank out strings (incl. triple-quoted, prefixed) and comments; keeps line breaks. */
export function maskPython(source: string): PythonMask {
  const out: string[] = [];
  const insideString = new Set<number>();
  const s = source;
  let line = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i] as string;
    if (c === "#") {
      while (i < s.length && s[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = s.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      out.push(q);
      i += q.length;
      while (i < s.length) {
        if (s[i] === "\\") {
          const escapedNewline = s[i + 1] === "\n";
          out.push(" ", escapedNewline ? "\n" : " ");
          if (escapedNewline) insideString.add(++line);
          i += 2;
          continue;
        }
        if (s.startsWith(q, i)) {
          out.push(q);
          i += q.length;
          break;
        }
        if (!triple && s[i] === "\n") break;
        if (s[i] === "\n") insideString.add(++line);
        out.push(s[i] === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }
    if (c === "\n") line++;
    out.push(c);
    i++;
  }
  return { text: out.join(""), insideString };
}

interface Line {
  readonly indent: number;
  readonly text: string;
  /** A statement starts here (not blank, not inside brackets, not a backslash continuation). */
  readonly starts: boolean;
}

function analyze(masked: readonly string[], insideString: ReadonlySet<number>): Line[] {
  const out: Line[] = [];
  let depth = 0;
  let continued = false;
  for (let li = 0; li < masked.length; li++) {
    const text = (masked[li] as string).trimEnd();
    const trimmed = text.trim();
    // Python forbids inconsistent tab/space mixing, so counting characters orders blocks correctly.
    const starts = trimmed !== "" && depth === 0 && !continued && !insideString.has(li);
    out.push({ indent: text.length - text.trimStart().length, text: trimmed, starts });
    for (const c of trimmed) {
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    }
    continued = trimmed.endsWith("\\");
  }
  return out;
}

/** Last line of the block opened by the statement at `li` (by indentation). */
function blockEnd(lines: readonly Line[], li: number): number {
  const base = (lines[li] as Line).indent;
  let last = li;
  for (let k = li + 1; k < lines.length; k++) {
    const l = lines[k] as Line;
    if (l.text === "") continue;
    if (l.starts && l.indent <= base) break;
    last = k;
  }
  return last;
}

function signature(src: readonly string[], li: number, kind: string): string {
  if (kind === "class") return "";
  const text = src.slice(li, li + 6).join(" ");
  const open = text.indexOf("(");
  if (open === -1) return "()";
  let depth = 0;
  let close = open;
  for (let k = open; k < text.length; k++) {
    if (text[k] === "(") depth++;
    else if (text[k] === ")" && --depth === 0) {
      close = k;
      break;
    }
  }
  const names = text
    .slice(open + 1, close)
    .split(",")
    .map((p) => p.trim().replace(/[:=].*$/s, "").trim())
    .filter((p) => p !== "" && p !== "self" && p !== "cls");
  const sig = `(${names.join(", ")})`;
  return sig.length > MAX_SIGNATURE ? `${sig.slice(0, MAX_SIGNATURE - 2)}…)` : sig;
}

function decoratedStart(lines: readonly Line[], li: number): number {
  let s = li;
  while (s > 0 && (lines[s - 1] as Line).text.startsWith("@")) s--;
  return s;
}

/**
 * Outline the statements of one block. `indent` is the block's statement
 * indentation (null: take it from the first statement); `parent` is the
 * enclosing definition kind, so functions inside a class become methods.
 */
function outlineBlock(
  src: readonly string[],
  lines: readonly Line[],
  from: number,
  to: number,
  indent: number | null,
  parent: "module" | "class" | "function",
): OutlineNode[] {
  const out: OutlineNode[] = [];
  let childIndent = indent;
  for (let li = from; li <= to; li++) {
    const l = lines[li] as Line;
    if (!l.starts || l.text.startsWith("@")) continue;
    if (childIndent === null) childIndent = l.indent;
    if (l.indent !== childIndent) continue;
    const def = DEF.exec(l.text);
    if (def) {
      const isClass = def[1] === "class";
      const end = blockEnd(lines, li);
      const children = outlineBlock(src, lines, li + 1, end, null, isClass ? "class" : "function");
      // Python has no export keyword: kinds read as Python ("def", "class"), nothing is marked exported.
      const kind = isClass ? "class" : parent === "class" ? "method" : "def";
      const name = `${def[2]}${signature(src, li, isClass ? "class" : "function")}`;
      out.push(node(kind, name, decoratedStart(lines, li) + 1, end + 1, children));
      li = end;
      continue;
    }
    if (parent === "module" && IMPORT.test(l.text)) {
      let end = blockEnd(lines, li);
      let count = 1;
      for (let k = end + 1; k <= to; k++) {
        const n = lines[k] as Line;
        if (n.text === "") continue;
        if (!n.starts || n.indent !== 0 || !IMPORT.test(n.text)) break;
        end = blockEnd(lines, k);
        k = end;
        count++;
      }
      out.push(node("imports", `imports (${count})`, li + 1, end + 1));
      li = end;
      continue;
    }
    // The guard's "__main__" is a string, blanked in the mask: match the original line.
    if (parent === "module" && MAIN_GUARD.test((src[li] as string).trim())) {
      const end = blockEnd(lines, li);
      out.push(node("main", 'if __name__ == "__main__"', li + 1, end + 1));
      li = end;
    }
  }
  return out;
}

export function outlinePython(source: string): OutlineNode[] {
  const src = source.split("\n");
  const mask = maskPython(source);
  const lines = analyze(mask.text.split("\n"), mask.insideString);
  return outlineBlock(src, lines, 0, lines.length - 1, 0, "module");
}
