/**
 * Path normalization and project attribution.
 *
 * Transcripts mix every path dialect Windows can produce (`C:\x`, `C:/x`,
 * `/c/x` from Git Bash, `\\?\C:\x`). Everything is normalized to forward
 * slashes with an uppercase drive letter; comparisons use `pathKey`, which is
 * case-insensitive on Windows.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";

export const IS_WINDOWS: boolean = process.platform === "win32";

type Env = Readonly<Record<string, string | undefined>>;

export interface NormOptions {
  readonly base?: string | undefined;
  readonly windows?: boolean;
}

export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:\//.test(p) || p.startsWith("/");
}

function collapse(p: string): string {
  let prefix = "";
  let rest = p;
  const drive = /^([A-Za-z]:)(?:\/|$)/.exec(p);
  if (drive) {
    prefix = `${drive[1]}/`;
    rest = p.slice(drive[0].length);
  } else if (p.startsWith("//")) {
    prefix = "//";
    rest = p.slice(2);
  } else if (p.startsWith("/")) {
    prefix = "/";
    rest = p.slice(1);
  }
  const out: string[] = [];
  for (const seg of rest.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (prefix === "") out.push("..");
      continue;
    }
    out.push(seg);
  }
  const joined = prefix + out.join("/");
  return joined === "" ? "." : joined;
}

/** Normalize any path dialect to `C:/a/b` form (or `/a/b` on POSIX). Empty input → "". */
export function normPath(input: string, opts: NormOptions = {}): string {
  const windows = opts.windows ?? IS_WINDOWS;
  let p = input.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (p === "") return "";
  p = p.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
  if (windows) {
    p = p.replace(/^\/cygdrive\/([a-zA-Z])(?=\/|$)/, (_m, d: string) => `${d.toUpperCase()}:`);
    p = p.replace(/^\/([a-zA-Z])(?=\/|$)/, (_m, d: string) => `${d.toUpperCase()}:`);
    if (/^[A-Za-z]:$/.test(p)) p = `${p}/`;
  }
  // A drive letter marks a Windows path on any host (a Windows transcript read elsewhere).
  p = p.replace(/^([a-z]):(?=\/|$)/, (_m, d: string) => `${d.toUpperCase()}:`);
  if (p.startsWith("~")) return p;
  if (!isAbsolutePath(p) && opts.base !== undefined && opts.base !== "") {
    return normPath(`${normPath(opts.base, { windows })}/${p}`, { windows });
  }
  return collapse(p);
}

const DRIVE_PATH = /^[A-Z]:(?:\/|$)/;

/** Comparison key: normalized; case-insensitive on Windows and for drive-letter paths on any host. */
export function pathKey(p: string, windows: boolean = IS_WINDOWS): string {
  const n = normPath(p, { windows });
  return windows || DRIVE_PATH.test(n) ? n.toLowerCase() : n;
}

export function isUnder(child: string, parent: string, windows: boolean = IS_WINDOWS): boolean {
  const c = pathKey(child, windows);
  const p = pathKey(parent, windows);
  if (c === p) return true;
  return c.startsWith(p.endsWith("/") ? p : `${p}/`);
}

/** Parent directory of a normalized path, or null at a root. */
export function parentOf(path: string): string | null {
  if (path === "" || path === "/" || path === "." || /^[A-Za-z]:\/$/.test(path)) return null;
  const i = path.lastIndexOf("/");
  if (i < 0) return null;
  if (i === 2 && /^[A-Za-z]:/.test(path)) return path.slice(0, 3);
  if (i === 0) return "/";
  return path.slice(0, i);
}

export function baseName(path: string): string {
  const n = path.replace(/[\\/]+$/, "");
  const i = Math.max(n.lastIndexOf("/"), n.lastIndexOf("\\"));
  return i === -1 ? n : n.slice(i + 1);
}

export function userHome(env: Env, windows: boolean = IS_WINDOWS): string {
  const raw = windows ? env.USERPROFILE : env.HOME;
  return normPath(raw !== undefined && raw !== "" ? raw : homedir(), { windows });
}

