/** Directory outlines: one line per source file with its size and top-level names (a repo map). */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fmtCount, fmtTokens } from "../core/text";
import { languageOf, outlineFile } from "./index";
import type { OutlineNode } from "./types";

const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", "out", "target", "__pycache__", ".venv", "venv", ".turbo", ".cache", "release"]);
const MAX_FILE_BYTES = 1_500_000;
const MAX_NAMES_CHARS = 110;

export interface DirOptions {
  readonly maxFiles: number;
}

export interface DirEntry {
  readonly path: string;
  readonly lines: number;
  readonly tokens: number;
  readonly names: readonly string[];
}

/** Tracked + untracked-but-not-ignored files when the dir is in a git work tree; null otherwise. */
function gitFiles(dir: string): string[] | null {
  const proc = Bun.spawnSync(["git", "-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { stdout: "pipe", stderr: "ignore" });
  if (proc.exitCode !== 0) return null;
  return proc.stdout.toString().split("\0").filter((f) => f !== "").map((f) => join(dir, f));
}

function walk(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name) && !e.name.startsWith(".")) walk(p, out);
    } else if (e.isFile()) out.push(p);
  }
}

/** Short, comparable names: `findFixes(db, q)` → `findFixes`, `## Install` → `Install`. */
function shortName(n: OutlineNode): string | null {
  if (n.kind === "imports" || n.kind === "front-matter" || n.kind === "more") return null;
  if (n.kind === "consts") return null;
  const bare = n.name.replace(/\(.*$/s, "").replace(/^#+\s*/, "").replace(/^(describe|test) /, "");
  return n.exported ? `${bare}*` : bare;
}

function summarize(nodes: readonly OutlineNode[]): string[] {
  const names = nodes.map(shortName).filter((n): n is string => n !== null);
  const exported = names.filter((n) => n.endsWith("*"));
  return exported.length > 0 ? [...exported, ...names.filter((n) => !n.endsWith("*"))] : names;
}

export function outlineDir(dir: string, opts: DirOptions): { readonly entries: readonly DirEntry[]; readonly skipped: number } {
  const files = gitFiles(dir) ?? ((): string[] => {
    const acc: string[] = [];
    walk(dir, acc);
    return acc;
  })();
  const candidates = files
    .filter((f) => languageOf(f) !== null)
    .filter((f) => {
      try {
        return statSync(f).size <= MAX_FILE_BYTES;
      } catch {
        return false;
      }
    })
    .sort();
  const entries = candidates.slice(0, opts.maxFiles).map((f) => {
    const o = outlineFile(f);
    return { path: relative(dir, f).replace(/\\/g, "/"), lines: o.lines, tokens: o.tokens, names: summarize(o.nodes) };
  });
  return { entries, skipped: Math.max(0, candidates.length - entries.length) };
}

export function renderDir(dir: string, result: { readonly entries: readonly DirEntry[]; readonly skipped: number }): string {
  const total = result.entries.reduce((sum, e) => sum + e.lines, 0);
  const tokens = result.entries.reduce((sum, e) => sum + e.tokens, 0);
  const width = Math.max(4, ...result.entries.map((e) => e.path.length));
  const lineWidth = Math.max(...result.entries.map((e) => String(e.lines).length), 1);
  const rows = result.entries.map((e) => {
    let names = e.names.join(", ");
    if (names.length > MAX_NAMES_CHARS) names = `${names.slice(0, MAX_NAMES_CHARS - 1)}…`;
    return `  ${e.path.padEnd(width)}  ${String(e.lines).padStart(lineWidth)}  ${names}`;
  });
  const skipped = result.skipped > 0 ? `\n  … +${fmtCount(result.skipped)} more files (narrow the path or raise --max-files)` : "";
  return `${dir} · ${fmtCount(result.entries.length)} files · ${fmtCount(total)} lines · ~${fmtTokens(tokens)} tokens to read all  (* = exported)\n${rows.join("\n")}${skipped}`;
}
