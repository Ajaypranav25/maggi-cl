import { UsageError, type CommandSpec, type FlagValue, type ParsedArgs } from "./io";

const NEGATIVE_NUMBER = /^-\d/;
const TRUE_WORDS = new Set(["true", "1", "yes", "on"]);
const FALSE_WORDS = new Set(["false", "0", "no", "off"]);

function isFlagToken(token: string): boolean {
  if (token.startsWith("--")) return token.length > 2;
  return token.length === 2 && token.startsWith("-") && !NEGATIVE_NUMBER.test(token);
}

function parseBool(raw: string, flag: string): boolean {
  const v = raw.toLowerCase();
  if (TRUE_WORDS.has(v)) return true;
  if (FALSE_WORDS.has(v)) return false;
  throw new UsageError(`--${flag} expects true/false, got "${raw}"`);
}

interface FlagRef {
  readonly name: string;
  readonly negated: boolean;
  readonly inline: string | undefined;
}

function resolveFlag(token: string, spec: CommandSpec, byAlias: ReadonlyMap<string, string>): FlagRef {
  const isLong = token.startsWith("--");
  const eq = token.indexOf("=");
  const raw = isLong ? token.slice(2, eq === -1 ? undefined : eq) : token.slice(1, 2);
  const inline = isLong && eq !== -1 ? token.slice(eq + 1) : undefined;
  const direct = isLong ? raw : byAlias.get(raw);
  if (direct !== undefined && spec.flags[direct] !== undefined) return { name: direct, negated: false, inline };
  if (isLong && raw.startsWith("no-") && spec.flags[raw.slice(3)]?.type === "boolean") {
    return { name: raw.slice(3), negated: true, inline };
  }
  throw new UsageError(`unknown flag ${token} for "maggi-cl ${spec.name}"`);
}

/** Parse argv (after the command name) against a command's flag spec. Throws UsageError. */
export function parseArgs(argv: readonly string[], spec: CommandSpec): ParsedArgs {
  const flags: Record<string, FlagValue | undefined> = {};
  const byAlias = new Map<string, string>();
  for (const [name, f] of Object.entries(spec.flags)) {
    flags[name] = f.default;
    if (f.alias !== undefined) byAlias.set(f.alias, name);
  }
  const positionals: string[] = [];
  let rest: readonly string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (token === "--") {
      rest = argv.slice(i + 1);
      break;
    }
    if (!isFlagToken(token)) {
      if (spec.stopAtFirstPositional) {
        rest = argv.slice(i);
        break;
      }
      positionals.push(token);
      continue;
    }
    const ref = resolveFlag(token, spec, byAlias);
    const def = spec.flags[ref.name];
    if (def === undefined) throw new UsageError(`unknown flag ${token}`);
    if (def.type === "boolean") {
      flags[ref.name] = ref.negated ? false : ref.inline === undefined ? true : parseBool(ref.inline, ref.name);
      continue;
    }
    const value = ref.inline ?? argv[++i];
    if (value === undefined) throw new UsageError(`--${ref.name} needs a value`);
    if (def.type === "number") {
      const n = Number(value);
      if (value.trim() === "" || !Number.isFinite(n)) throw new UsageError(`--${ref.name} expects a number, got "${value}"`);
      flags[ref.name] = n;
    } else {
      flags[ref.name] = value;
    }
  }
  return { positionals, flags, rest };
}

export function flagString(args: ParsedArgs, name: string): string | undefined {
  const v = args.flags[name];
  return v === undefined ? undefined : String(v);
}

export function flagNumber(args: ParsedArgs, name: string): number | undefined {
  const v = args.flags[name];
  if (v === undefined) return undefined;
  return typeof v === "number" ? v : Number(v);
}

export function flagBool(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true;
}

export function renderHelp(spec: CommandSpec): string {
  const lines = [`maggi-cl ${spec.name} — ${spec.summary}`, "", "usage:"];
  for (const u of spec.usage) lines.push(`  maggi-cl ${u}`);
  const entries = Object.entries(spec.flags);
  if (entries.length > 0) {
    lines.push("", "flags:");
    const labels = entries.map(([name, f]) => {
      const alias = f.alias !== undefined ? `, -${f.alias}` : "";
      const arg = f.type === "boolean" ? "" : f.type === "number" ? " <n>" : " <value>";
      return `--${name}${alias}${arg}`;
    });
    const width = Math.max(...labels.map((l) => l.length));
    entries.forEach(([, f], i) => {
      const def = f.default !== undefined && f.type !== "boolean" ? ` (default ${String(f.default)})` : "";
      lines.push(`  ${(labels[i] ?? "").padEnd(width)}  ${f.describe}${def}`);
    });
  }
  if (spec.details !== undefined) lines.push("", spec.details.trimEnd());
  return lines.join("\n");
}
