import { describe, expect, test } from "bun:test";
import {
  commandFamily,
  commandKey,
  isReadOnlyCommand,
  programName,
  splitCdPrefix,
  splitTopLevel,
  tokenize,
} from "../../src/core/commands";

describe("splitCdPrefix", () => {
  test("peels cd prefixes joined by && or ;", () => {
    expect(splitCdPrefix("cd /c/gitrepos/app && npm test")).toEqual({ dir: "/c/gitrepos/app", rest: "npm test" });
    expect(splitCdPrefix('cd "C:/My Dir"; ls')).toEqual({ dir: "C:/My Dir", rest: "ls" });
    expect(splitCdPrefix("Set-Location -Path 'C:\\x'; Get-ChildItem")).toEqual({ dir: "C:\\x", rest: "Get-ChildItem" });
  });
  test("chains relative cds onto the previous dir", () => {
    expect(splitCdPrefix("cd /c/app && cd web && bun dev")).toEqual({ dir: "/c/app/web", rest: "bun dev" });
  });
  test("understands cmd's cd /d and the end-of-options marker", () => {
    expect(splitCdPrefix("cd /d C:\\gitrepos\\app && dir")).toEqual({ dir: "C:\\gitrepos\\app", rest: "dir" });
    expect(splitCdPrefix("cd -- /c/gitrepos/app && ls")).toEqual({ dir: "/c/gitrepos/app", rest: "ls" });
    expect(splitCdPrefix("cd /d && ls")).toEqual({ dir: "/d", rest: "ls" });
  });
  test("a bare cd is all prefix", () => {
    expect(splitCdPrefix("cd /c/app")).toEqual({ dir: "/c/app", rest: "" });
  });
  test("no cd leaves the command alone", () => {
    expect(splitCdPrefix("  npm test ")).toEqual({ dir: null, rest: "npm test" });
  });
});

describe("splitTopLevel / tokenize / programName", () => {
  test("respects quotes and does not split on fd redirects", () => {
    const segs = splitTopLevel('echo "a | b && c" 2>&1 | tail -5; git status || true');
    expect(segs.map((s) => s.text)).toEqual(['echo "a | b && c" 2>&1', "tail -5", "git status", "true"]);
    expect(segs.map((s) => s.op)).toEqual(["|", ";", "||", ""]);
  });
  test("tokenize unquotes words", () => {
    expect(tokenize(`grep -n "hello world" 'a b' c`)).toEqual(["grep", "-n", "hello world", "a b", "c"]);
  });
  test("programName strips dirs and Windows extensions", () => {
    expect(programName("C:\\x\\node_modules\\.bin\\vite.CMD")).toBe("vite");
    expect(programName("./scripts/run.sh")).toBe("run.sh");
  });
});

describe("commandKey", () => {
  test("strips cd, fd redirects, and trailing filters", () => {
    expect(commandKey("cd /c/app && bun test 2>&1 | tail -20")).toBe("bun test");
    expect(commandKey("npx tsc --noEmit 2>&1 | grep error | head -5")).toBe("npx tsc --noEmit");
  });
  test("strips trailing echo statements but keeps real chains", () => {
    expect(commandKey('bun test; echo "EXIT=$?"')).toBe("bun test");
    expect(commandKey("bun run build && bun test")).toBe("bun run build && bun test");
  });
  test("strips env assignments and the maggi-cl wrapper", () => {
    expect(commandKey("FOO=1 BAR='x y' npm run build")).toBe("npm run build");
    expect(commandKey('P="C:/x" && python $P/a.py')).toBe("python $P/a.py");
    expect(commandKey("maggi-cl run --budget 3000 -- npm test")).toBe("npm test");
    expect(commandKey('maggi-cl run "npm test && npm run lint"')).toBe("npm test && npm run lint");
  });
  test("still unwraps the former name, engram, found in older transcripts", () => {
    expect(commandKey("engram run --budget 3000 -- npm test")).toBe("npm test");
    expect(commandKey("C:/tools/engram.exe run -- bun test")).toBe("bun test");
  });
  test("unwraps timeout/time/nohup/nice/env wrappers", () => {
    expect(commandKey("timeout 500 npx playwright test --reporter=line")).toBe("npx playwright test --reporter=line");
    expect(commandKey("timeout -s KILL -k 5 30s bun test")).toBe("bun test");
    expect(commandKey("time nohup nice -n 5 make")).toBe("make");
    expect(commandKey("env -i A=1 B=2 node x.js")).toBe("node x.js");
    expect(commandKey("timeout")).toBe("timeout");
    expect(commandFamily("timeout 500 npx playwright test")).toBe("npx playwright test");
  });
  test("keeps only the first line of heredoc commands", () => {
    expect(commandKey("python - <<'EOF'\nprint(1)\nEOF")).toBe("python - <<'EOF'");
  });
  test("does not strip an in-place sed used as a filter target", () => {
    expect(commandKey("cat a | sed -i s/x/y/ b")).toBe("cat a | sed -i s/x/y/ b");
  });
});

describe("commandFamily", () => {
  test.each([
    ["cd /c/app && npm run build 2>&1 | tail", "npm run build"],
    ["bun test --coverage", "bun test"],
    ["npx -y vitest run src/a.test.ts", "npx vitest run"],
    ["npx tsc --noEmit", "npx tsc"],
    ["pnpm dlx prisma generate", "pnpm dlx prisma generate"],
    ["python build.py --fast", "python build.py"],
    ["python -m pytest -x", "python -m pytest"],
    ["python - <<'EOF'\nprint(1)\nEOF", "python -"],
    ["git -C /c/app status", "git status"],
    ["git --version", "git"],
    ["git status --short", "git status"],
    ["C:/x/node_modules/.bin/vite.cmd build", "vite build"],
    ["bun C:/tmp/profile.ts arg", "bun profile.ts"],
    ["Get-ChildItem -Path C:/x", "get-childitem"],
    ["echo '{\"a\":1}' | vercel api /v9/projects -X PATCH --input -", "vercel api"],
    ["cat body.json | curl -d @- https://x.dev", "curl"],
    ["echo '{}' | MSYS_NO_PATHCONV=1 vercel api /v9/x --input -", "vercel api"],
    ["ls", "ls"],
    ["", ""],
  ])("%s → %s", (cmd, family) => {
    expect(commandFamily(cmd)).toBe(family);
  });
});

describe("isReadOnlyCommand", () => {
  test.each([
    ["ls -la", true],
    ["cd /c/app && cat a.txt | grep x | head -3", true],
    ["sed -n '10,20p' a.ts", true],
    ["git -C /c/app log --oneline -5", true],
    ["git status && git diff", true],
    ["git branch -a", true],
    ["git remote -v", true],
    ["git config --get user.name", true],
    ["grep -rn foo src 2>/dev/null", true],
    ["Get-ChildItem C:/x | Select-Object -First 5", true],
    ["sed -i 's/a/b/' x.ts", false],
    ["echo hi > out.txt", false],
    ["cat >> notes.md <<EOF\nx\nEOF", false],
    ["git commit -m x", false],
    ["git branch feature", false],
    ["git remote add origin x", false],
    ["git stash", false],
    ["npm install", false],
    ["find . -name '*.tmp' -delete", false],
    ["python -c 'print(1)'", false],
  ])("%s → %s", (cmd, expected) => {
    expect(isReadOnlyCommand(cmd)).toBe(expected);
  });
});
