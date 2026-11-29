import { describe, expect, test } from "bun:test";
import {
  baseName,
  claudeDir,
  maggiClHome,
  isScratchPath,
  isUnder,
  normPath,
  parentOf,
  pathKey,
  ProjectResolver,
  userHome,
  type PathProbe,
} from "../../src/core/paths";

const W = { windows: true } as const;

describe("normPath", () => {
  test("converts backslashes and uppercases the drive", () => {
    expect(normPath("c:\\Users\\me\\x.ts", W)).toBe("C:/Users/me/x.ts");
  });
  test("maps Git Bash and cygwin drive prefixes", () => {
    expect(normPath("/c/gitrepos/app", W)).toBe("C:/gitrepos/app");
    expect(normPath("/cygdrive/d/data", W)).toBe("D:/data");
    expect(normPath("/c", W)).toBe("C:/");
  });
  test("keeps POSIX paths intact when not on Windows", () => {
    expect(normPath("/c/gitrepos", { windows: false })).toBe("/c/gitrepos");
    expect(normPath("/usr/lib/../bin/", { windows: false })).toBe("/usr/bin");
  });
  test("maps verbatim UNC paths to //server/share", () => {
    expect(normPath("\\\\?\\UNC\\server\\share\\repo\\a.ts", { base: "C:/Users/me", windows: true })).toBe("//server/share/repo/a.ts");
  });
  test("strips verbatim prefix, quotes, dot segments, trailing slash", () => {
    expect(normPath("\\\\?\\C:\\a\\.\\b\\..\\c\\", W)).toBe("C:/a/c");
    expect(normPath('"C:/My Dir/x"', W)).toBe("C:/My Dir/x");
  });
  test("resolves relative paths against a base", () => {
    expect(normPath("src/../lib/a.ts", { base: "C:\\repo", windows: true })).toBe("C:/repo/lib/a.ts");
  });
  test("leaves tilde paths and empty input alone", () => {
    expect(normPath("~/x", W)).toBe("~/x");
    expect(normPath("   ", W)).toBe("");
    expect(normPath("a/../..", W)).toBe("..");
  });
  test("does not mistake /tmp or /usr for drives", () => {
    expect(normPath("/tmp/x", W)).toBe("/tmp/x");
  });
});

describe("pathKey / isUnder / parentOf / baseName", () => {
  test("pathKey is case-insensitive on Windows, and for drive-letter paths on any host", () => {
    expect(pathKey("C:\\Repo\\A", true)).toBe("c:/repo/a");
    expect(pathKey("/Repo/A", false)).toBe("/Repo/A");
    expect(pathKey("c:\\app\\A.ts", false)).toBe(pathKey("C:/app/a.ts", false));
    expect(normPath("c:\\app", { windows: false })).toBe("C:/app");
  });
  test("isUnder matches self, children, and roots but not prefixes", () => {
    expect(isUnder("C:/repo/src/a.ts", "c:\\REPO", true)).toBe(true);
    expect(isUnder("C:/repo", "C:/repo", true)).toBe(true);
    expect(isUnder("C:/repository", "C:/repo", true)).toBe(false);
    expect(isUnder("C:/x", "C:/", true)).toBe(true);
  });
  test("parentOf walks up and stops at roots", () => {
    expect(parentOf("C:/a/b")).toBe("C:/a");
    expect(parentOf("C:/a")).toBe("C:/");
    expect(parentOf("C:/")).toBeNull();
    expect(parentOf("/a")).toBe("/");
    expect(parentOf("/")).toBeNull();
    expect(parentOf("relative")).toBeNull();
  });
  test("baseName handles both separators", () => {
    expect(baseName("C:\\a\\b.ts")).toBe("b.ts");
    expect(baseName("/a/b/")).toBe("b");
  });
});

