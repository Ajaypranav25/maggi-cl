/**
 * A masking lexer for brace-structured languages: string, comment, regex and
 * template-literal *contents* become spaces, so structural scanning only ever
 * sees real code. Length and line breaks are preserved exactly, so a column in
 * the mask is the same column in the source. `${…}` inside templates stays code.
 */

export interface MaskOptions {
  /** `// …` comments (JS/TS/C-like/CSS-in-practice: off for CSS). */
  readonly lineComments: boolean;
  /** Backtick template literals with `${…}` holes (JS/TS). */
  readonly templates: boolean;
  /** Regex literals (JS/TS), detected from the preceding token. */
  readonly regex: boolean;
  /** Only mask `'x'`-style char literals; a lone `'` (Rust lifetime) stays code. */
  readonly charLiterals: boolean;
}

export const JS_MASK: MaskOptions = { lineComments: true, templates: true, regex: true, charLiterals: false };
export const CSS_MASK: MaskOptions = { lineComments: false, templates: false, regex: false, charLiterals: false };
export const CLIKE_MASK: MaskOptions = { lineComments: true, templates: false, regex: false, charLiterals: true };

/**
 * After one of these code characters a `/` starts a regex, not a division.
 * Not `<`: in JSX `</tag>` closes an element.
 */
const REGEX_AFTER_CHAR = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", ">", "~", "^"]);
const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await", "instanceof"]);
const CHAR_LITERAL = /^'(?:\\.[^'\n]{0,8}|[^\\'\n])'/;

function blank(ch: string): string {
  return ch === "\n" || ch === "\r" ? ch : " ";
}

class Masker {
  private readonly out: string[] = [];
  private i = 0;
  /** Brace depth inside each open `${…}` hole (top = innermost). */
  private readonly holes: number[] = [];
  private lastChar = "";
  private lastWord = "";

  constructor(
    private readonly src: string,
    private readonly opts: MaskOptions,
  ) {}

  run(): string {
    while (this.i < this.src.length) this.step();
    return this.out.join("");
  }

  private emitCode(ch: string): void {
    this.out.push(ch);
    this.i++;
    if (/\s/.test(ch)) return;
    if (/[\w$]/.test(ch)) this.lastWord = this.lastChar !== "" && /[\w$]/.test(this.lastChar) ? this.lastWord + ch : ch;
    else this.lastWord = "";
    this.lastChar = ch;
  }

  private maskUntil(end: number): void {
    for (; this.i < end && this.i < this.src.length; this.i++) this.out.push(blank(this.src[this.i] as string));
  }

  private step(): void {
    const s = this.src;
    const ch = s[this.i] as string;
    const next = s[this.i + 1] ?? "";
    if (ch === "/" && next === "*") return this.maskUntil(this.blockCommentEnd());
    if (ch === "/" && next === "/" && this.opts.lineComments) return this.maskUntil(this.lineEnd(this.i));
    if (ch === '"') return this.quoted('"');
    if (ch === "'") {
      if (!this.opts.charLiterals) return this.quoted("'");
      const lit = CHAR_LITERAL.exec(s.slice(this.i, this.i + 14));
      if (lit) return this.maskLiteral(lit[0].length);
      return this.emitCode(ch);
    }
    if (ch === "`" && this.opts.templates) return this.template();
    if (ch === "/" && this.opts.regex && this.regexAllowed()) return this.regexLiteral();
    const top = this.holes.length - 1;
    if (top >= 0) {
      const depth = this.holes[top] ?? 0;
      if (ch === "{") this.holes[top] = depth + 1;
      else if (ch === "}") {
        if (depth === 0) {
          this.holes.pop();
          this.out.push(" ");
          this.i++;
          return this.template(true);
        }
        this.holes[top] = depth - 1;
      }
    }
    this.emitCode(ch);
  }

  /** Keep the quote characters, blank the contents (strings end at a raw newline too). */
  private quoted(q: string): void {
    const s = this.src;
    this.out.push(q);
    this.i++;
    while (this.i < s.length) {
      const c = s[this.i] as string;
      if (c === "\\") {
        this.out.push(" ");
        this.i++;
        if (this.i < s.length) this.out.push(blank(s[this.i] as string));
        this.i++;
        continue;
      }
      if (c === "\n") return;
      if (c === q) {
        this.out.push(q);
        this.i++;
        this.lastChar = q;
        this.lastWord = "";
        return;
      }
      this.out.push(blank(c));
      this.i++;
    }
  }

  private maskLiteral(len: number): void {
    this.out.push("'");
    for (let k = 1; k < len - 1; k++) this.out.push(" ");
    this.out.push("'");
    this.i += len;
    this.lastChar = "'";
  }

  /** Blank template text until the closing backtick or a `${` hole (which re-enters code). */
  private template(resumed = false): void {
    const s = this.src;
    if (!resumed) {
      this.out.push("`");
      this.i++;
    }
    while (this.i < s.length) {
      const c = s[this.i] as string;
      if (c === "\\") {
        this.out.push(" ");
        this.i++;
        if (this.i < s.length) this.out.push(blank(s[this.i] as string));
        this.i++;
        continue;
      }
      if (c === "`") {
        this.out.push("`");
        this.i++;
        this.lastChar = "`";
        this.lastWord = "";
        return;
      }
      if (c === "$" && s[this.i + 1] === "{") {
        this.out.push("  ");
        this.i += 2;
        this.holes.push(0);
        this.lastChar = "(";
        return;
      }
      this.out.push(blank(c));
      this.i++;
    }
  }

  private regexAllowed(): boolean {
    const next = this.src[this.i + 1];
    // `//` and `/*` are comments; `/>` closes a JSX element (`{x} />`), never a regex in practice.
    if (next === "/" || next === "*" || next === ">") return false;
    if (this.lastChar === "") return true;
    if (/[\w$]/.test(this.lastChar)) return REGEX_AFTER_WORD.has(this.lastWord);
    return REGEX_AFTER_CHAR.has(this.lastChar);
  }

  private regexLiteral(): void {
    const s = this.src;
    let j = this.i + 1;
    let inClass = false;
    for (; j < s.length; j++) {
      const c = s[j] as string;
      if (c === "\n") return this.emitCode("/");
      if (c === "\\") {
        j++;
        continue;
      }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
    }
    if (j >= s.length) return this.emitCode("/");
    this.out.push("/");
    this.i++;
    this.maskUntil(j);
    this.out.push("/");
    this.i = j + 1;
    while (this.i < s.length && /[a-z]/i.test(s[this.i] as string)) this.emitCode(s[this.i] as string);
    this.lastChar = "/";
    this.lastWord = "";
  }

  private blockCommentEnd(): number {
    const end = this.src.indexOf("*/", this.i + 2);
    return end === -1 ? this.src.length : end + 2;
  }

  private lineEnd(from: number): number {
    const nl = this.src.indexOf("\n", from);
    return nl === -1 ? this.src.length : nl;
  }
}

/** Mask string/comment/regex/template contents; output has identical length and line breaks. */
export function maskCode(source: string, opts: MaskOptions): string {
  return new Masker(source, opts).run();
}
