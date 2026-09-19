// Gemini usage-page parser (gemini.google.com — Settings > Usage limits).
// Passive, honest v1: the content script reads the page text WHEN THE USER
// VISITS it and ships an excerpt here. Confidence is 'scraped' — a DOM/UI
// read, not an API.
//
// The REAL page (captured 2026-07-03) shows two cards:
//   Current usage        1% used    Resets at 11:12 AM
//   Weekly limit    Resets Jul 5 at 6:12 AM    5% used
// Note: the short window is titled "Current usage", NOT "5-hour" — the earlier
// synthetic fixture guessed "5-hour limit", so the 5-hour anchor never matched
// and the weekly card scooped up the current-usage percent. Fix: anchor on the
// real headings and read each card ONLY within its own segment (heading -> next
// heading), so the short-window percent can never bleed into weekly.
//
// Pure ESM, zero deps, no chrome.* — node --test safe.

import { asText, findAll, excerptAround } from './text.js';

const TOOL = 'gemini-app';

// Pinned routing (byte-exact bucket labels, per supabase/seed.sql). Anchors
// accept the real heading first, then legacy/locale variants.
const WINDOWS = [
  { label: '5-hour window', anchor: /current usage|5[\s-]?h(?:ou)?r|five[\s-]hour/i },
  { label: 'weekly cap',    anchor: /weekly(?:\s+limit)?\b|7[\s-]?day/i },
];

// Prefer the "X% used" form (unambiguous), fall back to a bare percent.
const PCT_USED_RE = /(\d{1,3}(?:\.\d+)?)\s*%\s*used/i;
const PCT_RE = /(\d{1,3}(?:\.\d+)?)\s*%/;

// Relative "Resets in 2 hr 15 min".
const RESETS_IN_RE = /resets?\s+in\s+(?:(\d+)\s*(?:hours?|hrs?|hr|h)\b)?\s*(?:(\d+)\s*(?:minutes?|mins?|min|m)\b)?/i;
// Absolute "Resets at 11:12 AM" | "Resets Jul 5 at 6:12 AM" | "Resets on Jul 5, 6:12 AM".
const RESETS_ABS_RE = /resets?\s+(?:on\s+)?(?:([A-Za-z]{3,})\.?\s+(\d{1,2})[\s,]*)?(?:at\s+)?(\d{1,2}):(\d{2})\s*([ap]m)/i;
const MONTHS = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };

// Resolve a reset out of ONE card's text segment. Absolute times are computed
// in the runtime's local tz — correct in the browser (service worker = user's
// tz, same as the page); node --test asserts tz-tolerantly.
function resetFromSegment(seg, capturedAt) {
  const rel = seg.match(RESETS_IN_RE);
  if (rel && (rel[1] || rel[2])) {
    const ms = (Number(rel[1] || 0) * 3600 + Number(rel[2] || 0) * 60) * 1000;
    return ms > 0 ? new Date(capturedAt + ms).toISOString() : null;
  }
  const abs = seg.match(RESETS_ABS_RE);
  if (abs) {
    let hour = Number(abs[3]) % 12;
    if (/pm/i.test(abs[5])) hour += 12;
    const min = Number(abs[4]);
    const base = new Date(capturedAt);
    let d;
    if (abs[1] && abs[2] != null) {
      const mon = MONTHS[abs[1].slice(0, 3).toLowerCase()];
      if (mon == null) return null;
      d = new Date(base.getFullYear(), mon, Number(abs[2]), hour, min);
      if (d.getTime() < capturedAt - 36 * 3600e3) d = new Date(base.getFullYear() + 1, mon, Number(abs[2]), hour, min);
    } else {
      d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, min);
      if (d.getTime() <= capturedAt) d = new Date(d.getTime() + 86400e3); // time already passed today -> next day
    }
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  return null;
}

/**
 * Usage-page text (or HTML) -> reader rows. Empty array when no usage numbers
 * are visible. Each card's percent + reset are read only inside that card's
 * segment (its heading to the next heading), so the two windows never cross.
 * measured_at = capture time: the state was true when the user saw it.
 */
export function parseGeminiUsage(input, { capturedAt = Date.now() } = {}) {
  const text = asText(input);
  if (!text || !PCT_RE.test(text)) return [];

  // Segment boundaries = every window heading position, in order.
  const anchors = WINDOWS
    .flatMap(({ label, anchor }) => findAll(text, anchor).map((a) => ({ label, index: a.index })))
    .sort((a, b) => a.index - b.index);
  if (!anchors.length) return [];

  const measured_at = new Date(capturedAt).toISOString();
  const rows = [];
  for (const { label, anchor } of WINDOWS) {
    const hits = findAll(text, anchor);
    if (!hits.length) continue;
    const start = hits[0].index;
    const next = anchors.find((a) => a.index > start);
    const seg = text.slice(start, next ? next.index : text.length);

    // Require the "X% used" form — the real page always uses it, and it rejects
    // stray bare percents ("99% battery") the old distance heuristic guarded against.
    const pm = seg.match(PCT_USED_RE);
    if (!pm) continue;
    const pct = Number(pm[1]);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) continue;

    const resets_at = resetFromSegment(seg, capturedAt);
    rows.push({
      tool: TOOL,
      bucketLabel: label,
      used_percent: pct,
      resets_at,
      measured_at,
      via: 'browser_extension',
      confidence: 'scraped',
      raw: { source: 'gemini.google.com usage page (DOM text)', excerpt: excerptAround(text, start) },
    });
  }
  return rows;
}

export { TOOL as GEMINI_TOOL };
