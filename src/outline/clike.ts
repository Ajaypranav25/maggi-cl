/**
 * Generic outlines for other brace languages (Rust, Go, Java, C#, Kotlin,
 * Swift, C/C++, PHP, Dart, Scala): type-like declarations with their methods,
 * and keyword-introduced functions. Heuristic by design: no grammar, no deps.
 */
import { CLIKE_MASK, maskCode } from "./mask";
import { blockEnd, depthAtLineStart } from "./scan";
import { node, type OutlineNode } from "./types";

const MODIFIERS = "(?:(?:pub(?:\\([^)]*\\))?|public|private|protected|internal|static|final|abstract|sealed|open|override|virtual|async|unsafe|extern|const|inline|partial|readonly|data|export|default)\\s+)*";
const TYPE_DECL = new RegExp(`^${MODIFIERS}(class|struct|enum|interface|trait|record|object|protocol|extension|union|namespace|mod|impl(?:<[^>]*>)?)\\s+([\\w:<>, .'&]+?)\\s*(?:[:({]|where\\b|extends\\b|implements\\b|for\\b|$)`);
const FUNC_KEYWORD = new RegExp(`^${MODIFIERS}(?:fn|func|fun|function|def)\\s+(?:\\([^)]*\\)\\s*)?([\\w$]+)`);
// Java/C#/C++-style method: `ReturnType name(` inside a type body (no keyword).
const METHOD = /^(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized|native|sealed|partial|extern|unsafe|inline|constexpr)\s+)*[\w<>[\],.?*&:]+\s+(~?[\w$]+)\s*\(/;
const NOT_A_METHOD = new Set(["if", "for", "while", "switch", "catch", "return", "new", "else", "do", "try", "using", "lock", "foreach", "throw", "await", "sizeof", "typeof"]);

function declarationsAt(masked: readonly string[], depths: readonly number[], from: number, to: number, depth: number, inType: boolean): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (let li = from; li <= to; li++) {
    if (depths[li] !== depth) continue;
    const text = (masked[li] as string).trim();
    if (text === "") continue;
    const t = TYPE_DECL.exec(text);
    if (t) {
      const end = blockEnd(masked, li);
      const kind = (t[1] as string).replace(/<.*$/, "");
      out.push(node(kind, (t[2] as string).trim(), li + 1, end + 1, declarationsAt(masked, depths, li + 1, end - 1, depth + 1, true)));
      li = end;
      continue;
    }
    const keyword = FUNC_KEYWORD.exec(text);
    const guessed = keyword === null && inType ? METHOD.exec(text) : null;
    const name = (keyword ?? guessed)?.[1];
    // Only keyword-less guesses can be statements like `return x(...)`; `fn new` is a real function.
    if (name === undefined || (guessed !== null && NOT_A_METHOD.has(name))) continue;
    const end = blockEnd(masked, li);
    out.push(node(inType ? "method" : "function", `${name}()`, li + 1, end + 1));
    li = end;
  }
  return out;
}

export function outlineClike(source: string): OutlineNode[] {
  const masked = maskCode(source, CLIKE_MASK).split("\n");
  return declarationsAt(masked, depthAtLineStart(masked), 0, masked.length - 1, 0, false);
}
