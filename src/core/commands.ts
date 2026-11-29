/**
 * Heuristics over shell command strings (Bash and PowerShell) as they appear in
 * transcripts: strip `cd` prefixes, derive grouping keys, guess read-only-ness.
 * None of this executes anything; it only reads strings.
 */
import { clip } from "./text";

export interface CdSplit {
  /** Directory from leading `cd`/`pushd`/`Set-Location` statements (raw), or null. */
  readonly dir: string | null;
  /** The command with those leading statements removed. */
  readonly rest: string;
}

export interface Segment {
  readonly text: string;
  /** Operator that follows this segment: "&&", "||", ";", "|", or "" for the last. */
  readonly op: string;
}

// Flags: -L/-P/-Path (bash/PowerShell), `--` (end of options), `/d` (cmd: also change drive).
const CD_PREFIX =
  /^\s*(?:cd|pushd|chdir|Set-Location|sl)\s+(?:(?:-[A-Za-z]+|--|\/d(?=\s+\S))\s+)*(?:"([^"]*)"|'([^']*)'|([^\s;&|]+))\s*(?:&&|;|\r?\n|$)\s*/i;
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s*(?:&&|;)?\s*/;
const PS_ENV_ASSIGN = /^\$env:[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:"[^"]*"|'[^']*'|\S+)\s*;\s*/i;
const SET_OPTS = /^set\s+[-+][A-Za-z]+(?:\s+\w+)?\s*(?:&&|;)\s*/;
const EXPORT_ASSIGN = /^export\s+[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s*(?:&&|;)\s*/;
/** `maggi-cl run -- <cmd>`; "engram" is the tool's former name, still found in older transcripts. */
const MAGGI_CL_RUN = /^(?:\S*[\\/])?(?:maggi-cl|engram)(?:\.exe)?\s+run\b\s*/i;
/** Wrappers that only change how a command runs, not what it is. */
const WRAPPER =
  /^(?:timeout(?:\s+-{1,2}[A-Za-z-]+(?:[=\s]\S+)?)*\s+\d+(?:\.\d+)?[smhd]?|time|nohup|nice(?:\s+-n\s+-?\d+)?|env(?:\s+-i)?(?:\s+[A-Za-z_][A-Za-z0-9_]*=\S*)+)\s+(?=\S)/;
const MAGGI_CL_VALUE_FLAGS = new Set(["--budget", "-b", "--timeout", "-t", "--shell", "--cwd", "-C"]);
const REDIRECT_NOISE = /\s*(?:\d?>&\d|\d?>>?\s*(?:\/dev\/null|\$null|NUL)\b|\*>\s*\$null)/gi;
const ECHO_LIKE = /^(?:echo|printf|Write-Host|Write-Output)\b/i;
const MAX_KEY = 200;
const MAX_BARE_WORD = 24;

const OUTPUT_FILTERS = new Set([
  "head", "tail", "cut", "grep", "egrep", "fgrep", "rg", "sort", "uniq", "wc", "tr", "less", "more", "cat",
  "tee", "sed", "awk", "column", "jq", "select-object", "select-string", "out-string", "out-host", "out-null",
  "format-table", "format-list", "where-object", "foreach-object", "measure-object", "sort-object", "fl", "ft",
  "select", "where", "%", "?",
]);
const RUNNERS = new Set(["npx", "bunx", "pnpx", "uvx"]);
const DLX_HOSTS = new Set(["pnpm", "yarn"]);
const RUN_VERBS = new Set(["run", "run-script", "exec", "x"]);
const INTERPRETER_FLAGS = new Set(["-c", "-e", "-p", "-", "-m", "-command", "-file", "--eval", "--print"]);
const READ_ONLY = new Set([
  "ls", "dir", "cat", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "fd", "wc", "echo", "printf",
  "pwd", "which", "where", "type", "file", "stat", "du", "df", "tree", "sort", "uniq", "diff", "cmp", "cut", "tr",
  "column", "jq", "awk", "date", "env", "printenv", "whoami", "hostname", "uname", "test", "[", "true", "false",
  "basename", "dirname", "realpath", "readlink", "md5sum", "sha256sum", "nl", "od", "xxd", "get-childitem", "gci",
  "get-content", "gc", "get-item", "gi", "test-path", "select-string", "sls", "get-command", "gcm", "resolve-path",
  "get-location", "measure-object", "select-object", "where-object", "format-table", "format-list", "out-string",
  "write-output", "write-host", "get-process", "get-service", "get-date", "cd", "pushd", "popd", "set-location",
]);
const GIT_READ_ONLY = new Set([
  "status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe", "shortlog", "reflog", "ls-remote",
  "grep", "cat-file", "whatchanged",
]);
const GIT_BRANCH_MUTATORS = new Set(["-d", "-D", "-m", "-M", "--delete", "--move", "-c", "-C", "--copy", "-f", "--force"]);
// A `>` or `>>` redirect into a real file (not /dev/null, $null, NUL, or an fd).
const FILE_REDIRECT = /(?:^|[^\d&>-])>>?\s*(?!&|\/dev\/null|\$null|NUL\b)[^\s>]/;

function isAbsoluteLike(p: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/]|~)/.test(p);
}

