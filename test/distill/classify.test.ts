import { describe, expect, test } from "bun:test";
import { classifyLine } from "../../src/distill/classify";

describe("classifyLine", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["error: cannot find module 'x'", "error"],
    ["src/a.ts(3,7): error TS2322: Type 'string' is not assignable", "error"],
    ["npm ERR! code ERESOLVE", "error"],
    ["FAILED tests/test_x.py::test_a - KeyError: 'gold'", "error"],
    ["Traceback (most recent call last):", "error"],
    ["KeyError: 'port'", "error"],
    ["java.lang.IllegalStateException: closed", "error"],
    ["E       assert 1 == 2", "error"],
    ["error[E0382]: borrow of moved value", "error"],
    ["thread 'main' panicked at src/main.rs:3:5", "error"],
    ["bash: foo: command not found", "error"],
    ["(fail) adds numbers [1.2ms]", "error"],
    ["   × cart store > removes an item", "error"],
    ["fatal: not a git repository", "error"],
    ["Process exited with exit code 2", "error"],
    ["Compiled with 0 errors", "summary"],
    ["Tests:       1 failed, 27 passed, 28 total", "summary"],
    ["========= 2 failed, 12 passed in 0.41s =========", "summary"],
    ["Ran 3 tests across 1 file. [31.00ms]", "summary"],
    ["PASS src/a.test.ts", "info"],
    ["Done in 12.4s", "summary"],
    ["found no errors", "info"],
    ["the build is error-free", "info"],
    ["errors: 0", "info"],
    ["npm WARN deprecated glob@7.2.3", "warning"],
    ["warning: unused variable: `count`", "warning"],
    ["Downloading react@18.3.1 (12 kB)", "noise"],
    ["   Compiling serde v1.0.215", "noise"],
    ["[=====>     ] 45%", "noise"],
    ["", "noise"],
    ["   ", "noise"],
    ["[server] listening on http://localhost:3000", "info"],
  ];

  for (const [line, expected] of cases) {
    test(`classifies ${JSON.stringify(line)} as ${expected}`, () => {
      expect(classifyLine(line)).toBe(expected as ReturnType<typeof classifyLine>);
    });
  }
});

describe("passing test lines are never errors", () => {
  const passing = [
    " ✓ src/core/recorder.test.ts > record > an error at the limit is an error 6ms",
    "   ✓ throws an Error when the key is missing (3 ms)",
    "  ✔ reports a TypeError for bad input",
    "√ error handling works",
    "PASS src/error-handling.test.ts",
    "ok 3 - parses an error response",
    "(pass) errors > formats an error [0.12ms]",
  ];
  for (const line of passing) {
    test(`info: ${line.trim()}`, () => {
      expect(classifyLine(line)).toBe("info");
    });
  }

  const failing = [
    " × src/core/recorder.test.ts > record > an error at the limit is an error 6ms",
    "  ✕ throws an Error when the key is missing (3 ms)",
    "  ✗ reports a TypeError",
    "FAIL src/error-handling.test.ts",
    "not ok 3 - parses an error response",
    "(fail) errors > formats an error [0.12ms]",
  ];
  for (const line of failing) {
    test(`error: ${line.trim()}`, () => {
      expect(classifyLine(line)).toBe("error");
    });
  }

  test("a failed-count verdict stays a summary and a build tick stays a summary", () => {
    expect(classifyLine(" Tests  2 failed | 70 passed (72)")).toBe("summary");
    expect(classifyLine("✓ built in 1.2s")).toBe("summary");
  });
});
