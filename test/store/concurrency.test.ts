/**
 * Regression for concurrent indexing: several maggi-cl processes started at once
 * (an agent often fires brief + search in parallel) must neither fail with
 * "UNIQUE constraint failed: files.path" nor answer from a half-built index.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir, type TempDir } from "../helpers";

const CLI = join(import.meta.dir, "..", "..", "src", "cli.ts");
const SESSIONS = 6;
const TURNS = 2500;
let tmp: TempDir;

function sessionId(k: number): string {
  return `0000000${k}-0000-4000-8000-00000000000${k}`;
}

function transcript(k: number): string {
  const sid = sessionId(k);
  const lines: string[] = [];
  for (let i = 0; i < TURNS; i++) {
    const ts = `2026-11-0${k}T10:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`;
    const base = { sessionId: sid, timestamp: ts, cwd: "C:/work/demo", version: "2.1.0", gitBranch: "main" };
    lines.push(JSON.stringify({ type: "user", uuid: `u-${k}-${i}`, ...base, message: { role: "user", content: `prompt zeta${k} number ${i}` } }));
    lines.push(
      JSON.stringify({
        type: "assistant",
        uuid: `a-${k}-${i}`,
        ...base,
        message: { role: "assistant", content: [{ type: "tool_use", id: `toolu_${k}_${i}`, name: "Bash", input: { command: `echo zeta${k} ${i}` } }] },
      }),
    );
    lines.push(
      JSON.stringify({
        type: "user",
        uuid: `r-${k}-${i}`,
        ...base,
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${k}_${i}`, content: "ok", is_error: false }] },
      }),
    );
  }
  return `${lines.join("\n")}\n`;
}

beforeAll(() => {
  tmp = makeTempDir("maggi-cl-concurrency-");
  const dir = join(tmp.path, "claude", "projects", "C--work-demo");
  mkdirSync(dir, { recursive: true });
  for (let k = 1; k <= SESSIONS; k++) writeFileSync(join(dir, `${sessionId(k)}.jsonl`), transcript(k));
});

afterAll(() => {
  tmp.cleanup();
});

describe("concurrent indexing", () => {
  test("parallel index and search processes all succeed and leave a complete index", async () => {
    // Arrange
    const env = { ...process.env, MAGGI_CL_HOME: join(tmp.path, "home"), CLAUDE_CONFIG_DIR: join(tmp.path, "claude"), MAGGI_CL_NO_DEJA: "1" };
    const spawn = (args: string[]): ReturnType<typeof Bun.spawn> => Bun.spawn(["bun", CLI, ...args], { env, stdout: "pipe", stderr: "pipe" });
    // Act
    const procs = [spawn(["index"]), spawn(["index"]), spawn(["search", "zeta5", "-n", "3"]), spawn(["stats"])];
    const results = await Promise.all(
      procs.map(async (p) => ({
        code: await p.exited,
        out: await new Response(p.stdout as ReadableStream).text(),
        err: await new Response(p.stderr as ReadableStream).text(),
      })),
    );
    // Assert
    for (const r of results) {
      expect(r.err).not.toContain("UNIQUE constraint");
      expect(r.err).not.toContain("refresh failed");
      expect({ code: r.code, err: r.code === 0 ? "" : r.err }).toEqual({ code: 0, err: "" });
    }
    expect(results[2]?.out).toContain("· 3 hits");
    const db = new Database(join(tmp.path, "home", "index.db"), { readonly: true });
    try {
      expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM calls").get()?.n).toBe(SESSIONS * TURNS);
      expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM files").get()?.n).toBe(SESSIONS);
      expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM calls WHERE status = 'ok'").get()?.n).toBe(SESSIONS * TURNS);
    } finally {
      db.close();
    }
  }, 60_000);
});
