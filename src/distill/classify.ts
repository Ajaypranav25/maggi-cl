/**
 * Step 2 of distillation: classify each normalized line by severity.
 * Order of checks: blank → passing tests (info) → strong error openers → summaries → error cues →
 * noise → warnings → info. Summary lines are counted verdicts ("2 failed,
 * 12 passed") which may contain error words but are better kept as summaries.
 */
import type { Severity } from "./types";

/** Lines that open with an unmistakable error token win over summary cues. */
const STRONG_ERROR_START =
  /^\s*(?:[\w.$]*(?:Error|Exception)\b|error(?:\[E\d+\])?:|ERROR\b|Error:|FAIL(?:ED)?\b|FAILURE\b|panic|fatal:|npm ERR!|● |E {2,}|Traceback \(most recent call last\)|\(fail\)|[✗✕×❌])/;

const SUMMARY =
  /\b\d+ (?:passed|failed|passing|failing|pending|skipped|tests?|errors?|warnings?|problems?|pass|fail|todo|expect\(\) calls)\b|\bTests?:|Test Suites:|Test Files\b|^\s*(?:ok|FAIL|PASS)\s|\bRan \d+ tests?|^={3,}.*\d.*={3,}$|\bDone in\b|\bFinished\b|\bCompiled\b|Build (?:succeeded|failed)|✓ built in/;

/** Phrases that mention errors without reporting one. Removed before the error-word test. */
const NOT_AN_ERROR = /\b(?:0|no|zero) (?:errors?|failures?|failed)\b|\berrors?:\s*0\b|\berror-free\b|\bfailures?:\s*0\b/gi;

const ERROR_CUES = new RegExp(
  [
    String.raw`\b(?:error|Error|ERROR)\b`,
    String.raw`ERR!`,
    String.raw`\b(?:FAIL|FAILED|FAILURE)\b`,
    String.raw`[✗✕❌]`,
    String.raw`^\s*×\s`,
    String.raw`\bpanic`,
    String.raw`Traceback \(most recent call last\)`,
    String.raw`^\s*[\w.$]*(?:Error|Exception)\b`,
    String.raw`^E\s{2,}`,
    String.raw`error\[E\d+\]`,
    String.raw`error TS\d+`,
    String.raw`fatal:`,
    String.raw`Segmentation fault`,
    String.raw`command not found`,
    String.raw`No such file or directory`,
    String.raw`Cannot find`,
    String.raw`undefined reference`,
    String.raw`Uncaught`,
    String.raw`exit(?:ed with)? code [1-9]`,
    String.raw`^\(fail\)`,
  ].join("|"),
);

const WARNING = /\bwarn(?:ing)?s?\b|⚠|\bdeprecated\b/i;
const NOT_A_WARNING = /\b(?:0|no|zero) warnings?\b|\bwarnings?:\s*0\b/gi;

const NOISE_PREFIX =
  /^\s*(?:Downloading|Downloaded|Fetching|Resolving|Collecting|Requirement already satisfied|Using cached|Installing collected|(?:Compiling|Checking|Fresh) \S+ v\d|npm http|Receiving objects|Resolving deltas|Counting objects|Compressing objects|remote: (?:Counting|Compressing|Enumerating|Total))/;
const PROGRESS_BAR = /[█▓▒░■□▉▊▋▌▍▎▏━]{3,}|\[[=#>\-. ]{5,}\]|^\s*\d{1,3}(?:\.\d+)?%(?:\s|$|\|)/;
const SPINNER_ONLY = /^[\s⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷|/\\.\-]+$/;

/**
 * A passing test or check ("✓ name", "PASS file", TAP "ok 1 - name", bun "(pass)"):
 * never an error, even when the test's name mentions one. Failure markers
 * (✗ × ✕ FAIL, "not ok", "N failed") do not match.
 */
const PASSING = /^\s*(?:[✓✔√]|\(pass\)\s|(?:PASS|ok)\s)/;
const BUILD_VERDICT = /✓ built in/;

export function isBlank(line: string): boolean {
  return line.trim() === "";
}

export function classifyLine(line: string): Severity {
  if (isBlank(line)) return "noise";
  if (PASSING.test(line)) return BUILD_VERDICT.test(line) ? "summary" : "info";
  if (STRONG_ERROR_START.test(line)) return "error";
  if (SUMMARY.test(line)) return "summary";
  const cleaned = line.replace(NOT_AN_ERROR, "");
  if (ERROR_CUES.test(cleaned)) return NOISE_PREFIX.test(line) ? "noise" : "error";
  if (NOISE_PREFIX.test(line) || PROGRESS_BAR.test(line) || SPINNER_ONLY.test(line)) return "noise";
  if (WARNING.test(line.replace(NOT_A_WARNING, ""))) return "warning";
  return "info";
}
