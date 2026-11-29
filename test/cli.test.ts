import { describe, expect, test } from "bun:test";
import { overview, runCli } from "../src/cli";
import { VERSION } from "../src/version";
import { memoryIO } from "./helpers";

describe("cli dispatcher", () => {
  test("no args prints the grouped overview", async () => {
    const io = memoryIO();
    expect(await runCli([], io)).toBe(0);
    expect(io.text()).toBe(overview());
    expect(io.text()).toContain("memory");
    expect(io.text()).toContain("run");
  });
  test("version", async () => {
    const io = memoryIO();
    expect(await runCli(["--version"], io)).toBe(0);
    expect(io.text()).toBe(`maggi-cl ${VERSION}`);
  });
  test("help <command> and <command> --help render the command help", async () => {
    const a = memoryIO();
    expect(await runCli(["help", "log"], a)).toBe(0);
    expect(a.text()).toContain("maggi-cl log —");
    const b = memoryIO();
    expect(await runCli(["log", "--help"], b)).toBe(0);
    expect(b.text()).toBe(a.text());
  });
  test("run only treats a leading --help as its own help", async () => {
    const io = memoryIO();
    expect(await runCli(["run", "--help"], io)).toBe(0);
    expect(io.text()).toContain("maggi-cl run —");
  });
  test("unknown command exits 2 with the overview on stderr", async () => {
    const io = memoryIO();
    expect(await runCli(["frobnicate"], io)).toBe(2);
    expect(io.stderr.join("\n")).toContain('unknown command "frobnicate"');
  });
  test("usage errors exit 2 with a help hint", async () => {
    const io = memoryIO();
    expect(await runCli(["log", "--bogus"], io)).toBe(2);
    expect(io.stderr.join("\n")).toContain("maggi-cl help log");
  });
});