describe("homes", () => {
  test("userHome prefers USERPROFILE on Windows, HOME elsewhere", () => {
    expect(userHome({ USERPROFILE: "C:\\Users\\me", HOME: "D:\\weird" }, true)).toBe("C:/Users/me");
    expect(userHome({ HOME: "/home/me" }, false)).toBe("/home/me");
  });
  test("maggiClHome and claudeDir honor overrides", () => {
    const env = { USERPROFILE: "C:\\Users\\me" };
    expect(maggiClHome(env, true)).toBe("C:/Users/me/.maggi-cl");
    expect(maggiClHome({ ...env, MAGGI_CL_HOME: "D:\\eng" }, true)).toBe("D:/eng");
    expect(claudeDir(env, true)).toBe("C:/Users/me/.claude");
    expect(claudeDir({ ...env, CLAUDE_CONFIG_DIR: "E:/cc" }, true)).toBe("E:/cc");
  });
});

describe("isScratchPath", () => {
  test("temp, scratchpad, tool-results and transcript dirs are scratch", () => {
    expect(isScratchPath("C:/Users/me/AppData/Local/Temp/claude/x/scratchpad/a.ts", true)).toBe(true);
    expect(isScratchPath("/tmp/build.log", true)).toBe(true);
    expect(isScratchPath("C:/Users/me/.claude/projects/C--Users-me/abc.jsonl", true)).toBe(true);
  });
  test("memory files and real repos are not scratch", () => {
    expect(isScratchPath("C:/Users/me/.claude/projects/C--Users-me/memory/x.md", true)).toBe(false);
    expect(isScratchPath("C:/gitrepos/app/src/a.ts", true)).toBe(false);
  });
});

function fakeProbe(existing: readonly string[]): PathProbe & { calls: number } {
  const set = new Set(existing.map((p) => p.toLowerCase()));
  const probe = {
    calls: 0,
    exists(p: string): boolean {
      probe.calls++;
      return set.has(p.toLowerCase());
    },
  };
  return probe;
}

