import { describe, expect, test } from "bun:test";
import { activeProjects, buildBrief } from "../../src/recall/brief";
import { findFixes, ftsOrQuery } from "../../src/recall/fix";
import { findLessons, toolGroup } from "../../src/recall/lessons";
import { findPrs, searchIndex, urlPhrase } from "../../src/recall/search";
import { listSessions, pickTurns, replaySession } from "../../src/recall/sessions";
import { computeStats } from "../../src/recall/stats";
import { findSessionByPrefix, getSession } from "../../src/recall/rows";
import type { SessionRow } from "../../src/store/schema";
import { APP, S1, S2, S3, SC, SITE, scenario, TS2307 } from "./fixture";

describe("findFixes", () => {
  test("finds the past TS2307 failure, its fix, and skips the live session", () => {
    const f = scenario();
    const r = findFixes(f.db, { text: TS2307, project: APP, excludeSession: SC, limit: 4 });
    expect(r.matches[0]?.failure.id).toBe("s1-build-fail");
    expect(r.matches[0]?.recovery.outcome).toBe("resolved");
    expect(r.matches[0]?.recovery.actions.map((a) => a.id)).toEqual(["s1-edit-tsconfig"]);
    expect(r.matches.some((m) => m.failure.session_id === SC)).toBe(false);
  });
  test("includes the live session when asked", () => {
    const f = scenario();
    const r = findFixes(f.db, { text: TS2307, project: null, excludeSession: null, limit: 4 });
    expect(r.matches.some((m) => m.failure.session_id === SC)).toBe(true);
  });
  test("returns nothing for text without distinctive terms", () => {
    const f = scenario();
    expect(findFixes(f.db, { text: "!!! ??", project: null, excludeSession: null, limit: 4 }).matches).toHaveLength(0);
  });
  test("ftsOrQuery quotes every term", () => {
    expect(ftsOrQuery(["a", 'b"c'])).toBe('"a" OR "b""c"');
  });
});

describe("findLessons", () => {
  test("clusters the not-read-yet mistake across Edit and Write with a hint and the usual recovery", () => {
    const f = scenario();
    const r = findLessons(f.db, { project: null, since: null, minCount: 2, limit: 10, sample: 6 });
    const top = r.lessons[0];
    expect(top?.group).toBe("Edit/Write");
    expect(top?.count).toBe(3);
    expect(top?.sessions).toBe(3);
    expect(top?.pattern).toBe("Read same file → retry");
    expect(top?.recovered).toBe(3);
    expect(top?.hint).toContain("Read the file");
    expect(r.totalErrors).toBe(7);
  });
  test("filters by project and minimum count", () => {
    const f = scenario();
    const site = findLessons(f.db, { project: SITE, since: null, minCount: 1, limit: 10, sample: 2 });
    expect(site.totalErrors).toBe(2);
    expect(site.lessons.map((l) => l.headline)).toContain("exit code 1, no output");
    const strict = findLessons(f.db, { project: null, since: null, minCount: 4, limit: 10, sample: 2 });
    expect(strict.lessons).toHaveLength(0);
  });
  test("harness conditions are excluded by default and cross-session patterns rank first", () => {
    const f = scenario();
    for (let i = 0; i < 5; i++) {
      f.call({ id: `outage-${i}`, session: S3, file: 3, seq: 100 + i, ts: `2026-11-25T09:3${i}:00.000Z`, tool: "Bash", target: "npm run dev", project: SITE, status: "error", result: "qwen3.6-colibri is temporarily unavailable, so auto mode cannot determine the safety of Bash right now." });
      f.call({ id: `burst-${i}`, session: S3, file: 3, seq: 200 + i, ts: `2026-11-25T09:4${i}:00.000Z`, tool: "WebFetch", target: "https://x.dev", project: SITE, status: "error", result: "Request failed with status code 418" });
    }
    const r = findLessons(f.db, { project: null, since: null, minCount: 2, limit: 10, sample: 2 });
    expect(r.lessons.some((l) => l.headline.includes("auto mode cannot determine"))).toBe(false);
    expect(r.lessons[0]?.headline).toContain("File has not been read yet");
    expect(r.lessons.findIndex((l) => l.group === "WebFetch")).toBeGreaterThan(0);
    const all = findLessons(f.db, { project: null, since: null, minCount: 2, limit: 10, sample: 2, includeHarness: true });
    expect(all.lessons.some((l) => l.headline.includes("auto mode cannot determine"))).toBe(true);
  });
  test("toolGroup collapses tool families", () => {
    expect(toolGroup("PowerShell")).toBe("shell");
    expect(toolGroup("MultiEdit")).toBe("Edit/Write");
    expect(toolGroup("mcp__claude-in-chrome__computer")).toBe("chrome:computer");
    expect(toolGroup("mcp__Claude_Browser__navigate")).toBe("browser:navigate");
    expect(toolGroup("mcp__vercel__list")).toBe("vercel:list");
    expect(toolGroup("WebFetch")).toBe("WebFetch");
  });
});

