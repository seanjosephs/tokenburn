import { asText, excerptAround } from './text.js';

const TOOL = 'heygen';
// Migration 45 collapsed HeyGen to ONE bucket. This scraper is why: it reads
// HeyGen's headline `N remaining`, which is the monthly grant PLUS the rollover
// pool combined, so it could only ever fill one of the two buckets the catalog
// used to define — and it filled the one meant to hold the smaller figure.
const BUCKET_LABEL = 'credits';

function parseNumber(s) {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function parseHeyGenCredits(input, { capturedAt = Date.now() } = {}) {
  const text = asText(input);
  if (!text) return [];

  // Match: 1,200 remaining
  const m = text.match(/([\d,]+)\s+remaining\b/i);
  if (!m) return [];

  const remaining = parseNumber(m[1]);
  if (remaining == null || remaining < 0) return [];

  const row = {
    tool: TOOL,
    bucketLabel: BUCKET_LABEL,
    remaining_amount: remaining,
    measured_at: new Date(capturedAt).toISOString(),
    via: 'browser_extension',
    confidence: 'scraped',
    raw: { source: 'HeyGen dashboard', excerpt: excerptAround(text, m.index ?? 0) },
  };
  return [row];
}

export { TOOL as HEYGEN_TOOL, BUCKET_LABEL as HEYGEN_BUCKET_LABEL };
