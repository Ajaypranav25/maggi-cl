/**
 * Curated remedies for failure signatures with a known, stable fix. Matched
 * against the raw headline. Keep each hint one actionable sentence.
 */

interface HintRule {
  readonly re: RegExp;
  readonly hint: string;
}

const RULES: readonly HintRule[] = [
  { re: /File has not been read yet/i, hint: "Read the file in this context before Edit/Write — also after compaction or after creating it via Bash." },
  { re: /File has been modified since read/i, hint: "Re-Read before editing: a formatter, linter, or the user changed it." },
  { re: /String to replace not found|old_string.*not found/i, hint: "Re-read the exact region and copy old_string verbatim; watch trailing spaces, tabs, and CRLF." },
  { re: /Found \d+ matches of the string to replace|matches of the string to replace/i, hint: "Make old_string unique with more surrounding context, or set replace_all." },
  { re: /charmap' codec can't (?:en|de)code|UnicodeEncodeError|UnicodeDecodeError/, hint: "Windows console encoding: set PYTHONIOENCODING=utf-8 or run python -X utf8 (maggi-cl run sets it)." },
  { re: /nested alternate groups are not allowed/i, hint: "ripgrep globs cannot nest {…}: pass several --glob flags instead." },
  { re: /Duration cannot exceed 10 seconds/i, hint: "Chrome waits are capped at 10s: chain several waits instead." },
  { re: /'javascript_exec' is the only supported action/i, hint: "javascript_tool needs action: 'javascript_exec'." },
  { re: /Invalid computer action/i, hint: "Use only the documented computer actions; re-check the tool schema before calling." },
  { re: /Blocked: sleep/i, hint: "Don't sleep-poll: use run_in_background and wait for the notification, or Monitor." },
  {
    re: /unexpected EOF while looking for matching|unexpected end of file|unterminated quoted string/i,
    hint: "Unbalanced quote in a shell command — usually an apostrophe inside a single-quoted script (bun -e '…', python -c '…'): use a quoted heredoc (<<'EOF') or write the script to a file.",
  },
  { re: /auto mode cannot determine the safety|classifier .*unavailable/i, hint: "Harness safety-classifier outage, not a command bug: wait briefly and retry the same call." },
  { re: /Screenshot timed out|did not finish rendering/i, hint: "Page still rendering or window hidden: retry once, then fall back to get_page_text or find." },
  { re: /token '&&' is not a valid statement separator/i, hint: "Windows PowerShell 5.1 has no &&: use `A; if ($?) { B }`." },
  { re: /is not recognized as (?:an internal or external command|the name of a cmdlet)/i, hint: "Not on PATH for this shell; Git Bash and PowerShell see different PATHs." },
  { re: /command not found/i, hint: "Not on PATH in this shell: check Git Bash vs PowerShell, or install it." },
  { re: /\bENOENT\b|No such file or directory|cannot find the path/i, hint: "Wrong path for this shell/cwd: prefer absolute paths (Git Bash: /c/...; cwd resets between calls)." },
  { re: /You've hit your .*limit/i, hint: "Usage cap: keep fan-outs to ≤2 agents and checkpoint work early." },
  { re: /EADDRINUSE|address already in use/i, hint: "Port busy: find and stop the previous server before restarting." },
  { re: /Cannot find module|ModuleNotFoundError|No module named/, hint: "Missing dependency or wrong import path/module resolution — install it or fix the specifier." },
  { re: /Couldn't determine which page this action targets/i, hint: "Refresh tabs_context_mcp and pass an explicit tabId." },
  { re: /Chrome blocked the extension from accessing this page/i, hint: "Browser-internal or blocked page: navigate to a normal http(s) page first." },
  { re: /^exit code 1, no output$/, hint: "Usually grep/diff/test signalling 'no match', not a failure; append `|| true` when that is expected." },
  { re: /Permission denied|EACCES|EPERM/i, hint: "File locked or protected: close the process holding it (Windows) or fix permissions." },
];

export function hintFor(headline: string): string | null {
  return RULES.find((r) => r.re.test(headline))?.hint ?? null;
}