describe("buildBrief", () => {
  test("assembles sessions, thread, commands, failures, hot files and PRs for a project", () => {
    const f = scenario();
    const incidental = buildBrief(f.db, { project: APP, currentSession: SC, since: null, limit: 8 });
    expect(incidental.sessions.map((s) => s.id)).toEqual([S2, S1]);
    f.call({ id: "sc-test", session: SC, file: 4, seq: 30, ts: "2026-11-29T09:02:00.000Z", tool: "Bash", target: "bun test", project: APP });
    const b = buildBrief(f.db, { project: "c:/GITREPOS/app", currentSession: SC, since: null, limit: 8 });
    expect(b.sessions.map((s) => s.id)).toEqual([SC, S2, S1]);
    expect(b.sessions[0]?.current).toBe(true);
    expect(b.thread?.sessionId).toBe(S2);
    expect(b.thread?.lastAsk?.text).toBe("add tests for the lexer");
    expect(b.thread?.lastReply?.text).toContain("next: publish");
    expect(b.commands.map((c) => c.family)).toEqual(["bun test", "bun run build"]);
    expect(b.commands[0]).toMatchObject({ ok: 3, failed: 1 });
    expect(b.failures.map((l) => l.group)).toContain("shell");
    expect(b.hotFiles.map((h) => h.path)).toEqual([
      `${APP}/src/lexer.ts`,
      `${APP}/test/lexer.test.ts`,
      `${APP}/src/a.ts`,
      `${APP}/tsconfig.json`,
    ]);
    expect(b.prs.map((p) => p.number)).toEqual([3]);
    expect(b.totals.calls).toBe(16);
  });
  test("honors the since filter and handles unknown projects", () => {
    const f = scenario();
    const recent = buildBrief(f.db, { project: APP, currentSession: null, since: "2026-11-21T00:00:00Z", limit: 8 });
    expect(recent.sessions.map((s) => s.id)).toEqual([]);
    expect(recent.thread).toBeNull();
    const none = buildBrief(f.db, { project: "C:/nowhere", currentSession: null, since: null, limit: 8 });
    expect(none.totals.calls).toBe(0);
    expect(none.prs).toEqual([]);
  });
  test("activeProjects orders by recency", () => {
    const f = scenario();
    expect(activeProjects(f.db, null, 5).map((p) => p.project)).toEqual([APP, SITE]);
    expect(activeProjects(f.db, "2026-11-26T00:00:00Z", 5).map((p) => p.project)).toEqual([APP]);
  });
});

describe("searchIndex", () => {
  const base = { kinds: [], project: null, since: null, excludeSession: null, limit: 10 } as const;
  test("all-terms match with snippet highlighting", () => {
    const f = scenario();
    const r = searchIndex(f.db, { ...base, query: "moduleResolution bundler" });
    expect(r.mode).toBe("all-terms");
    expect(r.hits[0]?.kind).toBe("edit");
    expect(r.hits[0]?.snippet).toContain("«");
  });
  test("falls back to any-term, honors kinds/project/exclusion, and raw syntax", () => {
    const f = scenario();
    expect(searchIndex(f.db, { ...base, query: "lexer zebra" }).mode).toBe("any-term");
    const errorsOnly = searchIndex(f.db, { ...base, query: "TS2307", kinds: ["error"], excludeSession: SC });
    expect(errorsOnly.hits.map((h) => h.ref)).toEqual(["c:s1-build-fail"]);
    expect(searchIndex(f.db, { ...base, query: "header", project: SITE }).hits.every((h) => h.project === SITE)).toBe(true);
    expect(searchIndex(f.db, { ...base, query: '"bun test" OR publish' }).mode).toBe("raw");
    expect(searchIndex(f.db, { ...base, query: "   " }).mode).toBe("none");
    expect(searchIndex(f.db, { ...base, query: "since:2026" }).hits.length).toBeGreaterThanOrEqual(0);
  });
});

