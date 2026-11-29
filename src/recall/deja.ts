/**
 * Déjà vu: when a command fails, check whether this exact failure was solved
 * before and, if so, say so in one line. Deliberately cheap and quiet: uses
 * the existing index without refreshing (past fixes are already indexed),
 * never builds an index from scratch, and stays silent unless the match is
 * strong and was actually resolved.
 */
import { existsSync } from "node:fs";
import type { IO } from "../core/io";
import { oneLine, fmtDay } from "../core/text";
import { findErrorBlocks } from "../distill/index";
import { indexPath, openRecall } from "./context";
import { findFixes, type FixMatch } from "./fix";
import { describeCall, projectName } from "./render";

/** Stricter than fix's display floor: an unprompted line must be worth the interruption. */
const MIN_SIMILARITY = 0.45;
const MAX_ERROR_LINES = 40;
const TAIL_FALLBACK = 20;

/** The error-bearing part of a log: its first error blocks, else its tail. */
export function errorTextFromLines(lines: readonly string[]): string {
  const blocks = findErrorBlocks(lines);
  if (blocks.length === 0) return lines.slice(-TAIL_FALLBACK).join("\n");
  const picked: string[] = [];
  for (const b of blocks) {
    for (let i = b.start; i <= b.end && picked.length < MAX_ERROR_LINES; i++) picked.push(lines[i] ?? "");
    if (picked.length >= MAX_ERROR_LINES) break;
  }
  return picked.join("\n");
}

function isStrong(m: FixMatch | undefined): m is FixMatch {
  return m !== undefined && m.recovery.outcome !== "unresolved" && m.similarity >= MIN_SIMILARITY;
}

/** One-line pointer to a past fix, or null when there is nothing worth saying. */
export function dejaVuLine(io: IO, errorText: string, cwdProject: string | null, followUp: string): string | null {
  if (io.env.MAGGI_CL_NO_DEJA === "1" || errorText.trim() === "") return null;
  if (!existsSync(indexPath(io))) return null;
  let ctx: ReturnType<typeof openRecall> | null = null;
  try {
    ctx = openRecall(io, { refresh: false });
    const top = findFixes(ctx.db, { text: errorText, project: cwdProject, excludeSession: ctx.currentSession, limit: 1 }).matches[0];
    if (!isStrong(top)) return null;
    const fix = top.recovery.actions[0] ?? top.recovery.resolvedBy;
    const how = fix !== null && fix !== undefined ? `fixed via ${oneLine(describeCall(fix, top.failure.project, ctx.home, 90), 110)}` : "resolved by retrying";
    return `[maggi-cl] seen before ${fmtDay(top.failure.ts)} in ${projectName(top.failure.project, ctx.home)}: ${how} → ${followUp}`;
  } catch {
    return null;
  } finally {
    ctx?.close();
  }
}
