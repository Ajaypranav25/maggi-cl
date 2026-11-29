import { flagBool, flagNumber, flagString } from "../core/args";
import { UsageError, type CommandModule, type IO, type ParsedArgs } from "../core/io";
import { fmtDay, oneLine, shortId } from "../core/text";
import { MEMORY_FLAGS, openFor, printJson, since } from "../recall/flags";
import { projectName } from "../recall/render";
import { resolveProjectRef } from "../recall/scope";
import { findPrs, SEARCH_KINDS, searchIndex, urlPhrase } from "../recall/search";
import type { FtsKind } from "../store/schema";

const DEFAULT_LIMIT = 15;
const KIND_ALIASES: Readonly<Record<string, readonly FtsKind[]>> = {
  prompts: ["prompt", "slash", "task"],
  replies: ["text", "summary"],
  commands: ["command"],
  errors: ["error"],
  edits: ["edit"],
  calls: ["call"],
};

function parseKinds(raw: string | undefined): FtsKind[] {
  if (raw === undefined || raw === "") return [];
  const out = new Set<FtsKind>();
  for (const part of raw.split(",").map((p) => p.trim().toLowerCase())) {
    const alias = KIND_ALIASES[part];
    if (alias !== undefined) alias.forEach((k) => out.add(k));
    else if ((SEARCH_KINDS as readonly string[]).includes(part)) out.add(part as FtsKind);
    else throw new UsageError(`unknown kind "${part}" (use: ${Object.keys(KIND_ALIASES).join(", ")}, or ${SEARCH_KINDS.join(", ")})`);
  }
  return [...out];
}

async function main(args: ParsedArgs, io: IO): Promise<number> {
  const query = [...args.positionals, ...args.rest].join(" ").trim();
  if (query === "") throw new UsageError("give a query, e.g. maggi-cl search moduleResolution");
  const kinds = parseKinds(flagString(args, "kind"));
  const ctx = openFor(args, io);
  try {
    let project: string | null = null;
    const ref = flagString(args, "project") ?? (flagBool(args, "here") ? "" : undefined);
    if (ref !== undefined) {
      const resolved = resolveProjectRef(ctx, io.cwd, ref === "" ? undefined : ref);
      if (!resolved.ok) {
        io.err(`maggi-cl search: ${resolved.message}`);
        return 1;
      }
      project = resolved.project;
    }
    const prs = findPrs(ctx.db, query);
    const first = prs[0];
    const result = searchIndex(ctx.db, {
      query: first !== undefined ? urlPhrase(first.url) : query,
      kinds,
      project,
      since: since(args, ctx),
      excludeSession: flagBool(args, "include-current") ? null : ctx.currentSession,
      limit: flagNumber(args, "limit") ?? DEFAULT_LIMIT,
    });
    if (flagBool(args, "json")) {
      printJson(io, { prs, ...result });
      return 0;
    }
    const mode = result.mode === "any-term" ? " (no hit had every term; showing any-term matches)" : "";
    io.out(`maggi-cl search ${JSON.stringify(query)} · ${prs.length > 0 ? `${prs.length} PR · ` : ""}${result.hits.length} hits${mode}`);
    for (const pr of prs) io.out(`${fmtDay(pr.ts)}  PR #${pr.number}  ${(pr.repo ?? "").padEnd(24)}  ${shortId(pr.sessionId)}  ${pr.url}`);
    for (const h of result.hits) {
      const where = projectName(h.project, ctx.home).slice(0, 18).padEnd(18);
      io.out(`${fmtDay(h.ts)}  ${h.kind.padEnd(7)}  ${where}  ${shortId(h.sessionId)}  ${oneLine(h.snippet, 150)}`);
    }
    if (result.hits.length > 0) io.out("(replay a session: maggi-cl sessions <id>)");
    return 0;
  } finally {
    ctx.close();
  }
}

export const command: CommandModule = {
  spec: {
    name: "search",
    group: "memory",
    summary: "full-text search over past prompts, replies, commands, errors and edits",
    usage: ["search <query...>", "search vercel deploy --kind commands", 'search "moduleResolution" --here'],
    flags: {
      ...MEMORY_FLAGS,
      kind: { type: "string", alias: "k", describe: "comma list: prompts, replies, commands, errors, edits, calls" },
      project: { type: "string", alias: "p", describe: "only this project (path or name fragment)" },
      here: { type: "boolean", describe: "only the current directory's project" },
      limit: { type: "number", alias: "n", default: DEFAULT_LIMIT, describe: "hits to show" },
      "include-current": { type: "boolean", describe: "include the live session" },
    },
    details: "All terms must match (falls back to any term). FTS5 syntax (quotes, OR, NEAR, prefix*) is honored.",
  },
  main,
};