/** Peel leading `cd X &&` / `cd X;` / `Set-Location X;` statements off a command. */
export function splitCdPrefix(command: string): CdSplit {
  let rest = command;
  let dir: string | null = null;
  for (;;) {
    const m = CD_PREFIX.exec(rest);
    if (!m) break;
    const target = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (target !== "") dir = dir !== null && !isAbsoluteLike(target) ? `${dir}/${target}` : target;
    rest = rest.slice(m[0].length);
  }
  return { dir, rest: rest.trim() };
}

/** Split on unquoted `&&`, `||`, `;`, newline, and `|`. Quotes and backslash escapes are respected. */
export function splitTopLevel(command: string): Segment[] {
  const out: Segment[] = [];
  let buf = "";
  let quote: string | null = null;
  const push = (op: string): void => {
    out.push({ text: buf.trim(), op });
    buf = "";
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (quote !== null) {
      buf += c;
      if (c === "\\" && quote === '"' && i + 1 < command.length) buf += command[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
    } else if (c === "\\" && i + 1 < command.length) {
      buf += c + command[++i];
    } else if ((c === "&" || c === "|") && command[i + 1] === c) {
      push(c + c);
      i++;
    } else if (c === ";" || c === "\n") {
      push(";");
    } else if (c === "|") {
      push("|");
    } else {
      buf += c;
    }
  }
  push("");
  return out.filter((seg, i) => seg.text !== "" || i === out.length - 1);
}

/** Split one segment into words, unquoting quoted words. */
export function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  for (const m of segment.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) tokens.push(m[1] ?? m[2] ?? m[3] ?? "");
  return tokens;
}

/** `C:/x/node_modules/.bin/vite.cmd` → `vite`; lowercased for grouping. */
export function programName(token: string): string {
  const base = token.replace(/^.*[\\/]/, "");
  return base.replace(/\.(?:exe|cmd|bat|ps1)$/i, "").toLowerCase();
}

function stripEnvAssignments(command: string): string {
  let s = command.trim();
  for (;;) {
    const next = s.replace(PS_ENV_ASSIGN, "").replace(SET_OPTS, "").replace(EXPORT_ASSIGN, "");
    const assign = ENV_ASSIGN.exec(next);
    const stripped = assign && next.length > assign[0].length ? next.slice(assign[0].length) : next;
    if (stripped === s) return s;
    s = stripped.trim();
  }
}

function stripMaggiClWrapper(command: string): string {
  if (!MAGGI_CL_RUN.test(command)) return command;
  let s = command.replace(MAGGI_CL_RUN, "");
  for (;;) {
    const m = /^(--?[A-Za-z][\w-]*)(=\S+)?(?:\s+|$)/.exec(s);
    if (!m) break;
    s = s.slice(m[0].length);
    if (m[2] === undefined && MAGGI_CL_VALUE_FLAGS.has(m[1] ?? "")) s = s.replace(/^\S+\s*/, "");
  }
  s = s.replace(/^--\s+/, "").trim();
  const quoted = /^"((?:[^"\\]|\\.)*)"$|^'([^']*)'$/.exec(s);
  return quoted ? (quoted[1] ?? quoted[2] ?? s) : s;
}

function isFilterSegment(text: string): boolean {
  const tokens = tokenize(text);
  const prog = tokens[0] !== undefined ? programName(tokens[0]) : "";
  if (prog === "sed" && tokens.some((t) => t.startsWith("-i") || t === "--in-place")) return false;
  return OUTPUT_FILTERS.has(prog);
}

/** Drop trailing output filters (`| tail -20`) and trailing `; echo ...` statements. */
function trimTrailing(segments: readonly Segment[]): readonly Segment[] {
  let end = segments.length;
  let changed = true;
  while (changed && end > 1) {
    changed = false;
    const prev = segments[end - 2] as Segment;
    const last = segments[end - 1] as Segment;
    if (prev.op === "|" && isFilterSegment(last.text)) {
      end--;
      changed = true;
    } else if (prev.op !== "|" && ECHO_LIKE.test(last.text)) {
      end--;
      changed = true;
    }
  }
  return segments.slice(0, end);
}

/**
 * Normalized command for grouping "the same command" across runs: no cd prefix,
 * env assignments, maggi-cl wrapper, fd redirects, trailing filters, or echo tails.
 */
export function commandKey(command: string): string {
  let s = command.replace(/\\\r?\n/g, " ");
  const firstNl = s.indexOf("\n");
  if (firstNl !== -1 && s.slice(0, firstNl).includes("<<")) s = s.slice(0, firstNl);
  s = stripMaggiClWrapper(stripEnvAssignments(splitCdPrefix(s).rest));
  while (WRAPPER.test(s)) s = s.replace(WRAPPER, "");
  s = s.replace(REDIRECT_NOISE, "");
  const kept = trimTrailing(splitTopLevel(s));
  const joined = kept.map((seg, i) => (i < kept.length - 1 ? `${seg.text} ${seg.op}` : seg.text)).join(" ");
  return clip(joined.replace(/\s+/g, " ").trim(), MAX_KEY);
}

