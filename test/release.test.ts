/**
 * Release metadata must agree: the plugin launcher downloads the binary for the
 * version in package.json, and the release workflow refuses a tag that differs.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "../src/version";

const ROOT = join(import.meta.dir, "..");
const text = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const json = (rel: string): Record<string, unknown> => JSON.parse(text(rel)) as Record<string, unknown>;

describe("release metadata", () => {
  test("package.json, the CLI and the plugin manifest share one version", () => {
    expect(json("package.json").version).toBe(VERSION);
    expect(json(".claude-plugin/plugin.json").version).toBe(VERSION);
  });

  test("the changelog has a section for this version", () => {
    expect(text("CHANGELOG.md")).toContain(`\n## ${VERSION} (`);
  });

  test("the marketplace serves the plugin from the repo root under the manifest's name", () => {
    const plugins = json(".claude-plugin/marketplace.json").plugins;
    expect(plugins).toEqual([expect.objectContaining({ name: json(".claude-plugin/plugin.json").name, source: "./" })]);
  });

  test("the launcher reads the version from package.json the way it is written", () => {
    expect(text("package.json")).toMatch(new RegExp(`^ *"version": *"${VERSION.replace(/\./g, "\\.")}"`, "m"));
  });

  test("the skill is discoverable as skills/maggi-cl/SKILL.md with name and description", () => {
    expect(text("skills/maggi-cl/SKILL.md")).toMatch(/^---\nname: maggi-cl\ndescription: \S/);
  });
});
