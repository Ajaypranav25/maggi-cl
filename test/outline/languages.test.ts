import { describe, expect, test } from "bun:test";
import { outlineClike } from "../../src/outline/clike";
import { outlineCss } from "../../src/outline/css";
import { outlineJson, outlineYaml } from "../../src/outline/data";
import { outlineHtml } from "../../src/outline/html";
import { outlineMarkdown } from "../../src/outline/markdown";
import { outlinePython } from "../../src/outline/python";
import { lineOf, rows } from "./helpers";

describe("python", () => {
  const PY = `"""Module doc with a fake def inside:
def not_real():
    pass
"""
import os
from pathlib import (
    Path,
)

CONSTANT = 1


@dataclass
class Site:
    """Docstring."""

    def render(self, page: str, *, fast: bool = False) -> str:
        def helper(x):
            return x
        return helper(page)

    async def _load(self):
        text = '''
def also_not_real():
'''
        return text


def build(args):
    return Site()


if __name__ == "__main__":
    build([])
`;
  const at = (s: string): number => lineOf(PY, s);
  test("imports, decorated classes, methods, nested defs, triple-quoted strings, main guard", () => {
    expect(rows(outlinePython(PY))).toEqual([
      `imports imports (2) ${at("import os")}-${at("    Path,") + 1}`,
      `class Site ${at("@dataclass")}-${at("        return text")}`,
      `  method render(page, *, fast) ${at("def render")}-${at("return helper(page)")}`,
      `    def helper(x) ${at("def helper")}-${at("return x")}`,
      `  method _load() ${at("async def _load")}-${at("        return text")}`,
      `def build(args) ${at("def build")}-${at("return Site()")}`,
      `main if __name__ == "__main__" ${at("if __name__")}-${at("build([])")}`,
    ]);
  });
});

describe("markdown", () => {
  const MD = `---
title: x
---
# Title

intro

## Install

\`\`\`sh
# not a heading
\`\`\`

### Windows

text

Setext Section
--------------

last
`;
  const at = (s: string): number => lineOf(MD, s);
  test("front matter and nested sections, skipping fenced code; setext headings", () => {
    expect(rows(outlineMarkdown(MD))).toEqual([
      "front-matter front matter 1-3",
      `heading # Title ${at("# Title")}-${at("last")}`,
      `  heading ## Install ${at("## Install")}-${at("text")}`,
      `    heading ### Windows ${at("### Windows")}-${at("text")}`,
      `  heading ## Setext Section ${at("Setext Section")}-${at("last")}`,
    ]);
  });
});

describe("css", () => {
  const CSS = `@import url("a.css");
@import "b.css";
/* a comment with { braces } */
:root { --x: 1; }

.card,
.card:hover {
  content: "}";
}

@media (max-width: 600px) {
  .card { padding: 0; }
  nav a { display: block; }
}

@keyframes spin { from { transform: none; } to { transform: rotate(1turn); } }
`;
  const at = (s: string): number => lineOf(CSS, s);
  test("import runs, rules, media children, keyframes without steps", () => {
    expect(rows(outlineCss(CSS))).toEqual([
      "imports @import (2) 1-2",
      `rule :root ${at(":root")}-${at(":root")}`,
      `rule .card, .card:hover ${at(".card,")}-${at('content: "}"') + 1}`,
      `at-rule @media (max-width: 600px) ${at("@media")}-${at("nav a") + 1}`,
      `  rule .card ${at(".card { padding")}-${at(".card { padding")}`,
      `  rule nav a ${at("nav a")}-${at("nav a")}`,
      `at-rule @keyframes spin ${at("@keyframes")}-${at("@keyframes")}`,
    ]);
  });
  test("scss nesting and // comments", () => {
    const scss = "// top { comment\n.a {\n  color: red;\n  &:hover { color: blue; }\n}\n";
    expect(rows(outlineCss(scss, true))).toEqual(["rule .a 2-5", "  rule &:hover 4-4"]);
  });
});

