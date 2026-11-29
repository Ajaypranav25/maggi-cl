/**
 * Run log store: `<maggiClHome>/logs/<id>.log` (normalized lines) next to
 * `<id>.json` (RunRecord). Ids are increasing integers claimed by creating the
 * json with the `wx` flag. Retention keeps at most 300 runs and 300 MB.
 */
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import type { RunRecord } from "./types";

export const MAX_RUNS = 300;
export const MAX_BYTES = 300 * 1024 * 1024;
const MAX_CLAIM_ATTEMPTS = 1000;

export interface RunMeta {
  readonly command: string;
  readonly cwd: string;
  readonly shell: string;
  readonly startedAt: string;
}

export interface RunResultFields {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly timedOut: boolean;
}

export interface LogHandle {
  readonly id: number;
  readonly logPath: string;
  /** Append normalized lines to the log file immediately. */
  append(lines: readonly string[]): void;
  readonly lineCount: number;
  readonly byteCount: number;
}

export interface RetentionLimits {
  readonly maxRuns: number;
  readonly maxBytes: number;
}

export type StoredRun = RunRecord & { readonly path: string };

export interface LogStore {
  readonly dir: string;
  create(meta: RunMeta): LogHandle;
  finalize(handle: LogHandle, result: RunResultFields): RunRecord;
  /** Record how much of the run was printed (known only after distillation). */
  annotate(id: number, fields: { readonly shownBytes: number }): void;
  get(idOrLast: string | number): StoredRun | null;
  readLines(id: number): string[];
  list(limit: number): RunRecord[];
  prune(limits?: RetentionLimits): number;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function str(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

/** Validate a stored record; files on disk are untrusted input. */
export function parseRecord(text: string, id: number): RunRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const record: RunRecord = {
    id,
    command: str(r.command, ""),
    cwd: str(r.cwd, ""),
    shell: str(r.shell, ""),
    startedAt: str(r.startedAt, ""),
    durationMs: num(r.durationMs, 0),
    exitCode: num(r.exitCode, -1),
    lines: num(r.lines, 0),
    bytes: num(r.bytes, 0),
    timedOut: r.timedOut === true,
  };
  return typeof r.shownBytes === "number" && Number.isFinite(r.shownBytes) && r.shownBytes >= 0
    ? { ...record, shownBytes: r.shownBytes }
    : record;
}

class FileLogHandle implements LogHandle {
  lineCount = 0;
  byteCount = 0;
  private fd: number | null;

  constructor(
    readonly id: number,
    readonly logPath: string,
  ) {
    this.fd = openSync(logPath, "w");
  }

  append(lines: readonly string[]): void {
    if (lines.length === 0 || this.fd === null) return;
    const text = `${lines.join("\n")}\n`;
    this.lineCount += lines.length;
    this.byteCount += Buffer.byteLength(text);
    writeSync(this.fd, text);
  }

  close(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }
}

export function openLogStore(maggiClHomeDir: string): LogStore {
  const dir = `${maggiClHomeDir.replace(/[\\/]+$/, "")}/logs`;
  const jsonPath = (id: number): string => `${dir}/${id}.json`;
  const logPath = (id: number): string => `${dir}/${id}.log`;

  const ids = (): number[] => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return [];
    }
    const out: number[] = [];
    for (const name of names) {
      const m = /^(\d+)\.json$/.exec(name);
      if (m) out.push(Number(m[1]));
    }
    return out.sort((a, b) => a - b);
  };

  const readRecord = (id: number): RunRecord | null => {
    try {
      return parseRecord(readFileSync(jsonPath(id), "utf8"), id);
    } catch {
      return null;
    }
  };

  const fileSize = (path: string): number => {
    try {
      return statSync(path).size;
    } catch {
      return 0;
    }
  };

  const store: LogStore = {
    dir,
    create(meta) {
      mkdirSync(dir, { recursive: true });
      let id = (ids().at(-1) ?? 0) + 1;
      for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt++, id++) {
        const record: RunRecord = { id, ...meta, durationMs: 0, exitCode: -1, lines: 0, bytes: 0, timedOut: false };
        try {
          writeFileSync(jsonPath(id), JSON.stringify(record, null, 2), { flag: "wx" });
          return new FileLogHandle(id, logPath(id));
        } catch (error: unknown) {
          if (!isErrno(error, "EEXIST")) throw error;
        }
      }
      throw new Error(`could not claim a run id in ${dir}`);
    },
    finalize(handle, result) {
      if (handle instanceof FileLogHandle) handle.close();
      const prev = readRecord(handle.id);
      const record: RunRecord = {
        id: handle.id,
        command: prev?.command ?? "",
        cwd: prev?.cwd ?? "",
        shell: prev?.shell ?? "",
        startedAt: prev?.startedAt ?? "",
        durationMs: Math.max(0, Math.round(result.durationMs)),
        exitCode: result.exitCode,
        lines: handle.lineCount,
        bytes: handle.byteCount,
        timedOut: result.timedOut,
      };
      writeFileSync(jsonPath(handle.id), JSON.stringify(record, null, 2));
      store.prune();
      return record;
    },
    annotate(id, fields) {
      const prev = readRecord(id);
      if (prev === null) return;
      writeFileSync(jsonPath(id), JSON.stringify({ ...prev, shownBytes: Math.max(0, Math.round(fields.shownBytes)) }, null, 2));
    },
    get(idOrLast) {
      const key = String(idOrLast).trim().replace(/^#/, "");
      const id = key === "last" || key === "" ? ids().at(-1) : /^\d+$/.test(key) ? Number(key) : undefined;
      if (id === undefined) return null;
      const record = readRecord(id);
      return record === null ? null : { ...record, path: logPath(id) };
    },
    readLines(id) {
      let text: string;
      try {
        text = readFileSync(logPath(id), "utf8");
      } catch {
        return [];
      }
      if (text === "") return [];
      const lines = text.split("\n");
      if (lines[lines.length - 1] === "") lines.pop();
      return lines;
    },
    list(limit) {
      const out: RunRecord[] = [];
      const all = ids().reverse();
      for (const id of all) {
        if (out.length >= Math.max(0, limit)) break;
        const record = readRecord(id);
        if (record !== null) out.push(record);
      }
      return out;
    },
    prune(limits = { maxRuns: MAX_RUNS, maxBytes: MAX_BYTES }) {
      const all = ids();
      const sizes = all.map((id) => fileSize(logPath(id)) + fileSize(jsonPath(id)));
      let total = sizes.reduce((a, b) => a + b, 0);
      let count = all.length;
      let removed = 0;
      for (let k = 0; k < all.length - 1 && (count > limits.maxRuns || total > limits.maxBytes); k++) {
        const id = all[k] as number;
        rmSync(logPath(id), { force: true });
        rmSync(jsonPath(id), { force: true });
        total -= sizes[k] as number;
        count--;
        removed++;
      }
      return removed;
    },
  };
  return store;
}
