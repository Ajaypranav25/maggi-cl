/**
 * Error digestion: pick the most informative line of an error output (the
 * headline), normalize it into a signature that clusters recurring failures,
 * and extract distinctive terms for full-text matching.
 */
import { clip, stripAnsi } from "../core/text";

export interface ErrorDigest {
  /** The most informative line, trimmed (raw text, not normalized). */
  readonly headline: string;
  /** Headline with paths, quoted strings, numbers, ids and urls masked. */
  readonly signature: string;
  /** From a leading "Exit code N" line, when present. */
  readonly exitCode: number | null;
}

interface Cue {
  readonly re: RegExp;
  readonly score: number;
  /** For tracebacks the decisive line is the last one. */
  readonly preferLast?: boolean;
}

const EXIT_LINE = /^Exit code (\d+)\s*$/;
const TOOL_ERROR_TAG = /<\/?tool_use_error>/g;
const MAX_HEADLINE = 220;
const MAX_SIGNATURE = 160;
const MAX_TERMS = 10;
const HEADLINE_TERMS = 8;
const CONTEXT_TERMS = 4;

const CUES: readonly Cue[] = [
  { re: /^(?:[A-Za-z_][\w.]*\.)?[A-Z]\w*(?:Error|Exception|Exit|Interrupt)\b(?::|$)/, score: 9, preferLast: true },
  { re: /\berror TS\d+\b|\berror\[E\d+\]|\bTS\d{4,5}:/, score: 9 },
  { re: /^Error: |^Uncaught |^panic: |^thread '.*' panicked/, score: 8 },
  { re: /command not found|is not recognized as (?:an internal|the name of)|No such file or directory|cannot find the path/i, score: 8 },
  { re: /^(?:error|fatal|ERROR|FATAL)(?:\[[\w-]+\])?: /, score: 7 },
  { re: /^E\s{2,}\S|^FAILED |^FAIL\s|^npm (?:ERR!|error) /, score: 7 },
  { re: /\b(?:ENOENT|EACCES|EADDRINUSE|ECONNREFUSED|EPERM|EEXIST|ETIMEDOUT)\b/, score: 6 },
  { re: /\berror\b/i, score: 4 },
  { re: /\bfail(?:ed|ure)?\b|\bdenied\b|\bBlocked:/i, score: 3 },
  { re: /\bcannot\b|\bcan't\b|\bnot found\b|\binvalid\b|\bunexpected\b|\bnot allowed\b|\bexceed/i, score: 2 },
];

const NOISE_LINE =
  /^\s+at\s|^\s*File "|^Traceback \(most recent call last\)|^\s*[\^~]+\s*$|^\s*~*\^+~*\s*$|^\s*\+\s+(?:CategoryInfo|FullyQualifiedErrorId)|^At line:\d+/;

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "this", "that", "not", "was", "are", "but", "you", "your", "have", "has",
  "had", "can", "cannot", "could", "into", "than", "then", "there", "their", "they", "them", "which", "while",
  "will", "would", "should", "been", "being", "line", "code", "exit", "error", "errors", "file", "files", "failed",
  "found", "none", "null", "true", "false", "undefined", "expected", "received", "type", "types", "value", "name",
  "path", "users", "appdata", "local", "temp", "program", "files", "column", "char", "most", "recent", "call",
  "last", "traceback", "at", "in", "on", "of", "to", "is", "it", "be", "or", "an", "as", "by",
]);

function cleanLines(text: string): { lines: string[]; exitCode: number | null } {
  const raw = stripAnsi(text).replace(TOOL_ERROR_TAG, "").split(/\r?\n/).map((l) => l.trimEnd());
  const nonEmpty = raw.filter((l) => l.trim() !== "");
  const exit = nonEmpty[0] !== undefined ? EXIT_LINE.exec(nonEmpty[0].trim()) : null;
  return { lines: exit ? nonEmpty.slice(1) : nonEmpty, exitCode: exit ? Number(exit[1]) : null };
}

function pickHeadline(lines: readonly string[]): string {
  let best: { line: string; score: number } | null = null;
  for (const line of lines) {
    if (NOISE_LINE.test(line)) continue;
    const cue = CUES.find((c) => c.re.test(line));
    if (cue === undefined) continue;
    const beats = best === null || cue.score > best.score || (cue.score === best.score && cue.preferLast === true);
    if (beats) best = { line, score: cue.score };
  }
  const fallback = lines.find((l) => !NOISE_LINE.test(l)) ?? lines[0] ?? "";
  return clip((best?.line ?? fallback).trim(), MAX_HEADLINE);
}

/** Mask the variable parts of an error line so recurrences collapse together. */
export function normalizeSignature(line: string): string {
  const masked = line
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@~+$-]+){2,}[\\/]?/g, "<path>")
    // A quote only opens/closes at a non-letter boundary, so apostrophes in "can't" are not quotes.
    .replace(/(?<![A-Za-z])'[^'\n]*'(?![A-Za-z])/g, "'<q>'")
    .replace(/"[^"\n]*"/g, '"<q>"')
    .replace(/`[^`\n]*`/g, "`<q>`")
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/gi, "<hex>")
    // Whole digit runs only: never the tail of an identifier like TS2307 or E0308.
    .replace(/(?<![\w<])\d+(?:\.\d+)*/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return clip(masked, MAX_SIGNATURE);
}

export function digestError(text: string): ErrorDigest {
  const { lines, exitCode } = cleanLines(text);
  const picked = pickHeadline(lines);
  const headline = picked !== "" ? picked : exitCode !== null ? `exit code ${exitCode}, no output` : "(no error text)";
  return { headline, signature: normalizeSignature(headline), exitCode };
}

function termsOf(text: string, max: number): string[] {
  const clean = stripAnsi(text)
    .replace(TOOL_ERROR_TAG, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@~+-]+){2,}/g, " ");
  const scores = new Map<string, number>();
  const bump = (word: string, score: number): void => {
    const k = word.toLowerCase();
    if (k.length < 3 || STOP_WORDS.has(k) || /^\d+$/.test(k)) return;
    scores.set(k, Math.max(scores.get(k) ?? 0, score));
  };
  for (const m of clean.matchAll(/\b(?:TS\d{3,5}|E\d{3,5}|E[A-Z]{3,}|[A-Z]\w*(?:Error|Exception))\b/g)) bump(m[0], 5);
  for (const m of clean.matchAll(/['"`]([^'"`\n]{2,60})['"`]/g)) {
    for (const w of (m[1] ?? "").split(/[^A-Za-z0-9_]+/)) bump(w, 3);
  }
  for (const w of clean.split(/[^A-Za-z0-9_]+/)) bump(w, w.length >= 8 ? 2 : 1);
  return [...scores]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([t]) => t);
}

/** Terms for an FTS OR-query: headline terms first, then a few from the surrounding text. */
export function distinctiveTerms(text: string): string[] {
  const headline = digestError(text).headline;
  const out = termsOf(headline, HEADLINE_TERMS);
  for (const t of termsOf(text, CONTEXT_TERMS + out.length)) {
    if (out.length >= MAX_TERMS) break;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function tokenSet(signature: string): Set<string> {
  return new Set(
    signature
      .toLowerCase()
      .split(/[^a-z0-9<>_]+/)
      .filter((t) => t.length >= 2),
  );
}

/** Jaccard similarity of two signatures' token sets (0..1). */
export function signatureSimilarity(a: string, b: string): number {
  const x = tokenSet(a);
  const y = tokenSet(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared);
}
