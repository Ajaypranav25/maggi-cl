import { describe, expect, test } from "bun:test";
import { buildInvocation, childEnv, findBash, isShellName, quoteArg, type ShellHost } from "../../src/runner/shell";

function host(over: Partial<ShellHost> & { files?: readonly string[] } = {}): ShellHost {
  const files = new Set(over.files ?? []);
  return {
    env: over.env ?? {},
    windows: over.windows ?? true,
    which: over.which ?? (() => null),
    exists: over.exists ?? ((p) => files.has(p)),
  };
}

describe("quoteArg", () => {
  test("posix shells single-quote anything unsafe", () => {
    expect(quoteArg("plain-arg", "bash")).toBe("plain-arg");
    expect(quoteArg("a b", "sh")).toBe("'a b'");
    expect(quoteArg("it's", "bash")).toBe(`'it'\\''s'`);
    expect(quoteArg("", "bash")).toBe("''");
  });

  test("cmd double-quotes specials and doubles inner quotes", () => {
    expect(quoteArg("x", "cmd")).toBe("x");
    expect(quoteArg("a&b", "cmd")).toBe('"a&b"');
    expect(quoteArg('say "hi"', "cmd")).toBe('"say ""hi"""');
  });

  test("powershell single-quotes and doubles inner single quotes", () => {
    expect(quoteArg("C:\\x\\y.txt", "powershell")).toBe("C:\\x\\y.txt");
    expect(quoteArg("it's here", "pwsh")).toBe("'it''s here'");
    expect(quoteArg("raw", "none")).toBe("raw");
  });
});

describe("findBash", () => {
  test("skips the WSL launcher in System32 and scans PATH for Git Bash", () => {
    const h = host({
      which: () => "C:\\Windows\\System32\\bash.exe",
      env: { PATH: "C:\\Windows\\System32;C:\\Git\\usr\\bin" },
      files: ["C:\\Git\\usr\\bin\\bash.exe", "C:\\Windows\\System32\\bash.exe"],
    });
    expect(findBash(h)).toBe("C:\\Git\\usr\\bin\\bash.exe");
  });

  test("falls back to the default Git install, else null", () => {
    expect(findBash(host({ files: ["C:/Program Files/Git/bin/bash.exe"] }))).toBe("C:/Program Files/Git/bin/bash.exe");
    expect(findBash(host())).toBeNull();
  });

  test("on POSIX, PATH lookup is trusted", () => {
    expect(findBash(host({ windows: false, which: () => "/usr/bin/bash" }))).toBe("/usr/bin/bash");
  });
});

describe("buildInvocation", () => {
  const gitBash = host({ env: { MSYSTEM: "MINGW64" }, which: () => "C:\\Git\\usr\\bin\\bash.exe" });

  test("auto picks bash inside Git Bash and passes one string through", () => {
    const inv = buildInvocation(["npm test && npm run lint"], "auto", gitBash);
    expect(inv).toEqual({ argv: ["C:\\Git\\usr\\bin\\bash.exe", "-c", "npm test && npm run lint"], shell: "bash", display: "npm test && npm run lint", verbatim: false });
  });

  test("auto picks cmd on plain Windows, quoting argv and passing it verbatim", () => {
    const inv = buildInvocation(["echo", "a b"], "auto", host({ env: { ComSpec: "C:\\Windows\\system32\\cmd.exe" } }));
    expect(inv.shell).toBe("cmd");
    expect(inv.argv).toEqual(["C:\\Windows\\system32\\cmd.exe", "/d", "/s", "/c", '"echo "a b""']);
    expect(inv.verbatim).toBe(true);
  });

  test("auto uses /bin/sh on POSIX", () => {
    const inv = buildInvocation(["ls", "-la"], "auto", host({ windows: false }));
    expect(inv.argv).toEqual(["/bin/sh", "-c", "ls -la"]);
  });

  test("powershell gets -NoProfile -NonInteractive -Command", () => {
    const inv = buildInvocation(["Get-ChildItem"], "powershell", host());
    expect(inv.argv).toEqual(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Get-ChildItem"]);
  });

  test("none spawns argv directly, tokenizing a single string", () => {
    expect(buildInvocation(['git log -n "3"'], "none", host()).argv).toEqual(["git", "log", "-n", "3"]);
    const multi = buildInvocation(["python", "-c", "print('x y')"], "none", host());
    expect(multi.argv).toEqual(["python", "-c", "print('x y')"]);
    expect(multi.display).toBe(`python -c 'print('\\''x y'\\'')'`);
  });

  test("sh and pwsh resolve programs too", () => {
    expect(buildInvocation(["x"], "sh", host({ windows: false })).argv[0]).toBe("/bin/sh");
    expect(buildInvocation(["x"], "pwsh", host()).argv[0]).toBe("pwsh");
    expect(buildInvocation(["x"], "bash", host()).argv[0]).toBe("bash");
  });
});

describe("childEnv and isShellName", () => {
  test("adds color and encoding defaults without overriding the caller", () => {
    const env = childEnv({ FORCE_COLOR: "1", HOME: "/h", EMPTY: undefined });
    expect(env).toMatchObject({ FORCE_COLOR: "1", NO_COLOR: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", HOME: "/h" });
    expect("EMPTY" in env).toBe(false);
  });

  test("recognizes valid shell names only", () => {
    expect(isShellName("pwsh")).toBe(true);
    expect(isShellName("zsh")).toBe(false);
  });
});
