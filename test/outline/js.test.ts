import { describe, expect, test } from "bun:test";
import { outlineJs } from "../../src/outline/js";
import { CLIKE_MASK, JS_MASK, maskCode } from "../../src/outline/mask";
import { blockEnd } from "../../src/outline/scan";
import { lineOf, rows } from "./helpers";

const TS = `/** Module doc */
import { a } from "./a";
import type {
  B,
} from "./b";

export const VERSION = "1.0";
const A = 1;
const B = 2;
const C = 3;

/** Adds. */
export function add(x: number, y: number = 2): number {
  const s = "}{"; // braces in strings and comments }
  return x + y;
}

export const arrow = async (a: { k: string }, cb: (e: Error) => void): Promise<void> => {
  await cb(new Error(\`x \${a.k} } \${\`nested \${a.k}\`}\`));
};

export function multi(
  opts: { deep: { x: number } },
  [first]: number[],
): void {
  const re = /\\}+/g;
  void re;
}

export type Union =
  | "a"
  | "b";

export interface Shape {
  area(): number;
}

@decorator()
export class Circle implements Shape {
  private readonly r: number;
  constructor(private readonly radius: number) {
    this.r = radius;
  }
  area(): number {
    return /\\}/.test("x") ? 1 : Math.PI * this.r ** 2;
  }
  get diameter(): number { return this.r * 2; }
}

export enum Color { Red, Green }

describe("math", () => {
  test("adds", () => {
    expect(add(1, 2)).toBe(3);
  });
  test.skipIf(false)("skips nothing", () => {});
});
`;

describe("maskCode", () => {
  test("blanks strings, comments, regexes and template text but keeps code and length", () => {
    const src = 'const s = "a{b"; // }\nconst r = /[}]/g; const t = `x${y}z`;';
    const masked = maskCode(src, JS_MASK);
    expect(masked.length).toBe(src.length);
    expect(masked).not.toContain("a{b");
    expect(masked).toContain("const s =");
    expect(masked).not.toMatch(/\/\/ \}/);
    expect(masked).toContain("y");
    expect(masked.split("{").length).toBe(1);
  });
  test("JSX self-closing and closing tags are not regex literals", () => {
    const jsx = "const el = <Creature fallback={<Quadruped seed={i + 1} />} />;\nconst x = <p>{a}</p>;";
    const masked = maskCode(jsx, JS_MASK);
    expect(masked.split("{").length).toBe(jsx.split("{").length);
    expect(masked.split("}").length).toBe(jsx.split("}").length);
  });
  test("division is not a regex", () => {
    expect(maskCode("const x = a / b / c;", JS_MASK)).toBe("const x = a / b / c;");
  });
  test("Rust lifetimes stay code while char literals are masked", () => {
    expect(maskCode("fn f<'a>(x: &'a str) { let c = '{'; }", CLIKE_MASK)).toBe("fn f<'a>(x: &'a str) { let c = ' '; }");
  });
});

describe("blockEnd", () => {
  test("ASI statements end at their line unless the next line continues them", () => {
    const lines = ["type A = string", "type B =", "  | 1", "  | 2", "const c = 1"];
    expect(blockEnd(lines, 0)).toBe(0);
    expect(blockEnd(lines, 1)).toBe(3);
  });
});

describe("outlineJs", () => {
  const nodes = outlineJs(TS);
  const at = (needle: string): number => lineOf(TS, needle);
  test("finds every top-level declaration with exact ranges", () => {
    expect(rows(nodes)).toEqual([
      `imports imports (2) ${at("import { a }")}-${at('} from "./b"')}`,
      `const VERSION ${at("export const VERSION")}-${at("export const VERSION")} exported`,
      `consts A, B, C (3) ${at("const A = 1")}-${at("const C = 3")}`,
      `function add(x, y) ${at("/** Adds. */")}-${at("return x + y") + 1} exported`,
      `function arrow(a, cb) ${at("export const arrow")}-${at("await cb") + 1} exported`,
      `function multi(opts, […]) ${at("export function multi")}-${at("void re;") + 1} exported`,
      `type Union ${at("export type Union")}-${at('| "b";')} exported`,
      `interface Shape ${at("export interface Shape")}-${at("area(): number;") + 1} exported`,
      `class Circle ${at("@decorator()")}-${at("get diameter") + 1} exported`,
      `  method constructor(radius) ${at("constructor(")}-${at("this.r = radius") + 1}`,
      `  method area() ${at("  area(): number {")}-${at("Math.PI") + 1}`,
      `  method diameter() ${at("get diameter")}-${at("get diameter")}`,
      `enum Color ${at("export enum Color")}-${at("export enum Color")} exported`,
      `describe describe "math" ${at('describe("math"')}-${at("skipIf") + 1}`,
      `  test test "adds" ${at('test("adds"')}-${at("toBe(3)") + 1}`,
      `  test test "skips nothing" ${at("skipIf")}-${at("skipIf")}`,
    ]);
  });
  test("handles an empty file and a file of comments", () => {
    expect(outlineJs("")).toEqual([]);
    expect(outlineJs("// only a comment\n/* and another */\n")).toEqual([]);
  });
  test("export default forms", () => {
    expect(rows(outlineJs("export default function () {\n  return 1;\n}\n"))).toEqual(["function default() 1-3 exported"]);
    expect(rows(outlineJs("export default {\n  a: 1,\n};\n"))).toEqual(["export export default 1-3 exported"]);
  });
});
