import { asText, excerptAround } from './text.js';

const TOOL = 'agent-opus';
// Opus labels the figure "Recurring credits"; the catalog pool carries the same
// name (migration 58). Byte-exact, per docs/CONNECTOR-CONTRACT.md §2.
const BUCKET_LABEL = 'recurring credits';

function parseNumber(s) {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function parseOpusCredits(input, { capturedAt = Date.now() } = {}) {
  const text = asText(input);
  if (!text) return [];

  // Match "Credits\n968" or "Recurring credits\n968"
  // Let's look for "Recurring credits" since it's the most specific label
  const m = text.match(/Recurring\s+credits\s*[\n:]?\s*([\d,]+)\b/i) || text.match(/Credits\s*[\n:]?\s*([\d,]+)\b/i);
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
    raw: { source: 'Agent Opus dashboard', excerpt: excerptAround(text, m.index ?? 0) },
  };
  return [row];
}

export { TOOL as OPUS_TOOL, BUCKET_LABEL as OPUS_BUCKET_LABEL };
