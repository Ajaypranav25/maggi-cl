import { describe, expect, test } from "bun:test";
import { flagBool, flagNumber, flagString, parseArgs, renderHelp } from "../../src/core/args";
import { UsageError, type CommandSpec } from "../../src/core/io";

const spec: CommandSpec = {
  name: "demo",
  group: "admin",
  summary: "demo command",
  usage: ["demo [flags] <thing>"],
  flags: {
    budget: { type: "number", alias: "b", default: 2000, describe: "token budget" },
    full: { type: "boolean", describe: "show all" },
    kind: { type: "string", alias: "k", describe: "filter by kind" },
  },
  details: "examples:\n  maggi-cl demo x",
};

describe("parseArgs", () => {
  test("applies defaults", () => {
    const a = parseArgs([], spec);
    expect(a.flags.budget).toBe(2000);
    expect(a.flags.full).toBeUndefined();
    expect(a.positionals).toEqual([]);
  });
  test("parses long, inline, alias, and boolean forms", () => {
    const a = parseArgs(["x", "--budget", "500", "-k=ignored-literal", "--full", "y"], spec);
    expect(a.positionals).toEqual(["x", "-k=ignored-literal", "y"]);
    expect(flagNumber(a, "budget")).toBe(500);
    expect(flagBool(a, "full")).toBe(true);
    const b = parseArgs(["--budget=42", "-k", "edit", "--full=false"], spec);
    expect(flagNumber(b, "budget")).toBe(42);
    expect(flagString(b, "kind")).toBe("edit");
    expect(flagBool(b, "full")).toBe(false);
  });
  test("supports --no-<bool> and negative numbers as values", () => {
    const a = parseArgs(["--full", "--no-full", "--budget", "-5"], spec);
    expect(flagBool(a, "full")).toBe(false);
    expect(flagNumber(a, "budget")).toBe(-5);
  });
  test("collects everything after -- into rest", () => {
    const a = parseArgs(["--full", "--", "npm", "test", "--watch"], spec);
    expect(a.rest).toEqual(["npm", "test", "--watch"]);
  });
  test("stopAtFirstPositional hands the remainder over verbatim", () => {
    const a = parseArgs(["-b", "10", "npm", "test", "--watch"], { ...spec, stopAtFirstPositional: true });
    expect(a.rest).toEqual(["npm", "test", "--watch"]);
    expect(flagNumber(a, "budget")).toBe(10);
  });
  test("rejects unknown flags, missing values, bad numbers and bad booleans", () => {
    expect(() => parseArgs(["--nope"], spec)).toThrow(UsageError);
    expect(() => parseArgs(["--kind"], spec)).toThrow("needs a value");
    expect(() => parseArgs(["--budget", "lots"], spec)).toThrow("expects a number");
    expect(() => parseArgs(["--budget="], spec)).toThrow("expects a number");
    expect(() => parseArgs(["--full=maybe"], spec)).toThrow("true/false");
    expect(() => parseArgs(["--no-kind"], spec)).toThrow(UsageError);
  });
  test("accessors return undefined/false when unset", () => {
    const a = parseArgs([], { ...spec, flags: { ...spec.flags, budget: { type: "number", describe: "x" } } });
    expect(flagNumber(a, "budget")).toBeUndefined();
    expect(flagString(a, "kind")).toBeUndefined();
    expect(flagBool(a, "full")).toBe(false);
  });
});

describe("renderHelp", () => {
  test("lists usage, flags with aliases and defaults, and details", () => {
    const help = renderHelp(spec);
    expect(help).toContain("maggi-cl demo — demo command");
    expect(help).toContain("maggi-cl demo [flags] <thing>");
    expect(help).toContain("--budget, -b <n>");
    expect(help).toContain("(default 2000)");
    expect(help).toContain("--full ");
    expect(help).toContain("examples:");
  });
});
