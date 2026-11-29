import { describe, expect, test } from "bun:test";
import { UsageError } from "../../src/core/io";
import { buildInvocation, childEnv, findBash, isShellName, msvcrtQuote, ps51NativeArg, quoteArg, quoteCmdArg, type ShellHost } from "../../src/runner/shell";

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

  test("cmd MSVCRT-quotes specials, then caret-escapes every metacharacter", () => {
    expect(quoteArg("x", "cmd")).toBe("x");
    expect(quoteArg("a&b", "cmd")).toBe('^"a^&b^"');
    expect(quoteArg('say "hi"', "cmd")).toBe('^"say^ \\^"hi\\^"^"');
    expect(quoteArg("100%", "cmd")).toBe('^"100^%^"');
    expect(quoteArg("", "cmd")).toBe('^"^"');
  });

  test("msvcrtQuote doubles backslashes only before a quote or the end", () => {
    expect(msvcrtQuote("C:\\my dir\\")).toBe('"C:\\my dir\\\\"');
    expect(msvcrtQuote('d"d')).toBe('"d\\"d"');
    expect(msvcrtQuote('a\\"b')).toBe('"a\\\\\\"b"');
    expect(msvcrtQuote("a\\b")).toBe('"a\\b"');
  });

  test("batch-file targets get a second round of carets", () => {
    expect(quoteCmdArg("a&b", true)).toBe('^^^"a^^^&b^^^"');
  });

  test("ps51NativeArg pre-escapes quotes, empty strings and trailing backslashes", () => {
    expect(ps51NativeArg("")).toBe('""');
    expect(ps51NativeArg('d"d')).toBe('d\\"d');
    expect(ps51NativeArg("C:\\my dir\\")).toBe("C:\\my dir\\\\");
    expect(ps51NativeArg("tail\\")).toBe("tail\\");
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
    expect(inv.argv).toEqual(["C:\\Windows\\system32\\cmd.exe", "/d", "/s", "/c", '"echo ^"a^ b^""']);
    expect(inv.display).toBe('echo "a b"');
    expect(inv.verbatim).toBe(true);
  });

  test("cmd quotes a program path with spaces and double-escapes batch targets", () => {
    const h = host({ which: (c) => (c === "npm" ? "C:\\node\\npm.cmd" : null) });
    expect(buildInvocation(["C:\\Program Files\\x.exe", "a"], "cmd", h).argv[4]).toBe('""C:\\Program Files\\x.exe" a"');
    expect(buildInvocation(["npm", "a&b"], "cmd", h).argv[4]).toBe('"npm ^^^"a^^^&b^^^""');
  });

  test("cmd rejects line breaks, which would cut the command short", () => {
    expect(() => buildInvocation(["node", "-e", "a\nb"], "cmd", host())).toThrow(UsageError);
    expect(() => buildInvocation(["echo a\r\necho b"], "cmd", host())).toThrow("line break");
    expect(() => buildInvocation(["node", "-e", "a\nb"], "bash", host())).not.toThrow();
  });

  test("powershell uses the call operator for a quoted program and passes native exit codes", () => {
    const inv = buildInvocation(["C:\\Program Files\\nodejs\\node.exe", "-v"], "powershell", host());
    const script = inv.argv[4] as string;
    expect(script).toStartWith("& 'C:\\Program Files\\nodejs\\node.exe' -v\n");
    expect(script).toContain("exit $LASTEXITCODE");
    expect(buildInvocation(["node", "-v"], "powershell", host()).argv[4]).toStartWith("node -v\n");
  });

  test("auto uses /bin/sh on POSIX", () => {
    const inv = buildInvocation(["ls", "-la"], "auto", host({ windows: false }));
    expect(inv.argv).toEqual(["/bin/sh", "-c", "ls -la"]);
  });

  test("powershell gets -NoProfile -NonInteractive -Command", () => {
    const inv = buildInvocation(["Get-ChildItem"], "powershell", host());
    expect(inv.argv.slice(0, 4)).toEqual(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command"]);
    expect(inv.argv[4]).toStartWith("Get-ChildItem\n$__maggiClOk = $?;");
    expect(inv.display).toBe("Get-ChildItem");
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

describe.skipIf(process.platform !== "win32")("real round-trips on Windows", () => {
  const PRINTER = "console.log(JSON.stringify(process.argv.slice(1)))";
  const hostNow = (): ShellHost => ({
    env: process.env,
    windows: true,
    which: (c) => Bun.which(c),
    exists: (p) => Bun.file(p).size > 0,
  });

  /** Run `bun -e PRINTER -- ...args` through the given shell and parse the printed argv. */
  function roundTrip(args: readonly string[], shell: "cmd" | "powershell"): string[] {
    const inv = buildInvocation([process.execPath, "-e", PRINTER, ...args], shell, hostNow());
    const proc = Bun.spawnSync([...inv.argv], { windowsVerbatimArguments: inv.verbatim, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
    const out = proc.stdout.toString().trim();
    return JSON.parse(out.split("\n").pop() ?? "[]") as string[];
  }

  const TRICKY = ["C:\my dir\\", "d\"d", "tail\\\\", "100%", "%PATH%", "a&b", "x|y", "^caret", "!bang!", "", "a b \"c d\" e\\", "(paren)", "semi;colon"];

  test("cmd passes every tricky argument through unchanged", () => {
    expect(roundTrip(TRICKY, "cmd")).toEqual(TRICKY);
  });

  test("Windows PowerShell 5.1 passes embedded quotes, empty strings and trailing backslashes unchanged", () => {
    const args = ["d\"d", "", "C:\my dir\\", "say \"hi there\"", "x\\\"y", "tail\\\\", "it's", "$env:PATH", "a b"];
    expect(roundTrip(args, "powershell")).toEqual(args);
  }, 20000);

  test("powershell passes a native exit code through", () => {
    const inv = buildInvocation([process.execPath, "-e", "process.exit(3)"], "powershell", hostNow());
    expect(Bun.spawnSync([...inv.argv]).exitCode).toBe(3);
  }, 20000);
});
