// Google Flow credits parser (labs.google Flow "Google Flow activity" panel).
//
// The panel shows TWO counters side by side:
//   "Google Flow credits"  825   Refreshes on Jul 21
//   "AI credits"           0     Used when you're out of Google Flow credits
// We track ONLY the first. The v1 parser matched the bare word "credits" and
// grabbed the "AI credits 0" decoy, so the dial read 0 while the real balance
// was 825 — hence this anchors on the exact "Google Flow credits" label and
// takes the number attached to it. Confidence 'scraped'.
//
// Pure ESM, zero deps, no chrome.* — node --test safe.

import { asText, excerptAround } from './text.js';

const TOOL = 'google-flow';
const BUCKET_LABEL = 'monthly credits'; // google-flow::monthly credits (fixed monthly, allotment 1000)

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseNumber(s) {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// "Refreshes on Jul 21" -> ISO at the next occurrence of that month/day.
// The label carries no year; roll to next year if the date already passed.
function parseRefresh(text, capturedAt) {
  const m = text.match(/refreshes?\s+on\s+([A-Za-z]{3,})\.?\s+(\d{1,2})\b/i);
  if (!m) return null;
  const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
  const day = parseInt(m[2], 10);
  if (mon == null || !(day >= 1 && day <= 31)) return null;
  const y = new Date(capturedAt).getUTCFullYear();
  let d = Date.UTC(y, mon, day, 12, 0, 0);
  if (d < capturedAt - 36 * 3600 * 1000) d = Date.UTC(y + 1, mon, day, 12, 0, 0); // already refreshed this cycle
  return Number.isFinite(d) ? new Date(d).toISOString() : null;
}

/**
 * Flow page text (or HTML) -> at most one reader row (remaining Google Flow credits).
 * Empty array when the "Google Flow credits" counter isn't visible. The bare
 * "AI credits" pool and the "...credits are included in your plan" blurb never win.
 * measured_at = capture time: the state was true when the user saw it.
 */
export function parseFlowCredits(input, { capturedAt = Date.now() } = {}) {
  const text = asText(input);
  if (!text) return [];

  // Anchor on the exact label, then the number attached to it. Requiring a
  // digit immediately after the label rejects the "...credits are included..."
  // intro and the "AI credits" counter (different label, no "google flow").
  //   "Google Flow credits 825"  |  "Google Flow credits\n825"  |  "...credits: 825"
  const m =
    text.match(/google\s+flow\s+credits\s*[:\-]?\s*([\d,]+)\b/i) ||
    // fraction form, if Flow ever renders "825 / 1,000 Google Flow credits"
    text.match(/([\d,]+)\s*\/\s*[\d,]+\s+google\s+flow\s+credits\b/i);
  if (!m) return [];

  const remaining = parseNumber(m[1]);
  if (remaining == null || remaining < 0) return [];

  const resets_at = parseRefresh(text, capturedAt);
  const row = {
    tool: TOOL,
    bucketLabel: BUCKET_LABEL,
    remaining_amount: remaining,
    measured_at: new Date(capturedAt).toISOString(),
    via: 'browser_extension',
    confidence: 'scraped',
    raw: { source: 'Google Flow activity panel', excerpt: excerptAround(text, m.index ?? 0) },
  };
  if (resets_at) row.resets_at = resets_at; // real refresh date beats the server's monthly anchor
  return [row];
}

export { TOOL as FLOW_TOOL, BUCKET_LABEL as FLOW_BUCKET_LABEL };