describe("ProjectResolver", () => {
  const home = "C:/Users/me";

  test("finds the enclosing git root", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/gitrepos/app/.git", "C:/gitrepos/app/pkg/package.json"]), true);
    expect(r.resolve("c:\\gitrepos\\app\\pkg\\src\\x.ts")).toBe("C:/gitrepos/app");
    expect(r.resolve("/c/gitrepos/app")).toBe("C:/gitrepos/app");
  });
  test("falls back to the nearest strong marker, then a weak marker", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/work/tool/pyproject.toml", "C:/notes/site/index.html"]), true);
    expect(r.resolve("C:/work/tool/src/mod/a.py")).toBe("C:/work/tool");
    expect(r.resolve("C:/notes/site/css/a.css")).toBe("C:/notes/site");
  });
  test("falls back to the containing directory of a file", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/Users/me/Downloads", "C:/data", "C:/data/dump"]), true);
    expect(r.resolve("C:/Users/me/Downloads/report.pdf")).toBe("C:/Users/me/Downloads");
    expect(r.resolve("C:/data/dump")).toBe("C:/data/dump");
  });
  test("a vanished tree is attributed to its topmost missing directory", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/gitrepos"]), true);
    expect(r.resolve("C:/gitrepos/old-thing/desktop/e2e/a.spec.ts")).toBe("C:/gitrepos/old-thing");
    expect(r.resolve("C:/gitrepos/old-thing/src")).toBe("C:/gitrepos/old-thing");
  });
  test("but never groups a vanished tree at a drive-root child, which would merge unrelated projects", () => {
    const r = new ProjectResolver(home, fakeProbe([]), true);
    expect(r.resolve("C:/fixture/alpha/app.ts")).toBe("C:/fixture/alpha");
    expect(r.resolve("C:/fixture/beta/app.ts")).toBe("C:/fixture/beta");
  });
  test("a vanished repo-feature dir folds into a sibling repo that has linked worktrees", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/gitrepos", "C:/gitrepos/app/.git", "C:/gitrepos/app/.git/worktrees"]), true);
    expect(r.resolve("C:/gitrepos/app-desk-shell/desktop/src/main.ts")).toBe("C:/gitrepos/app");
    expect(r.resolve("C:/gitrepos/other-thing/x.ts")).toBe("C:/gitrepos/other-thing");
  });
  test("dependency and build-output dirs are never projects", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/gitrepos", "C:/gitrepos/app", "C:/gitrepos/app/desktop/package.json"]), true);
    expect(r.resolve("C:/gitrepos/app/desktop/node_modules/electron/dist/index.js")).toBe("C:/gitrepos/app/desktop");
    expect(r.resolve("C:/gitrepos/app/release/win-unpacked/app.exe")).toBe("C:/gitrepos/app");
  });
  test("expands a leading ~ with the shell's home, which may differ from the profile", () => {
    const r = new ProjectResolver(home, fakeProbe(["D:/bashhome/proj/.git"]), true, "D:\\bashhome");
    expect(r.resolve("~/proj/src/a.ts")).toBe("D:/bashhome/proj");
    const plain = new ProjectResolver(home, fakeProbe(["C:/Users/me/proj/.git"]), true);
    expect(plain.resolve("~/proj")).toBe("C:/Users/me/proj");
    expect(plain.resolve("~notauser/x")).toBeNull();
  });
  test("home itself and files directly in home resolve to home", () => {
    const r = new ProjectResolver(home, fakeProbe([]), true);
    expect(r.resolve("C:\\Users\\me")).toBe(home);
    expect(r.resolve("C:/Users/me/notes.txt")).toBe(home);
  });
  test("never treats home or the drive root as a git root", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/Users/me/.git", "C:/.git"]), true);
    expect(r.resolve("C:/Users/me/proj/a.ts")).toBe("C:/Users/me/proj");
  });
  test("resolves relative paths against a base and rejects scratch/relative/empty", () => {
    const r = new ProjectResolver(home, fakeProbe(["C:/gitrepos/app/.git"]), true);
    expect(r.resolve("src/a.ts", "C:/gitrepos/app")).toBe("C:/gitrepos/app");
    expect(r.resolve("src/a.ts")).toBeNull();
    expect(r.resolve("C:/Users/me/AppData/Local/Temp/x.ts")).toBeNull();
    expect(r.resolve("")).toBeNull();
    expect(r.resolve(null)).toBeNull();
  });
  test("folds linked worktrees into their main repository but leaves submodules alone", () => {
    const files: Record<string, string> = {
      "c:/gitrepos/app-feat/.git": "gitdir: C:/gitrepos/app/.git/worktrees/app-feat\n",
      "c:/gitrepos/app/vendor/lib/.git": "gitdir: ../../.git/modules/lib\n",
    };
    const probe: PathProbe = {
      exists: (p) => p.toLowerCase().endsWith("/.git") && ["c:/gitrepos/app/.git", ...Object.keys(files)].includes(p.toLowerCase()),
      readText: (p) => files[p.toLowerCase()] ?? null,
    };
    const r = new ProjectResolver(home, probe, true);
    expect(r.resolve("C:/gitrepos/app-feat/src/x.ts")).toBe("C:/gitrepos/app");
    expect(r.resolve("C:/gitrepos/app/vendor/lib/a.c")).toBe("C:/gitrepos/app/vendor/lib");
    expect(r.resolve("C:/gitrepos/app/src/y.ts")).toBe("C:/gitrepos/app");
  });
  test("memoizes results and probes", () => {
    const probe = fakeProbe(["C:/gitrepos/app/.git"]);
    const r = new ProjectResolver(home, probe, true);
    r.resolve("C:/gitrepos/app/src/a.ts");
    const after = probe.calls;
    r.resolve("C:/gitrepos/app/src/a.ts");
    r.resolve("C:/gitrepos/app/src/b.ts");
    expect(probe.calls).toBe(after);
  });
});
