import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isBusyError, openDb, withBusyRetry } from "../../src/store/db";
import { makeTempDir } from "../helpers";

const busy = (): Error => Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });

describe("withBusyRetry", () => {
  test("retries while SQLite reports BUSY, then returns the result", () => {
    // Arrange
    let calls = 0;
    const slept: number[] = [];
    // Act
    const result = withBusyRetry(
      () => {
        calls++;
        if (calls < 3) throw busy();
        return "ok";
      },
      10_000,
      (ms) => slept.push(ms),
    );
    // Assert
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(slept).toHaveLength(2);
    expect(slept.every((ms) => ms > 0 && ms <= 220)).toBe(true);
  });

  test("rethrows any other error at once", () => {
    let calls = 0;
    const fail = (): never => {
      calls++;
      throw new Error("no such table: calls");
    };
    expect(() => withBusyRetry(fail, 10_000, () => {})).toThrow("no such table");
    expect(calls).toBe(1);
  });

  test("gives up once the budget is spent", () => {
    let calls = 0;
    const fail = (): never => {
      calls++;
      throw busy();
    };
    expect(() => withBusyRetry(fail, 0, () => {})).toThrow("database is locked");
    expect(calls).toBe(1);
  });
});

describe("isBusyError", () => {
  test("recognizes BUSY codes and the locked message, nothing else", () => {
    expect(isBusyError(busy())).toBe(true);
    expect(isBusyError(Object.assign(new Error("x"), { code: "SQLITE_BUSY_SNAPSHOT" }))).toBe(true);
    expect(isBusyError(new Error("disk I/O error"))).toBe(false);
    expect(isBusyError("database is locked")).toBe(false);
  });
});

describe("openDb", () => {
  test("puts a new index in WAL mode, and a reopened index stays in it", () => {
    const tmp = makeTempDir();
    try {
      const path = join(tmp.path, "index.db");
      openDb(path).close();
      const db = openDb(path);
      expect(db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
      db.close();
    } finally {
      tmp.cleanup();
    }
  });
});
