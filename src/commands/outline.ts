import { statSync } from "node:fs";
import { flagBool, flagNumber } from "../core/args";
import { UsageError, type CommandModule, type IO, type ParsedArgs } from "../core/io";
import { normPath } from "../core/paths";
import { outlineDir, renderDir } from "../outline/dir";
import { outlineFile, renderOutline } from "../outline/index";

const DEFAULT_DEPTH = 3;
const DEFAULT_MAX = 150;
/** ~40 tokens per file row: 100 files ≈ 4k tokens. Narrow the path for a bigger tree. */
const DEFAULT_MAX_FILES = 100;

function kindOf(path: string): "file" | "dir" | null {
  try {
    const st = statSync(path);
    return st.isDirectory() ? "dir" : st.isFile() ? "file" : null;
  } catch {
    return null;
  }
}

function positive(value: number | undefined, flag: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new UsageError(`--${flag} must be a positive whole number`);
  return value;
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const targets = [...args.positionals, ...args.rest];
  if (targets.length === 0) throw new UsageError("give a file or directory, e.g. maggi-cl outline src/app.ts");
  const maxDepth = positive(flagNumber(args, "depth"), "depth", DEFAULT_DEPTH);
  const maxRows = positive(flagNumber(args, "max"), "max", DEFAULT_MAX);
  const maxFiles = positive(flagNumber(args, "max-files"), "max-files", DEFAULT_MAX_FILES);
  const json = flagBool(args, "json");
  const results: unknown[] = [];
  let failures = 0;
  for (const raw of targets) {
    const path = normPath(raw, { base: io.cwd });
    const kind = kindOf(path);
    if (kind === null) {
      io.err(`maggi-cl outline: no such file or directory: ${raw}`);
      failures++;
      continue;
    }
    if (kind === "dir") {
      const result = outlineDir(path, { maxFiles });
      if (json) results.push({ dir: path, ...result });
      else io.out(renderDir(raw, result));
      continue;
    }
    const outline = outlineFile(path);
    if (json) results.push(outline);
    else io.out(renderOutline({ ...outline, path: raw }, { maxDepth, maxRows }));
  }
  if (json) io.out(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  return failures > 0 ? 1 : 0;
}

export const command: CommandModule = {
  spec: {
    name: "outline",
    group: "output",
    summary: "structure of a file (or a directory map) with exact line ranges, to Read only what you need",
    usage: ["outline <file|dir>...", "outline src/app.ts --depth 1", "outline src --max-files 50"],
    flags: {
      depth: { type: "number", alias: "d", default: DEFAULT_DEPTH, describe: "nesting levels to show (classes → methods → …)" },
      max: { type: "number", alias: "n", default: DEFAULT_MAX, describe: "maximum outline rows per file (deep levels are dropped first)" },
      "max-files": { type: "number", default: DEFAULT_MAX_FILES, describe: "files listed for a directory" },
      json: { type: "boolean", describe: "print JSON (full tree, no budget)" },
    },
    details: [
      "Ranges are 1-based and inclusive and include leading doc comments: Read offset=start, limit=end-start+1.",
      "Supports TS/JS, Python, Markdown, CSS/SCSS, JSON/YAML, HTML (incl. inline <script>/<style>), and other brace languages.",
    ].join("\n"),
  },
  main,
};
