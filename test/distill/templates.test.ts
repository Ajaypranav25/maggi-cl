import { describe, expect, test } from "bun:test";
import { buildTemplates, maskLine, maskToken } from "../../src/distill/templates";

describe("maskToken", () => {
  test("masks numbers, hex, paths, URLs, and quoted strings", () => {
    expect(maskToken("v1.0.215")).toBe("v<*>");
    expect(maskToken("0xdeadbeef")).toBe("<*>");
    expect(maskToken("C:\\work\\a.ts")).toBe("<*>");
    expect(maskToken("src/lib/a.ts:3:4")).toBe("<*>");
    expect(maskToken("https://example.com/x")).toBe("<*>");
    expect(maskToken("'gold'")).toBe("<*>");
    expect(maskToken("Downloading")).toBe("Downloading");
  });

  test("maskLine splits on whitespace", () => {
    expect(maskLine("  Compiling serde v1.0.215")).toEqual(["Compiling", "serde", "v<*>"]);
  });
});

describe("buildTemplates", () => {
  test("merges similar lines and wildcards the differing positions", () => {
    // Arrange
    const lines = ["Compiling serde v1.0.1", "Compiling quote v1.0.3", "Compiling syn v2.0.9", "Finished dev"];
    // Act
    const index = buildTemplates(lines, () => true);
    // Assert
    expect(index.clusterOf[0]).toBe(index.clusterOf[1] ?? -2);
    expect(index.clusterOf[2]).toBe(index.clusterOf[0] ?? -2);
    expect(index.templates[index.clusterOf[0] ?? 0]).toBe("Compiling <*> v<*>");
    expect(index.sizes[index.clusterOf[0] ?? 0]).toBe(3);
    expect(index.clusterOf[3]).not.toBe(index.clusterOf[0] ?? -2);
  });

  test("ineligible lines get no cluster", () => {
    const index = buildTemplates(["a 1", "a 2"], (i) => i === 1);
    expect(index.clusterOf[0]).toBe(-1);
    expect(index.clusterOf[1]).toBe(0);
  });

  test("lines with different shapes stay apart", () => {
    const index = buildTemplates(["GET /a 200", "server started on port 80 now"], () => true);
    expect(index.templates).toHaveLength(2);
  });
});