describe("sessions and stats", () => {
  test("listSessions orders by recency and filters by project", () => {
    const f = scenario();
    expect(listSessions(f.db, { project: null, since: null, limit: 10 }).map((s) => s.id)).toEqual([SC, S3, S2, S1]);
    expect(listSessions(f.db, { project: SITE, since: null, limit: 10 }).map((s) => s.id)).toEqual([S3]);
    expect(listSessions(f.db, { project: null, since: "2026-11-24T00:00:00Z", limit: 1 }).map((s) => s.id)).toEqual([SC]);
  });
  test("replaySession splits into turns with tool counts, edits and replies", () => {
    const f = scenario();
    const r = replaySession(f.db, getSession(f.db, S1) as SessionRow);
    expect(r.turns).toHaveLength(1);
    const turn = r.turns[0];
    expect(turn?.calls).toHaveLength(8);
    expect(turn?.errors).toBe(2);
    expect(turn?.edited).toEqual([`${APP}/tsconfig.json`, `${APP}/src/a.ts`]);
    expect(turn?.reply?.text).toContain("moduleResolution");
    expect(turn?.toolCounts[0]).toEqual(["Bash", 3]);
  });
  test("pickTurns keeps the start and the most recent turns of a long session", () => {
    const f = scenario();
    const turn = replaySession(f.db, getSession(f.db, S1) as SessionRow).turns[0];
    const turns = Array.from({ length: 30 }, () => turn).filter((t): t is NonNullable<typeof t> => t !== undefined);
    const w = pickTurns(turns, 20);
    expect([w.head.length, w.hidden.length, w.tail.length]).toEqual([2, 10, 18]);
    expect(pickTurns(turns.slice(0, 5), 20).hidden).toHaveLength(0);
    expect(pickTurns(turns, 1)).toMatchObject({ head: [], tail: [turn] });
  });
  test("findSessionByPrefix needs 4+ hex chars, matches prefixes, and has no wildcards", () => {
    const f = scenario();
    expect(findSessionByPrefix(f.db, "111")).toEqual([]);
    expect(findSessionByPrefix(f.db, "1111").map((s) => s.id)).toEqual([S1]);
    expect(findSessionByPrefix(f.db, "____")).toEqual([]);
    expect(findSessionByPrefix(f.db, "%%%%")).toEqual([]);
    expect(findSessionByPrefix(f.db, "11111111-AAAA").map((s) => s.id)).toEqual([S1]);
  });
  test("findPrs answers #N, PR N, pull/N and known bare numbers; urlPhrase quotes URL tokens", () => {
    const f = scenario();
    for (const q of ["#3", "PR 3", "pr#3", "https://github.com/me/app/pull/3", "3"]) {
      expect(findPrs(f.db, q).map((p) => p.number)).toEqual([3]);
    }
    expect(findPrs(f.db, "#99")).toEqual([]);
    expect(findPrs(f.db, "lexer")).toEqual([]);
    expect(urlPhrase("https://github.com/me/app/pull/3")).toBe('"https github com me app pull 3"');
  });
  test("computeStats totals", () => {
    const f = scenario();
    const s = computeStats(f.db, null, 10);
    expect(s.sessions).toBe(4);
    expect(s.calls).toBe(20);
    expect(s.errors).toBe(7);
    expect(s.prompts).toBe(4);
    expect(s.costUsd).toBe(1.5);
    expect(s.tools[0]?.tool).toBe("Bash");
    expect(s.projects[0]?.project).toBe(APP);
    expect(computeStats(f.db, "2026-11-28T00:00:00Z", 5).calls).toBe(1);
  });
});
