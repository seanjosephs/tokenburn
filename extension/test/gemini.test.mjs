// Gemini usage-page parser — driven by the fixture mirroring the REAL page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseGeminiUsage } from '../src/lib/gemini.js';
import { htmlToText } from '../src/lib/text.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'fixtures', 'gemini-usage.sample.html'), 'utf8');
const CAPTURED = Date.UTC(2026, 6, 3, 17, 0, 0);

test('real page ("Current usage" + "Weekly limit") -> both dials, correctly assigned', () => {
  const rows = parseGeminiUsage(html, { capturedAt: CAPTURED });
  assert.equal(rows.length, 2);
  const fiveH = rows.find((r) => r.bucketLabel === '5-hour window');
  const weekly = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.ok(fiveH && weekly, 'both windows present');
  // The whole bug: "Current usage" is the short window (1% used), NOT weekly.
  assert.equal(fiveH.used_percent, 1);
  assert.equal(weekly.used_percent, 5); // weekly's own 5%, never the current-usage 1%
  for (const r of rows) {
    assert.equal(r.tool, 'gemini-app');
    assert.equal(r.via, 'browser_extension');
    assert.equal(r.confidence, 'scraped');
    assert.equal(r.measured_at, new Date(CAPTURED).toISOString());
    assert.ok(r.raw.excerpt.length > 0);
  }
});

test('the current-usage percent never bleeds into the weekly card', () => {
  // Regression for the exact reported symptom: weekly read 99% left (= 1% used).
  const rows = parseGeminiUsage(html, { capturedAt: CAPTURED });
  const weekly = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.notEqual(weekly.used_percent, 1);
});

test('innerText (pre-stripped) parses the same as HTML', () => {
  const rows = parseGeminiUsage(htmlToText(html), { capturedAt: CAPTURED });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.bucketLabel === '5-hour window').used_percent, 1);
});

test('absolute resets resolve to a future instant (tz-tolerant)', () => {
  const rows = parseGeminiUsage(html, { capturedAt: CAPTURED });
  for (const r of rows) {
    assert.ok(r.resets_at, `${r.bucketLabel} carries a reset`);
    assert.ok(new Date(r.resets_at).getTime() > CAPTURED - 86400e3, 'reset is not stale-past');
  }
});

test('legacy "5-hour limit" + relative reset still parses (older locale/plan)', () => {
  const rows = parseGeminiUsage('5-hour limit 88% used. Resets in 45 min\nWeekly limit 42% used Resets in 3 days',
    { capturedAt: CAPTURED });
  const fiveH = rows.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(fiveH.used_percent, 88);
  assert.equal(fiveH.resets_at, new Date(CAPTURED + 45 * 60_000).toISOString());
});

test('weekly-only surface -> one row', () => {
  const rows = parseGeminiUsage('Weekly limit\n42% used\nResets Jul 9 at 6:00 AM', { capturedAt: CAPTURED });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap');
  assert.equal(rows[0].used_percent, 42);
});

test('no usage numbers -> empty (chat view, marketing copy, empty, null)', () => {
  assert.deepEqual(parseGeminiUsage('Gemini can make mistakes. 5-hour limit applies.'), []);
  assert.deepEqual(parseGeminiUsage(''), []);
  assert.deepEqual(parseGeminiUsage(null), []);
});

test('a stray bare percent ("99% battery") is not claimed — requires "% used"', () => {
  const filler = 'lorem ipsum dolor sit amet '.repeat(12);
  assert.deepEqual(parseGeminiUsage(`Current usage ${filler} 99% battery`, { capturedAt: CAPTURED }), []);
});
