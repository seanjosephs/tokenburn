// Gemini activity reader — Tokenburn local helper (TT-057).
//
// Gemini has no local session log, so the activity table never had a
// `gemini-app` row and the Value tab judged Google AI Pro on a zero it never
// measured. It DOES have one honest trace: the extension's hourly scheduled
// wake scrapes gemini.google.com/usage, and a window's used_percent can only
// RISE when Sean actually used Gemini (the wake types nothing and sends
// nothing). A reset shows as a drop and is ignored.
//
// So: per bucket, order readings by time; every strictly-higher used_percent
// than the previous reading is one "rise". Rises roll up per machine-local day
// (same convention as the session-log reader) into one activity row:
//   turns          = number of rises (hourly resolution — a floor, not a count
//                    of prompts)
//   sessions       = rises merged into blocks (a gap > gapMinutes ends one)
//   active_minutes = 0 — we cannot see hands-on time, and claiming it would be
//                    fake precision (Bible #30). The Value row says "hours
//                    collecting" and the verdict runs on active days alone.
//   projects       = 0
// Rows only exist for days with at least one rise; an unused day stays absent,
// which is exactly "no measured use" for that day.
// Zero dependencies — Node built-ins only.

import { dayKey, mergeInstant } from './activity.mjs';

export const GEMINI_ACTIVITY_DEFAULTS = {
  slug: 'gemini-app',
  days: 30,          // window of readings to derive from
  gapMinutes: 90,    // > this between rises = a new session block (wakes are hourly)
};

// Pure: readings [{bucket_id, measured_at, used_percent}] -> activity rows.
// Readings may arrive in any order and across several buckets.
export function deriveRiseActivity(readings, opts = {}) {
  const { slug, gapMinutes } = { ...GEMINI_ACTIVITY_DEFAULTS, ...opts };
  const byBucket = new Map();
  for (const r of readings || []) {
    if (!r || !r.bucket_id || r.used_percent == null) continue;
    const t = Date.parse(r.measured_at);
    if (!isFinite(t)) continue;
    if (!byBucket.has(r.bucket_id)) byBucket.set(r.bucket_id, []);
    byBucket.get(r.bucket_id).push({ t, pct: Number(r.used_percent) });
  }
  const riseTimes = [];
  for (const list of byBucket.values()) {
    list.sort((a, b) => a.t - b.t);
    for (let i = 1; i < list.length; i++) {
      if (list[i].pct > list[i - 1].pct) riseTimes.push(list[i].t);
    }
  }
  riseTimes.sort((a, b) => a - b);
  const gapMs = gapMinutes * 60_000;
  const days = new Map(); // day -> { turns, blocks }
  for (const t of riseTimes) {
    const day = dayKey(t);
    const d = days.get(day) ?? { turns: 0, blocks: [] };
    d.turns += 1;
    mergeInstant(d.blocks, t, gapMs);
    days.set(day, d);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({
    tool_slug: slug, day, sessions: d.blocks.length, turns: d.turns, active_minutes: 0, projects: 0,
  }));
}

// Live: the caller's own Gemini buckets -> their recent readings -> rows.
// `bucketIdsBySlug(cfg, slug)` and `recentReadings(cfg, ids, sinceIso)` are
// injected so this stays testable without a network.
export async function readGeminiActivity(cfg, { bucketIdsBySlug, recentReadings }, opts = {}) {
  const o = { ...GEMINI_ACTIVITY_DEFAULTS, ...opts };
  const ids = await bucketIdsBySlug(cfg, o.slug);
  if (!ids.length) return [];
  const since = new Date(Date.now() - o.days * 86_400_000).toISOString();
  const readings = await recentReadings(cfg, ids, since);
  return deriveRiseActivity(readings, o);
}
