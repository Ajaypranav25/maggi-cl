import { describe, expect, test } from "bun:test";
import { distill } from "../../src/distill/index";

describe("head and tail windows", () => {
  test("keep one representative of a repetitive template instead of the whole run", () => {
    // Arrange: banner, a long repetitive run that reaches into the tail window, an error, a verdict.
    const lines = [
      "> app build",
      ...Array.from({ length: 800 }, (_, i) => `transforming (${i + 1}) src/c${i % 13}.tsx`),
      ...Array.from({ length: 400 }, (_, i) => `rendering chunks (${i + 1})...`),
      "error: Cannot find module './routes'",
      "Build failed in 4.2s",
    ];
    // Act
    const out = distill(lines.join("\n"), { budgetTokens: 400 }).text.split("\n");
    // Assert
    expect(out.filter((l) => l.startsWith("transforming ("))).toHaveLength(1);
    expect(out.filter((l) => l.startsWith("rendering chunks ("))).toHaveLength(1);
    expect(out).toContain("rendering chunks (400)...");
    expect(out).toContain("error: Cannot find module './routes'");
    expect(out[out.length - 1]).toBe("Build failed in 4.2s");
    expect(out.some((l) => l.includes('399× "rendering chunks (<*>)..."'))).toBe(true);
  });
  test("distinct head and tail lines are all kept", () => {
    const lines = ["start a", "start b", "start c", ...Array.from({ length: 2000 }, (_, i) => `tick ${i}`), "end x", "end y"];
    const out = distill(lines.join("\n"), { budgetTokens: 300 }).text.split("\n");
    for (const l of ["start a", "start b", "start c", "end x", "end y"]) expect(out).toContain(l);
  });
});
