/** Resolve a user-supplied project reference (path or name fragment) to a stored project root. */
import { baseName, isAbsolutePath, normPath, pathKey } from "../core/paths";
import type { RecallContext } from "./context";
import { activeProjects } from "./brief";

export type ProjectRef =
  | { readonly ok: true; readonly project: string; readonly via: "cwd" | "path" | "name" }
  | { readonly ok: false; readonly message: string };

const MAX_CANDIDATES = 400;

function looksLikePath(ref: string): boolean {
  return /[\\/]/.test(ref) || ref.startsWith(".") || ref.startsWith("~") || isAbsolutePath(normPath(ref));
}

/** No ref → the cwd's project; a path → its project; a bare word → a known project whose name matches. */
export function resolveProjectRef(ctx: RecallContext, cwd: string, ref: string | undefined): ProjectRef {
  if (ref === undefined || ref === "") {
    const p = ctx.resolver.resolve(cwd);
    return p === null ? { ok: false, message: `cwd ${cwd} is a scratch/temp location, not a project` } : { ok: true, project: p, via: "cwd" };
  }
  if (looksLikePath(ref)) {
    const expanded = ref.startsWith("~") ? `${ctx.home}${ref.slice(1)}` : ref;
    const p = ctx.resolver.resolve(expanded, cwd);
    return p === null ? { ok: false, message: `${ref} is not a project path` } : { ok: true, project: p, via: "path" };
  }
  const needle = ref.toLowerCase();
  const known = activeProjects(ctx.db, null, MAX_CANDIDATES);
  const exact = known.filter((k) => baseName(k.project).toLowerCase() === needle);
  const partial = known.filter((k) => baseName(k.project).toLowerCase().includes(needle));
  const pool = exact.length > 0 ? exact : partial;
  const unique = [...new Map(pool.map((k) => [pathKey(k.project), k])).values()];
  if (unique.length === 0) return { ok: false, message: `no project with history matches "${ref}"` };
  const best = [...unique].sort((a, b) => b.calls - a.calls)[0];
  return best === undefined ? { ok: false, message: `no project matches "${ref}"` } : { ok: true, project: best.project, via: "name" };
}

export function isHome(ctx: RecallContext, project: string): boolean {
  return pathKey(project) === pathKey(ctx.home);
}
