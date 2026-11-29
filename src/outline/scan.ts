/**
 * Structure from masked code (see mask.ts): brace depth per line, and where a
 * declaration that starts on a given line ends. Line indices here are 0-based.
 */

/** A line ending like this continues the statement on the next line. */
const CONTINUES_AFTER = /(?:=>|[=,(\[{|&+\-*\/?:.]|\b(?:extends|implements|as|satisfies|in|of|from))\s*$/;
/** A next line starting like this continues the previous statement. */
const CONTINUES_BEFORE = /^\s*(?:=>|[.?:|&+*\/=,{)\]]|\b(?:extends|implements|as|satisfies)\b)/;
const MAX_SCAN_LINES = 20_000;

/** Brace depth at the start of each line. */
export function depthAtLineStart(masked: readonly string[]): number[] {
  const out: number[] = [];
  let depth = 0;
  for (const line of masked) {
    out.push(depth);
    for (const c of line) {
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
    }
  }
  return out;
}

function nextNonBlank(masked: readonly string[], from: number): number {
  for (let i = from; i < masked.length; i++) if ((masked[i] as string).trim() !== "") return i;
  return -1;
}

/** For bodiless statements without a semicolon (ASI style): does the statement end on line `li`? */
function statementEndsAt(masked: readonly string[], li: number): boolean {
  const line = masked[li] as string;
  if (line.trim() === "" || CONTINUES_AFTER.test(line)) return false;
  const next = nextNonBlank(masked, li + 1);
  return next === -1 || !CONTINUES_BEFORE.test(masked[next] as string);
}

function firstCodeColumn(line: string): number {
  const m = /\S/.exec(line);
  return m ? m.index : 0;
}

/**
 * Last line of the declaration starting on line `start`: where its body's
 * closing brace is, or where a bodiless statement ends (`;`, ASI, or the
 * enclosing block closing). A body is the first `{` outside parens/brackets,
 * so `f(a: { x: number }): R {` opens its body at the last brace.
 */
export function blockEnd(masked: readonly string[], start: number): number {
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let body = false;
  const limit = Math.min(masked.length, start + MAX_SCAN_LINES);
  for (let li = start; li < limit; li++) {
    const line = masked[li] as string;
    for (let k = 0; k < line.length; k++) {
      const c = line[k];
      if (c === "(") paren++;
      else if (c === ")") paren--;
      else if (c === "[") bracket++;
      else if (c === "]") bracket--;
      else if (c === "{") {
        if (!body && paren <= 0 && bracket <= 0 && brace === 0) body = true;
        brace++;
      } else if (c === "}") {
        brace--;
        if (brace < 0) return Math.max(start, k <= firstCodeColumn(line) ? li - 1 : li);
        if (body && brace === 0) return li;
      } else if (c === ";" && !body && paren <= 0 && bracket <= 0 && brace === 0) {
        return li;
      }
    }
    if (!body && paren <= 0 && bracket <= 0 && brace <= 0 && statementEndsAt(masked, li)) return li;
  }
  return Math.max(start, limit - 1);
}

/** Matching `)` for the `(` at (line, col); returns [line, col] or null. */
export function matchParen(masked: readonly string[], line: number, col: number): readonly [number, number] | null {
  let depth = 0;
  for (let li = line; li < masked.length && li < line + 200; li++) {
    const text = masked[li] as string;
    for (let k = li === line ? col : 0; k < text.length; k++) {
      if (text[k] === "(") depth++;
      else if (text[k] === ")") {
        depth--;
        if (depth === 0) return [li, k];
      }
    }
  }
  return null;
}