/** Where maggi-cl keeps its index and run logs. Override with MAGGI_CL_HOME. */
export function maggiClHome(env: Env, windows: boolean = IS_WINDOWS): string {
  const override = env.MAGGI_CL_HOME;
  if (override !== undefined && override !== "") return normPath(override, { windows });
  return `${userHome(env, windows)}/.maggi-cl`;
}

/** Claude Code's config dir (transcripts live in <dir>/projects). Override with CLAUDE_CONFIG_DIR. */
export function claudeDir(env: Env, windows: boolean = IS_WINDOWS): string {
  const override = env.CLAUDE_CONFIG_DIR;
  if (override !== undefined && override !== "") return normPath(override, { windows });
  return `${userHome(env, windows)}/.claude`;
}

/** Temp dirs, scratchpads, and transcript storage are never "projects". Memory files are. */
export function isScratchPath(p: string, windows: boolean = IS_WINDOWS): boolean {
  const k = pathKey(p, windows).toLowerCase();
  if (k.includes("/.claude/projects/")) return !k.includes("/memory/");
  return (
    k.includes("/appdata/local/temp/") || k.startsWith("/tmp/") || k.includes("/scratchpad/") || k.includes("/tool-results/")
  );
}

export interface PathProbe {
  exists(path: string): boolean;
  /** Contents of a small regular file, or null (missing, a directory, too big, unreadable). */
  readText?(path: string): string | null;
}

const MAX_GIT_FILE_BYTES = 4096;

export const diskProbe: PathProbe = {
  exists: (p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  },
  readText: (p) => {
    try {
      const st = statSync(p);
      return st.isFile() && st.size <= MAX_GIT_FILE_BYTES ? readFileSync(p, "utf8") : null;
    } catch {
      return null;
    }
  },
};

/** `.git` file of a linked worktree: `gitdir: <main repo>/.git/worktrees/<name>`. */
const WORKTREE_GITDIR = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/][^\\/\r\n]+?\s*$/m;

const GIT_MARKER = ".git";
const STRONG_MARKERS = [
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "deno.json",
  "pom.xml",
  "build.gradle",
  "CMakeLists.txt",
  "Makefile",
  "CLAUDE.md",
  "AGENTS.md",
] as const;
const WEAK_MARKERS = [
  "README.md",
  "index.html",
  "requirements.txt",
  "setup.py",
  "build.py",
  "Dockerfile",
  "docker-compose.yml",
  ".gitignore",
  ".vscode",
] as const;
const STRONG_DEPTH = 6;
const WEAK_DEPTH = 3;
const FILE_LIKE = /\.[A-Za-z0-9]{1,8}$/;
/** Build-output and dependency dirs are never projects themselves. */
const ARTIFACT_DIRS = new Set(["node_modules", "dist", "build", "release", "out", "coverage", ".next", "target", "win-unpacked"]);

/**
 * Attributes a path to a project root: the nearest enclosing git repository,
 * else the nearest dir with a build/agent marker, else a weak marker, else the
 * path's own directory. Home itself is a valid answer; scratch paths are null.
 * Results and filesystem probes are memoized per resolver instance.
 */
export class ProjectResolver {
  private readonly cache = new Map<string, string | null>();
  private readonly probed = new Map<string, boolean>();
  private readonly homeKey: string;
  private readonly tilde: string;

  /**
   * @param tildeHome what a leading `~` meant to the shell that ran the command
   *   (Git Bash uses $HOME, which can differ from the user profile); defaults to `home`.
   */
  constructor(
    private readonly home: string,
    private readonly probe: PathProbe = diskProbe,
    private readonly windows: boolean = IS_WINDOWS,
    tildeHome?: string,
  ) {
    this.homeKey = pathKey(home, windows);
    this.tilde = tildeHome !== undefined && tildeHome !== "" ? normPath(tildeHome, { windows }) : home;
  }

