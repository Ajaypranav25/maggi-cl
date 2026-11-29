/** Header and listing lines shared by `maggi-cl run` and `maggi-cl log`. */
import { fmtCount, fmtDuration, fmtTokens, oneLine, plural, tokensForChars } from "../core/text";
import type { RunRecord } from "./types";

const LIST_COMMAND_WIDTH = 60;
const SAVINGS_WIDTH = 16;

function exitPart(rec: RunRecord): string {
  const mark = rec.exitCode === 0 ? "✓" : "✗";
  return `exit ${rec.exitCode} ${mark}${rec.timedOut ? " (timed out)" : ""}`;
}

/**
 * `[maggi-cl #12] exit 1 ✗ · 3.2s · 1,204 lines → 38 shown (~11.8k → ~640 tokens) · maggi-cl log 12 --lines A:B | --grep PAT`
 * `shownLines` null (or equal to the total) means nothing was elided: no token line, no follow-up hint.
 * `shownChars` is the size of the printed digest, so the reader sees what the run cost and what it saved.
 */
export function runHeader(rec: RunRecord, shownLines: number | null, shownChars?: number): string {
  const base = `[maggi-cl #${rec.id}] ${exitPart(rec)} · ${fmtDuration(rec.durationMs)} · ${plural(rec.lines, "line")}`;
  if (shownLines === null || shownLines >= rec.lines) return base;
  const tokens = shownChars === undefined ? "" : ` (~${fmtTokens(tokensForChars(rec.bytes))} → ~${fmtTokens(tokensForChars(shownChars))} tokens)`;
  return `${base} → ${fmtCount(shownLines)} shown${tokens} · maggi-cl log ${rec.id} --lines A:B | --grep PAT`;
}

/** `~11.8k→640 tok`, or blank padding for runs logged before sizes were recorded. */
function savings(rec: RunRecord): string {
  if (rec.shownBytes === undefined) return "".padEnd(SAVINGS_WIDTH);
  return `~${fmtTokens(tokensForChars(rec.bytes))}→${fmtTokens(tokensForChars(rec.shownBytes))} tok`.padEnd(SAVINGS_WIDTH);
}

/** Local `YYYY-MM-DD HH:MM` for an ISO timestamp. */
export function localStamp(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "----------------";
  const d = new Date(t);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** `#12  exit 1    3.2s  ~11.8k→640 tok  2026-11-29 18:40  bun test  · C:/gitrepos/x` */
export function listRow(rec: RunRecord, idWidth: number): string {
  const id = `#${rec.id}`.padEnd(idWidth + 1);
  const exit = `exit ${rec.exitCode}${rec.timedOut ? "t" : ""}`.padEnd(9);
  const dur = fmtDuration(rec.durationMs).padStart(6);
  return `${id}  ${exit} ${dur}  ${savings(rec)}  ${localStamp(rec.startedAt)}  ${oneLine(rec.command, LIST_COMMAND_WIDTH)}  · ${rec.cwd}`;
}

/** Totals over runs that recorded their printed size: what plain runs would have cost vs what maggi-cl showed. */
export interface RunSavings {
  readonly runs: number;
  readonly rawTokens: number;
  readonly shownTokens: number;
}

export function runSavings(records: readonly RunRecord[]): RunSavings {
  const measured = records.filter((r) => r.shownBytes !== undefined);
  return {
    runs: measured.length,
    rawTokens: measured.reduce((sum, r) => sum + tokensForChars(r.bytes), 0),
    shownTokens: measured.reduce((sum, r) => sum + tokensForChars(r.shownBytes ?? 0), 0),
  };
}

/** `[maggi-cl #12] bun test · exit 1 ✗ · 3.2s · 1,204 lines · 2026-11-29 18:40` */
export function logHeader(rec: RunRecord): string {
  return `[maggi-cl #${rec.id}] ${oneLine(rec.command, LIST_COMMAND_WIDTH)} · ${exitPart(rec)} · ${fmtDuration(rec.durationMs)} · ${plural(rec.lines, "line")} · ${localStamp(rec.startedAt)}`;
}

/** `  412│ text` with the number right-aligned to `width`. */
export function numbered(lineNo: number, text: string, width: number): string {
  return `${String(lineNo).padStart(width)}│ ${text}`;
}

export function numberWidth(maxLineNo: number): number {
  return Math.max(5, String(maxLineNo).length + 2);
}
