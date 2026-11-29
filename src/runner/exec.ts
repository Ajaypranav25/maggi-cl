/**
 * Spawns a child process, streams stdout+stderr line by line (merged in
 * arrival order, line-buffered per stream), and enforces a timeout by killing
 * the whole process tree.
 */
import { normalizeLine } from "../distill/normalize";

export interface ExecOptions {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutSec: number;
  readonly verbatim: boolean;
  readonly windows: boolean;
  /** MSYS `ps.exe` next to Git Bash, used to find bash's children on timeout. */
  readonly msysPs: string | null;
  /** Receives normalized complete lines as they arrive. */
  onLines(lines: readonly string[]): void;
}

export interface ExecResult {
  readonly exitCode: number;
  readonly timedOut: boolean;
  /** Set when the process could not be started (exit code 127). */
  readonly spawnError: string | null;
}

export const TIMEOUT_EXIT = 124;
export const SPAWN_FAILED_EXIT = 127;
/** A line longer than this is flushed as-is, so a newline-free stream cannot grow without bound. */
const MAX_PENDING_CHARS = 1_000_000;
/** After a kill, wait at most this long for the pipes to drain. */
const DRAIN_GRACE_MS = 2000;

/** Splits decoded text into complete lines; keeps the unterminated rest. */
export class LineBuffer {
  private pending = "";

  push(text: string): string[] {
    const combined = this.pending + text;
    const parts = combined.split("\n");
    this.pending = parts.pop() ?? "";
    if (this.pending.length > MAX_PENDING_CHARS) {
      parts.push(this.pending);
      this.pending = "";
    }
    return parts.map(normalizeLine);
  }

  flush(): string[] {
    if (this.pending === "") return [];
    const last = normalizeLine(this.pending);
    this.pending = "";
    return [last];
  }
}

interface ChunkReader {
  read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array | undefined }>;
}

async function pump(reader: ChunkReader, emit: (lines: readonly string[]) => void): Promise<void> {
  const decoder = new TextDecoder("utf-8");
  const buffer = new LineBuffer();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || value === undefined) break;
      const lines = buffer.push(decoder.decode(value, { stream: true }));
      if (lines.length > 0) emit(lines);
    }
  } catch {
    // The stream was cancelled after a kill; keep what arrived.
  } finally {
    const tail = [...buffer.push(decoder.decode()), ...buffer.flush()];
    if (tail.length > 0) emit(tail);
  }
}

interface MsysProc {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  readonly winpid: number;
}

/** Parse MSYS/Cygwin `ps` output (PID PPID PGID WINPID ...). */
export function parseMsysPs(text: string): MsysProc[] {
  const out: MsysProc[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*[SIO]?\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(line);
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), winpid: Number(m[4]) });
  }
  return out;
}

/**
 * Windows pids of the MSYS descendants of `rootWinPid`. Git Bash children are
 * not linked to bash in the Windows process tree (fork+exec emulation), so
 * `taskkill /T` alone misses them; MSYS keeps the real parent and group ids.
 */
export function msysDescendants(procs: readonly MsysProc[], rootWinPid: number): number[] {
  const root = procs.find((p) => p.winpid === rootWinPid);
  if (root === undefined) return [];
  const members = new Set<number>([root.pid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) {
      if (members.has(p.pid)) continue;
      if (members.has(p.ppid) || p.pgid === root.pid) {
        members.add(p.pid);
        grew = true;
      }
    }
  }
  return procs.filter((p) => members.has(p.pid) && p.pid !== root.pid).map((p) => p.winpid);
}

export function killTree(pid: number, windows: boolean, msysPs: string | null = null): void {
  try {
    if (windows) {
      const extra = msysPs !== null ? msysDescendants(parseMsysPs(Bun.spawnSync([msysPs]).stdout.toString()), pid) : [];
      const args = [pid, ...extra].flatMap((p) => ["/PID", String(p)]);
      Bun.spawnSync(["taskkill", "/T", "/F", ...args], { stdout: "ignore", stderr: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

/** Resolves when `work` settles or after `ms`, whichever is first; never leaves a timer behind. */
async function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work.then(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function execStreaming(opts: ExecOptions): Promise<ExecResult> {
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn([...opts.argv], {
      cwd: opts.cwd,
      env: opts.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      windowsVerbatimArguments: opts.verbatim,
      windowsHide: true,
      detached: !opts.windows && opts.timeoutSec > 0,
    });
  } catch (error: unknown) {
    return { exitCode: SPAWN_FAILED_EXIT, timedOut: false, spawnError: error instanceof Error ? error.message : String(error) };
  }
  let timedOut = false;
  const timer =
    opts.timeoutSec > 0
      ? setTimeout(() => {
          timedOut = true;
          killTree(proc.pid, opts.windows, opts.msysPs);
        }, opts.timeoutSec * 1000)
      : null;
  const readers = [proc.stdout.getReader(), proc.stderr.getReader()];
  const pumps = Promise.all(readers.map((r) => pump(r, opts.onLines)));
  const code = await proc.exited;
  if (timer !== null) clearTimeout(timer);
  if (timedOut) {
    await settleWithin(pumps, DRAIN_GRACE_MS);
    // A surviving grandchild may still hold the pipes open; stop waiting for it.
    await Promise.all(readers.map((r) => r.cancel().catch(() => undefined)));
  } else {
    await pumps;
  }
  return { exitCode: timedOut ? TIMEOUT_EXIT : code, timedOut, spawnError: null };
}