  resolve(rawPath: string | null | undefined, base?: string | null): string | null {
    if (rawPath === null || rawPath === undefined || rawPath.trim() === "") return null;
    const trimmed = rawPath.trim().replace(/^(["'])(.*)\1$/, "$2");
    const expanded = /^~(?=$|[\\/])/.test(trimmed) ? `${this.tilde}${trimmed.slice(1)}` : trimmed;
    const p = normPath(expanded, { base: base ?? undefined, windows: this.windows });
    if (!isAbsolutePath(p) || isScratchPath(p, this.windows)) return null;
    const key = pathKey(p, this.windows);
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const result = this.compute(p, key);
    this.cache.set(key, result);
    return result;
  }

  private compute(p: string, key: string): string {
    if (key === this.homeKey) return this.home;
    const consumer = p.replace(/\/node_modules(?:\/.*)?$/i, "");
    const raw = FILE_LIKE.test(baseName(consumer)) ? (parentOf(consumer) ?? consumer) : consumer;
    const start = this.aboveArtifacts(raw);
    const chain = this.ancestors(start);
    for (const dir of chain) if (this.has(dir, GIT_MARKER)) return this.mainWorktree(dir);
    for (const dir of chain.slice(0, STRONG_DEPTH)) if (STRONG_MARKERS.some((m) => this.has(dir, m))) return dir;
    for (const dir of chain.slice(0, WEAK_DEPTH)) if (WEAK_MARKERS.some((m) => this.has(dir, m))) return dir;
    if (pathKey(start, this.windows) === this.homeKey) return this.home;
    return this.vanishedRoot(chain) ?? start;
  }

  /** Climb out of build-output/dependency dirs (`app/release/win-unpacked` → `app`). */
  private aboveArtifacts(dir: string): string {
    let cur = dir;
    for (;;) {
      const parent = parentOf(cur);
      if (parent === null || !ARTIFACT_DIRS.has(baseName(cur).toLowerCase())) return cur;
      cur = parent;
    }
  }

  /**
   * For a tree that no longer exists (a deleted worktree, a cleaned-up checkout),
   * attribute everything to its topmost missing directory — and fold that into a
   * sibling repository when it follows the `repo-feature` worktree naming and the
   * sibling has linked worktrees. Returns null when the start dir exists.
   */
  private vanishedRoot(chain: readonly string[]): string | null {
    const first = chain[0];
    if (first === undefined || this.exists(first)) return null;
    let top = first;
    for (const dir of chain) {
      if (this.exists(dir)) break;
      top = dir;
    }
    const parent = parentOf(top);
    // Directly under a drive root, the topmost missing dir is too coarse (it would merge unrelated trees).
    if (parent === null || parentOf(parent) === null) return null;
    const parts = baseName(top).split("-");
    for (let n = parts.length - 1; n >= 1; n--) {
      const sibling = `${parent}/${parts.slice(0, n).join("-")}`;
      if (this.has(sibling, `${GIT_MARKER}/worktrees`)) return sibling;
    }
    return top;
  }

  /** `start` and its ancestors, stopping before home and before the filesystem root. */
  private ancestors(start: string): string[] {
    const out: string[] = [];
    let cur: string | null = start;
    while (cur !== null) {
      if (pathKey(cur, this.windows) === this.homeKey) break;
      const parent = parentOf(cur);
      if (parent === null) break;
      out.push(cur);
      cur = parent;
    }
    return out;
  }

  /** A linked worktree belongs to its main repository; submodules and plain repos stay as they are. */
  private mainWorktree(dir: string): string {
    const text = this.probe.readText?.(`${dir}/${GIT_MARKER}`) ?? null;
    const m = text === null ? null : WORKTREE_GITDIR.exec(text);
    return m?.[1] !== undefined ? normPath(m[1], { windows: this.windows }) : dir;
  }

  private has(dir: string, marker: string): boolean {
    return this.exists(`${dir}/${marker}`);
  }

  private exists(path: string): boolean {
    const known = this.probed.get(path);
    if (known !== undefined) return known;
    const found = this.probe.exists(path);
    this.probed.set(path, found);
    return found;
  }
}
