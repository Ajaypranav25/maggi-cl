/**
 * Build maggi-cl as a standalone executable and install it for this user:
 *   1. bun build --compile → dist/maggi-cl(.exe)
 *   2. copy into the first user bin dir that is on PATH (MAGGI_CL_BIN overrides)
 *   3. install the Claude Code skill into <claude config dir>/skills/maggi-cl
 * Usage: bun scripts/install.ts [--skip-build] [--skip-skill]
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeDir, IS_WINDOWS, normPath, pathKey } from "../src/core/paths";

const root = normPath(join(import.meta.dir, ".."));
const exeName = IS_WINDOWS ? "maggi-cl.exe" : "maggi-cl";
const built = `${root}/dist/${exeName}`;
const args = new Set(process.argv.slice(2));

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function pathDirs(): Set<string> {
  const sep = IS_WINDOWS ? ";" : ":";
  return new Set((process.env.PATH ?? "").split(sep).filter((d) => d !== "").map((d) => pathKey(d)));
}

function pickBinDir(): string | null {
  const override = process.env.MAGGI_CL_BIN;
  if (override !== undefined && override !== "") return normPath(override);
  const onPath = pathDirs();
  const homes = [process.env.HOME, process.env.USERPROFILE].filter((h): h is string => h !== undefined && h !== "");
  const candidates = homes.flatMap((h) => [`${normPath(h)}/.local/bin`, `${normPath(h)}/bin`, `${normPath(h)}/.bun/bin`]);
  return candidates.find((c) => onPath.has(pathKey(c))) ?? null;
}

function build(): void {
  say(`building ${built} …`);
  const proc = Bun.spawnSync(["bun", "build", `${root}/src/cli.ts`, "--compile", "--minify", "--outfile", `${root}/dist/maggi-cl`], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if (proc.exitCode !== 0) throw new Error(`bun build failed with exit ${proc.exitCode}`);
}

/** Windows cannot overwrite a running exe, but it can rename one. */
function replaceExe(target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) {
    const old = `${target}.old`;
    rmSync(old, { force: true });
    renameSync(target, old);
  }
  copyFileSync(built, target);
}

function installSkill(): string {
  const dest = `${claudeDir(process.env)}/skills/maggi-cl/SKILL.md`;
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(`${root}/skills/maggi-cl/SKILL.md`, dest);
  return dest;
}

if (!args.has("--skip-build")) build();
const binDir = pickBinDir();
if (binDir === null) {
  say(`no user bin dir on PATH found; copy ${built} somewhere on PATH (or set MAGGI_CL_BIN)`);
} else {
  const target = `${binDir}/${exeName}`;
  replaceExe(target);
  const check = Bun.spawnSync([target, "--version"]);
  say(`installed ${target} → ${check.stdout.toString().trim() || "(no version output!)"}`);
}
if (!args.has("--skip-skill")) say(`skill → ${installSkill()}`);
