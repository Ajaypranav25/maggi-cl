#!/usr/bin/env bun
/**
 * maggi-cl — an exocortex for coding agents.
 *
 * Memory: mines Claude Code transcripts into a local SQLite index so an agent
 * can ask "what happened in this repo before?", "what fixed this error last
 * time?", and "which mistakes do I keep making?".
 * Output: runs commands and prints a token-budgeted distillation, keeping the
 * full log on disk for targeted follow-up.
 *
 * Everything is local. Nothing is sent anywhere.
 */
import { parseArgs, renderHelp } from "./core/args";
import { processIO, UsageError, type CommandGroup, type CommandModule, type IO } from "./core/io";
import { COMMANDS } from "./commands/registry";
import { VERSION } from "./version";

const GROUP_TITLES: Readonly<Record<CommandGroup, string>> = {
  memory: "memory — mined from your past Claude Code sessions",
  output: "context economy — command output and file reading",
  admin: "admin",
};

function findCommand(name: string): CommandModule | undefined {
  return COMMANDS.find((c) => c.spec.name === name);
}

export function overview(): string {
  const width = Math.max(...COMMANDS.map((c) => c.spec.name.length));
  const lines = [`maggi-cl ${VERSION} — an exocortex for coding agents (local-only)`];
  for (const group of Object.keys(GROUP_TITLES) as CommandGroup[]) {
    lines.push("", `${GROUP_TITLES[group]}:`);
    for (const c of COMMANDS.filter((cmd) => cmd.spec.group === group)) {
      lines.push(`  ${c.spec.name.padEnd(width)}  ${c.spec.summary}`);
    }
  }
  lines.push("", "maggi-cl help <command>  for flags and examples");
  return lines.join("\n");
}

function wantsHelp(command: CommandModule, rest: readonly string[]): boolean {
  if (command.spec.stopAtFirstPositional) return rest[0] === "--help" || rest[0] === "-h";
  const beforeDashDash = rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest;
  return beforeDashDash.includes("--help") || beforeDashDash.includes("-h");
}

export async function runCli(argv: readonly string[], io: IO): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "help" || name === "--help" || name === "-h") {
    const topic = name === "help" && rest[0] !== undefined ? findCommand(rest[0]) : undefined;
    io.out(topic ? renderHelp(topic.spec) : overview());
    return 0;
  }
  if (name === "--version" || name === "-v" || name === "version") {
    io.out(`maggi-cl ${VERSION}`);
    return 0;
  }
  const command = findCommand(name);
  if (command === undefined) {
    io.err(`maggi-cl: unknown command "${name}"\n\n${overview()}`);
    return 2;
  }
  if (wantsHelp(command, rest)) {
    io.out(renderHelp(command.spec));
    return 0;
  }
  try {
    return await command.main(parseArgs(rest, command.spec), io);
  } catch (error: unknown) {
    if (error instanceof UsageError) {
      io.err(`maggi-cl ${command.spec.name}: ${error.message}\n(see: maggi-cl help ${command.spec.name})`);
      return 2;
    }
    io.err(`maggi-cl ${command.spec.name}: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2), processIO());
}
