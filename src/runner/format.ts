/** Header and listing lines shared by `engram run` and `engram log`. */
import { fmtCount, fmtDuration, oneLine, plural } from "../core/text";
import type { RunRecord } from "./types";

const LIST_COMMAND_WIDTH = 60;

function exitPart(rec: RunRecord): string {
  const mark = rec.exitCode === 0 ? "✓" : "✗";
  return `exit ${rec.exitCode} ${mark}${rec.timedOut ? " (timed out)" : ""}`;
}

/**
 * `[engram #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown · engram log 12 --lines A:B | --grep PAT`
 * `shownLines` null (or equal to the total) means nothing was elided, so no follow-up hint.
 */
export function runHeader(rec: RunRecord, shownLines: number | null): string {
  const base = `[engram #${rec.id}] ${exitPart(rec)} · ${fmtDuration(rec.durationMs)} · ${plural(rec.lines, "line")}`;
  if (shownLines === null || shownLines >= rec.lines) return base;
  return `${base} → ${fmtCount(shownLines)} shown · engram log ${rec.id} --lines A:B | --grep PAT`;
}

/** Local `YYYY-MM-DD HH:MM` for an ISO timestamp. */
export function localStamp(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "----------------";
  const d = new Date(t);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** `#12  exit 1  3.2s  2026-11-29 18:40  bun test  · C:/gitrepos/x` */
export function listRow(rec: RunRecord, idWidth: number): string {
  const id = `#${rec.id}`.padEnd(idWidth + 1);
  const exit = `exit ${rec.exitCode}${rec.timedOut ? "t" : ""}`.padEnd(9);
  const dur = fmtDuration(rec.durationMs).padStart(6);
  return `${id}  ${exit} ${dur}  ${localStamp(rec.startedAt)}  ${oneLine(rec.command, LIST_COMMAND_WIDTH)}  · ${rec.cwd}`;
}

/** `[engram #12] bun test · exit 1 ✗ · 3.2s · 1,204 lines · 2026-11-29 18:40` */
export function logHeader(rec: RunRecord): string {
  return `[engram #${rec.id}] ${oneLine(rec.command, LIST_COMMAND_WIDTH)} · ${exitPart(rec)} · ${fmtDuration(rec.durationMs)} · ${plural(rec.lines, "line")} · ${localStamp(rec.startedAt)}`;
}

/** `  412│ text` with the number right-aligned to `width`. */
export function numbered(lineNo: number, text: string, width: number): string {
  return `${String(lineNo).padStart(width)}│ ${text}`;
}

export function numberWidth(maxLineNo: number): number {
  return Math.max(5, String(maxLineNo).length + 2);
}
