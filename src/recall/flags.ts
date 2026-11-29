/** Flags shared by every memory command. */
import { flagBool, flagNumber } from "../core/args";
import type { FlagSpec, IO, ParsedArgs } from "../core/io";
import { openRecall, sinceIso, type RecallContext } from "./context";

export const MEMORY_FLAGS: Readonly<Record<string, FlagSpec>> = {
  json: { type: "boolean", describe: "print JSON instead of text" },
  stale: { type: "boolean", describe: "skip the automatic index refresh" },
  days: { type: "number", alias: "d", describe: "only consider the last N days" },
};

export function openFor(args: ParsedArgs, io: IO): RecallContext {
  return openRecall(io, { refresh: !flagBool(args, "stale") });
}

export function since(args: ParsedArgs, ctx: RecallContext): string | null {
  return sinceIso(ctx.now, flagNumber(args, "days"));
}

export function printJson(io: IO, value: unknown): void {
  io.out(JSON.stringify(value, null, 2));
}
