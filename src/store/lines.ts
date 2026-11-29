// LANE B. Chunked reads of complete JSONL lines from a byte offset.
import { closeSync, openSync, readSync } from "node:fs";

/** Upper bound on a single read; lines longer than this grow the buffer as needed. */
export const CHUNK_BYTES = 8 * 1024 * 1024;
const NEWLINE = 0x0a;
const EMPTY = Buffer.alloc(0);

/** Called per complete, non-empty line: bytes [start, end) of `buf`; `seq` = file offset of the line start. */
export type LineHandler = (buf: Buffer, start: number, end: number, seq: number) => void;

export interface ReadResult {
  /** Offset just past the last newline consumed (an unterminated tail is left for later). */
  readonly endOffset: number;
  readonly bytesRead: number;
  readonly lines: number;
}

/**
 * Read `[from, to)` of a file in chunks, handing each newline-terminated line to
 * `onLine`. Splitting only at 0x0A keeps UTF-8 sequences whole.
 */
export function readCompleteLines(path: string, from: number, to: number, onLine: LineHandler, chunkBytes: number = CHUNK_BYTES): ReadResult {
  const fd = openSync(path, "r");
  let pos = from;
  let carry: Buffer = EMPTY;
  let carryStart = from;
  let lines = 0;
  try {
    while (pos < to) {
      const want = Math.min(chunkBytes, to - pos);
      const chunk = Buffer.allocUnsafe(want);
      const n = readSync(fd, chunk, 0, want, pos);
      if (n <= 0) break;
      pos += n;
      const buf = carry.length > 0 ? Buffer.concat([carry, chunk.subarray(0, n)]) : chunk.subarray(0, n);
      let i = 0;
      for (let nl = buf.indexOf(NEWLINE, i); nl !== -1; nl = buf.indexOf(NEWLINE, i)) {
        if (nl > i) {
          onLine(buf, i, nl, carryStart + i);
          lines++;
        }
        i = nl + 1;
      }
      carry = i < buf.length ? buf.subarray(i) : EMPTY;
      carryStart += i;
    }
  } finally {
    closeSync(fd);
  }
  return { endOffset: carryStart, bytesRead: pos - from, lines };
}

/** True when the byte just before `offset` is a newline (i.e. the file was appended to, not rewritten). */
export function endsLineAt(path: string, offset: number): boolean {
  if (offset <= 0) return true;
  try {
    const fd = openSync(path, "r");
    try {
      const b = Buffer.alloc(1);
      return readSync(fd, b, 0, 1, offset - 1) === 1 && b[0] === NEWLINE;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}
