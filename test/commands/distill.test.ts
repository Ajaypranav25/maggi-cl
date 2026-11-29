import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "../../src/core/args";
import { UsageError } from "../../src/core/io";
import { command } from "../../src/commands/distill";
import { makeTempDir, memoryIO, type MemoryIO, type TempDir } from "../helpers";

let tmp: TempDir;
beforeEach(() => {
  tmp = makeTempDir("maggi-cl-distill-");
});
afterEach(() => tmp.cleanup());

async function distillCmd(argv: readonly string[], stdin?: string): Promise<{ code: number; io: MemoryIO }> {
  const target = memoryIO({ cwd: tmp.path, ...(stdin !== undefined ? { stdin } : {}) });
  const code = await command.main(parseArgs(argv, command.spec), target);
  return { code, io: target };
}

const big = [...Array.from({ length: 3000 }, (_, i) => `Compiling crate-${i} v0.${i}.0`), "error: linking failed", "Build failed"].join("\n");

describe("maggi-cl distill", () => {
  test("distills stdin and prints a stats line when it elided anything", async () => {
    // Act
    const { code, io } = await distillCmd(["--budget", "200"], big);
    // Assert
    expect(code).toBe(0);
    expect(io.stdout[0]).toMatch(/^\[distill\] 3,002 lines → \d+ shown · ~\d+ tokens$/);
    expect(io.stdout[1]).toContain("error: linking failed");
  });

  test("small input passes through without a stats line", async () => {
    const { io } = await distillCmd([], "just one line\n");
    expect(io.stdout).toEqual(["just one line"]);
  });

  test("reads a file relative to the cwd", async () => {
    writeFileSync(join(tmp.path, "out.log"), big);
    const { io } = await distillCmd(["out.log", "-b", "200"]);
    expect(io.stdout[1]).toContain("Build failed");
  });

  test("a missing file exits 1", async () => {
    const { code, io } = await distillCmd(["nope.log"]);
    expect(code).toBe(1);
    expect(io.stderr[0]).toContain("cannot read");
  });

  test("no file and an interactive stdin is a usage error", async () => {
    await expect(distillCmd([])).rejects.toBeInstanceOf(UsageError);
    await expect(distillCmd(["a", "b"], "")).rejects.toBeInstanceOf(UsageError);
  });

  test("empty stdin prints nothing", async () => {
    const { code, io } = await distillCmd(["-"], "");
    expect(code).toBe(0);
    expect(io.stdout).toEqual([]);
  });
});
