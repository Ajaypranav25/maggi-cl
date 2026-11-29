import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IO } from "../src/core/io";

export interface MemoryIO extends IO {
  readonly stdout: string[];
  readonly stderr: string[];
  /** All stdout joined with newlines. */
  text(): string;
}

export interface MemoryIOInit {
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  /** When set, stdin is non-interactive and yields this text. */
  readonly stdin?: string;
  readonly now?: Date;
}

export function memoryIO(init: MemoryIOInit = {}): MemoryIO {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    text: () => stdout.join("\n"),
    out: (t) => {
      stdout.push(t);
    },
    err: (t) => {
      stderr.push(t);
    },
    readStdin: async () => init.stdin ?? "",
    stdinIsTTY: init.stdin === undefined,
    stdoutIsTTY: false,
    cwd: init.cwd ?? process.cwd(),
    env: init.env ?? {},
    now: () => init.now ?? new Date("2026-11-29T12:00:00.000Z"),
  };
}

export interface TempDir {
  readonly path: string;
  cleanup(): void;
}

export function makeTempDir(prefix: string = "maggi-cl-test-"): TempDir {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return {
    path,
    cleanup: () => {
      rmSync(path, { recursive: true, force: true });
    },
  };
}
