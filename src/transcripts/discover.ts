// LANE B. Find Claude Code transcript files under <claudeDir>/projects.
import { readdirSync, statSync, type Dirent } from "node:fs";
import { normPath } from "../core/paths";

export interface TranscriptFile {
  /** Normalized absolute path (forward slashes). */
  readonly path: string;
  readonly size: number;
  /** Whole milliseconds (truncated). */
  readonly mtimeMs: number;
  /** Session id from the file layout: `<id>.jsonl`, or the `<id>` dir above `subagents/`. */
  readonly sessionHint: string | null;
  /** True for files under a `subagents/` directory (subagents and workflow agents). */
  readonly sidechain: boolean;
}

const MAX_DEPTH = 8;
const JSONL = ".jsonl";

function listDir(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Derive (sessionHint, sidechain) from a path relative to the projects dir. */
export function describeTranscriptPath(relative: string): { sessionHint: string | null; sidechain: boolean } {
  const parts = relative.split("/").filter((p) => p !== "");
  const sub = parts.indexOf("subagents");
  if (sub > 0) return { sessionHint: parts[sub - 1] ?? null, sidechain: true };
  const name = parts[parts.length - 1] ?? "";
  const hint = name.endsWith(JSONL) ? name.slice(0, -JSONL.length) : "";
  return { sessionHint: hint === "" ? null : hint, sidechain: false };
}

/**
 * All `*.jsonl` files under `<claudeDir>/projects`, main transcripts first
 * (so a session's own cwd and prompts are seen before its subagents'), then by path.
 * Unreadable entries are skipped silently: the index is best-effort.
 */
export function discoverTranscripts(claudeDir: string): TranscriptFile[] {
  const root = `${normPath(claudeDir)}/projects`;
  const out: TranscriptFile[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    for (const entry of listDir(dir)) {
      const path = `${dir}/${entry.name}`;
      const relPath = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) walk(path, relPath, depth + 1);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(JSONL)) continue;
      try {
        const st = statSync(path);
        out.push({ path, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), ...describeTranscriptPath(relPath) });
      } catch {
        // Vanished between readdir and stat: ignore.
      }
    }
  };
  walk(root, "", 0);
  return out.sort((a, b) => Number(a.sidechain) - Number(b.sidechain) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
