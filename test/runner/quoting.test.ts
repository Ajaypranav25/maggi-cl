/**
 * Round-trip quoting through the real shells (review findings R1#1, R1#5):
 * every argv element must reach the child byte-for-byte, nothing may expand,
 * and native exit codes must pass through.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli";
import { makeTempDir, memoryIO, type TempDir } from "../helpers";

const WINDOWS = process.platform === "win32";
const BUN = process.execPath;
let tmp: TempDir;
let printer: string;

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-quoting-");
  printer = join(tmp.path, "argv.js");
  writeFileSync(printer, "console.log(JSON.stringify(process.argv.slice(2)));\n");
});

afterAll(() => {
  tmp.cleanup();
});

async function roundTrip(shell: string, args: readonly string[]): Promise<{ code: number; argv: unknown }> {
  const io = memoryIO({ cwd: tmp.path, env: { ...process.env, MAGGI_CL_HOME: join(tmp.path, "home"), MAGGI_CL_NO_DEJA: "1" } });
  const code = await runCli(["run", "--full", "--shell", shell, "--", BUN, printer, ...args], io);
  const json = io.stdout.flatMap((chunk) => chunk.split("\n")).find((l) => l.startsWith('["') || l === "[]");
  return { code, argv: json === undefined ? io.text() : JSON.parse(json) };
}

async function exitCode(shell: string): Promise<number> {
  const io = memoryIO({ cwd: tmp.path, env: { ...process.env, MAGGI_CL_HOME: join(tmp.path, "home"), MAGGI_CL_NO_DEJA: "1" } });
  return runCli(["run", "--shell", shell, "--", BUN, "-e", "process.exit(3)"], io);
}

const HOSTILE = ["C:\\my dir\\", "next", 'd"d', "tail\\\\", "100%", "%PATH%", "a&b", "x|y", "^caret", "!bang!", "", "two words", "(paren)"];

describe.skipIf(!WINDOWS)("cmd.exe", () => {
  test("every argv element arrives intact; nothing expands", async () => {
    const r = await roundTrip("cmd", HOSTILE);
    expect(r.argv).toEqual(HOSTILE);
    expect(r.code).toBe(0);
  });
  test("native exit codes pass through", async () => {
    expect(await exitCode("cmd")).toBe(3);
  });
  test("a line break inside an argument is refused instead of silently truncating", async () => {
    const io = memoryIO({ cwd: tmp.path, env: { ...process.env, MAGGI_CL_HOME: join(tmp.path, "home") } });
    expect(await runCli(["run", "--shell", "cmd", "--", "echo", "l1\necho injected"], io)).toBe(2);
    expect(io.stderr.join("\n")).toContain("cannot pass a line break");
  });
});

describe.skipIf(!WINDOWS)("Windows PowerShell", () => {
  test("argv with quotes, spaces, empties and trailing backslashes arrives intact", async () => {
    const args = ['d"d', "x y", "", "C:\\my dir\\", "plain", "100%", "a&b", "$notavar"];
    const r = await roundTrip("powershell", args);
    expect(r.argv).toEqual(args);
  });
  test("native exit codes pass through instead of collapsing to 1", async () => {
    expect(await exitCode("powershell")).toBe(3);
  });
});

describe("bash (reference)", () => {
  const hasBash = !WINDOWS || Bun.which("bash") !== null;
  test.skipIf(!hasBash)("every argv element arrives intact (and nothing executes)", async () => {
    // Known MSYS quirk, outside maggi-cl: Git Bash halves a trailing backslash pair ("tail\\\\")
    // when it rebuilds a native program's command line. Use --shell cmd or none for such args.
    const args = HOSTILE.filter((a) => a !== "" && !(WINDOWS && a.endsWith("\\\\")));
    const r = await roundTrip(WINDOWS ? "bash" : "sh", [...args, "$(echo pwned)", "`id`", "a;b"]);
    expect(r.argv).toEqual([...args, "$(echo pwned)", "`id`", "a;b"]);
  });
});
