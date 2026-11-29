/**
 * Step 4 of distillation: Drain-like line templates. Tokens are masked
 * (numbers, hex, paths, URLs, quoted strings → `<*>`), lines are bucketed by
 * (token count, first token), and a line joins the most similar cluster in its
 * bucket when positional similarity ≥ 0.6; differing positions become `<*>`.
 */

export const WILDCARD = "<*>";
const SIMILARITY = 0.6;
/** Bound the work per line: only this many clusters per bucket are compared. */
const MAX_COMPARE = 32;
const MAX_TOKENS = 64;

const NEEDS_MASK = /[\d/\\"'`]|0x/;
const URL = /^(?:[a-z][\w+.-]*:\/\/|www\.)/i;
const QUOTED = /^(["'`]).+\1[,;:.)\]]*$/;
const PATHY = /[\\/][^\\/]*[\\/]|^[A-Za-z]:[\\/]|^\.{1,2}[\\/]/;
const HEX = /0x[0-9a-fA-F]+|\b[0-9a-fA-F]{8,}\b/g;
const NUMBER = /\d+(?:[.,:_]\d+)*/g;
const COLLAPSE_WILD = /(?:<\*>)+/g;

export function maskToken(token: string): string {
  if (!NEEDS_MASK.test(token)) return token;
  if (URL.test(token) || QUOTED.test(token) || PATHY.test(token)) return WILDCARD;
  return token.replace(HEX, WILDCARD).replace(NUMBER, WILDCARD).replace(COLLAPSE_WILD, WILDCARD);
}

export function maskLine(line: string): string[] {
  const tokens = line.trim().split(/\s+/);
  return tokens.length > MAX_TOKENS ? tokens.slice(0, MAX_TOKENS).map(maskToken) : tokens.map(maskToken);
}

interface Cluster {
  readonly id: number;
  tokens: string[];
  size: number;
}

export interface TemplateIndex {
  /** Cluster id per line, or -1 when the line was not eligible. */
  readonly clusterOf: Int32Array;
  /** Rendered template per cluster id (`<*>` for variable positions). */
  readonly templates: readonly string[];
  /** Member count per cluster id. */
  readonly sizes: readonly number[];
}

function similarity(template: readonly string[], tokens: readonly string[]): number {
  let same = 0;
  for (let k = 0; k < tokens.length; k++) {
    const t = template[k];
    if (t === tokens[k] || t === WILDCARD) same++;
  }
  return same / tokens.length;
}

function bestMatch(bucket: readonly Cluster[], tokens: readonly string[]): Cluster | null {
  let best: Cluster | null = null;
  let bestSim = SIMILARITY;
  const limit = Math.min(bucket.length, MAX_COMPARE);
  for (let c = 0; c < limit; c++) {
    const cluster = bucket[c] as Cluster;
    const sim = similarity(cluster.tokens, tokens);
    if (sim >= bestSim && (best === null || sim > bestSim)) {
      best = cluster;
      bestSim = sim;
    }
  }
  return best;
}

/** Cluster the eligible lines into templates. Deterministic: depends only on line order. */
export function buildTemplates(lines: readonly string[], eligible: (index: number) => boolean): TemplateIndex {
  const clusterOf = new Int32Array(lines.length).fill(-1);
  const clusters: Cluster[] = [];
  const buckets = new Map<string, Cluster[]>();
  for (let i = 0; i < lines.length; i++) {
    if (!eligible(i)) continue;
    const tokens = maskLine(lines[i] as string);
    const key = `${tokens.length}\u0000${tokens[0] ?? ""}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(key, bucket);
    }
    const match = bestMatch(bucket, tokens);
    if (match !== null) {
      match.tokens = match.tokens.map((t, k) => (t === tokens[k] ? t : WILDCARD));
      match.size++;
      clusterOf[i] = match.id;
      continue;
    }
    const created: Cluster = { id: clusters.length, tokens: [...tokens], size: 1 };
    clusters.push(created);
    bucket.push(created);
    clusterOf[i] = created.id;
  }
  return {
    clusterOf,
    templates: clusters.map((c) => c.tokens.join(" ")),
    sizes: clusters.map((c) => c.size),
  };
}