describe("json and yaml", () => {
  test("json keys with one nested level; jsonc comments ignored", () => {
    const json = `{
  // comment with "fake": key
  "name": "x",
  "scripts": {
    "test": "bun test",
    "build": "bun build"
  },
  "files": ["a", "b"]
}
`;
    expect(rows(outlineJson(json))).toEqual([
      "key name 3-3",
      "key scripts 4-7",
      "  key test 5-5",
      "  key build 6-6",
      "key files 8-8",
    ]);
  });
  test("yaml top-level keys with children; block scalars and comments are not keys", () => {
    const yaml = `name: CI
on:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu
    steps:
      - run: |
          echo "fake: key"
  lint:
    runs-on: ubuntu
# trailing comment
`;
    expect(rows(outlineYaml(yaml))).toEqual([
      "key name 1-1",
      "key on 2-4",
      "  key push 3-4",
      "key jobs 5-12",
      "  key test 6-10",
      "  key lint 11-12",
    ]);
  });
});

describe("html", () => {
  const HTML = `<!doctype html>
<html>
<head>
<style>
body { margin: 0; }
.x { color: red; }
</style>
</head>
<body>
<!-- <section id="ghost"></section> -->
<header><h1>Hi</h1></header>
<main>
  <section id="one">
    <p>unclosed paragraph
    <div class="plain"><div id="deep">x</div></div>
  </section>
</main>
<script src="lib.js"></script>
<script type="application/json">{"a": 1}</script>
<script>
function boot() {
  return 1;
}
</script>
</body>
</html>
`;
  const at = (s: string): number => lineOf(HTML, s);
  test("landmarks and ids nest by containment; inline style/script are outlined in place", () => {
    expect(rows(outlineHtml(HTML))).toEqual([
      `element <head> ${at("<head>")}-${at("</head>")}`,
      `  element <style> ${at("<style>")}-${at("</style>")}`,
      `    rule body ${at("body {")}-${at("body {")}`,
      `    rule .x ${at(".x {")}-${at(".x {")}`,
      `element <body> ${at("<body>")}-${at("</body>")}`,
      `  element <header> ${at("<header>")}-${at("<header>")}`,
      `  element <main> ${at("<main>")}-${at("</main>")}`,
      `    element <section#one> ${at('<section id="one">')}-${lineOf(HTML, "</section>", at('<section id="one">'))}`,
      `      element <div#deep> ${at('id="deep"')}-${at('id="deep"')}`,
      `  element <script src="lib.js"> ${at("lib.js")}-${at("lib.js")}`,
      `  element <script> ${at('type="application/json"')}-${at('type="application/json"')}`,
      `  element <script> ${at("<script>")}-${lineOf(HTML, "</script>", at("<script>"))}`,
      `    function boot() ${at("function boot")}-${at("return 1;") + 1}`,
    ]);
  });
});

describe("other brace languages", () => {
  test("rust: struct, impl with methods, functions; lifetimes do not confuse braces", () => {
    const rs = `pub struct Parser<'a> {
    src: &'a str,
}

impl<'a> Parser<'a> {
    pub fn new(src: &'a str) -> Self {
        Self { src }
    }
    fn peek(&self) -> char { '{' }
}

pub fn parse(s: &str) -> usize {
    s.len()
}
`;
    expect(rows(outlineClike(rs))).toEqual([
      "struct Parser<'a> 1-3",
      "impl Parser<'a> 5-10",
      "  method new() 6-8",
      "  method peek() 9-9",
      "function parse() 12-14",
    ]);
  });
  test("go and java", () => {
    const go = "package main\n\ntype Server struct {\n\tport int\n}\n\nfunc (s *Server) Start() error {\n\treturn nil\n}\n";
    expect(rows(outlineClike(go))).toEqual(["function Start() 7-9"]);
    const java = "public class App {\n  private int n;\n  public static void main(String[] args) {\n    run();\n  }\n}\n";
    expect(rows(outlineClike(java))).toEqual(["class App 1-6", "  method main() 3-5"]);
  });
});