function looksLikePath(token: string): boolean {
  return (
    /[\\/]/.test(token) ||
    /\.(?:[cm]?[jt]sx?|py|rb|sh|ps1|go|rs|java|php|pl|lua|exe|cmd|bat|json|toml|ya?ml|md|txt|html?)$/i.test(token)
  );
}

function isBareWord(token: string | undefined): token is string {
  return token !== undefined && token.length <= MAX_BARE_WORD && /^[A-Za-z][\w:.@+-]*$/.test(token) && !looksLikePath(token);
}

/** `echo '{…}' | vercel api …`: the program that consumes piped data is the real command. */
const DATA_SOURCES = new Set(["echo", "printf", "cat", "type", "get-content", "gc"]);

/** Coarse family: `npm run build`, `bun test`, `npx vitest run`, `python build.py`, `git status`. */
export function commandFamily(command: string): string {
  const segments = splitTopLevel(commandKey(command));
  let at = 0;
  while (at < segments.length - 1 && segments[at]?.op === "|" && DATA_SOURCES.has(programName(tokenize(segments[at]?.text ?? "")[0] ?? ""))) at++;
  const first = segments[at]?.text ?? "";
  // Inline env assignments can lead any pipeline segment: `… | MSYS_NO_PATHCONV=1 vercel api …`.
  const tokens = tokenize(first);
  while (tokens.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0] as string)) tokens.shift();
  const head = tokens[0];
  if (head === undefined) return "";
  const t0 = programName(head);
  const t1 = tokens[1];
  const t2 = tokens[2];
  const isDlx = DLX_HOSTS.has(t0) && t1 === "dlx";
  if (RUNNERS.has(t0) || isDlx) {
    let j = isDlx ? 2 : 1;
    while (tokens[j]?.startsWith("-")) j++;
    const tool = tokens[j] !== undefined ? programName(tokens[j] as string) : "";
    const sub = isBareWord(tokens[j + 1]) ? ` ${tokens[j + 1]}` : "";
    return `${t0}${isDlx ? " dlx" : ""} ${tool}${sub}`.trim();
  }
  if (t1 === undefined) return t0;
  if (t0 === "git") {
    const { sub } = gitSubcommand(tokens);
    return sub === "" ? "git" : `git ${sub}`;
  }
  if (looksLikePath(t1)) return `${t0} ${t1.replace(/^.*[\\/]/, "")}`;
  if (INTERPRETER_FLAGS.has(t1.toLowerCase())) {
    return t1 === "-m" && t2 !== undefined ? `${t0} -m ${t2}` : `${t0} ${t1}`;
  }
  if (RUN_VERBS.has(t1) && isBareWord(t2)) return `${t0} ${t1} ${t2}`;
  return isBareWord(t1) ? `${t0} ${t1}` : t0;
}

function gitSubcommand(tokens: readonly string[]): { sub: string; args: readonly string[] } {
  let i = 1;
  while (i < tokens.length) {
    const t = tokens[i] as string;
    if (t === "-C" || t === "-c") i += 2;
    else if (t.startsWith("-")) i++;
    else return { sub: t, args: tokens.slice(i + 1) };
  }
  return { sub: "", args: [] };
}

function isReadOnlyGit(tokens: readonly string[]): boolean {
  const { sub, args } = gitSubcommand(tokens);
  if (GIT_READ_ONLY.has(sub)) return true;
  if (sub === "branch") return !args.some((a) => GIT_BRANCH_MUTATORS.has(a) || !a.startsWith("-"));
  if (sub === "remote") {
    const action = args.find((a) => !a.startsWith("-"));
    return action === undefined || action === "show" || action === "get-url";
  }
  if (sub === "config") return args.some((a) => a === "--get" || a === "--list" || a === "-l" || a === "--get-all");
  if (sub === "stash") return args[0] === "list" || args[0] === "show";
  return false;
}

function isReadOnlySegment(segment: string): boolean {
  const tokens = tokenize(segment);
  const prog = tokens[0] !== undefined ? programName(tokens[0]) : "";
  if (prog === "") return true;
  if (prog === "sed") return !tokens.some((t) => t.startsWith("-i") || t === "--in-place");
  if (prog === "find") return !tokens.some((t) => t === "-delete" || t === "-exec" || t === "-execdir" || t === "-ok");
  if (prog === "git") return isReadOnlyGit(tokens);
  return READ_ONLY.has(prog);
}

/** Conservative guess: true only when every segment is a known read-only command and nothing is written to a file. */
export function isReadOnlyCommand(command: string): boolean {
  if (command.includes("<<")) return false;
  const s = stripEnvAssignments(splitCdPrefix(command).rest);
  if (FILE_REDIRECT.test(s.replace(REDIRECT_NOISE, ""))) return false;
  return splitTopLevel(s)
    .filter((seg) => seg.text !== "")
    .every((seg) => isReadOnlySegment(seg.text));
}
