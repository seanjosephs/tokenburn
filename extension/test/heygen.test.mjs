// HeyGen credits parser.
//
// This scraper is the whole reason migration 45 collapsed HeyGen to one bucket.
// HeyGen's panel reads `Credits  13 used · 1,706 remaining  [Monthly] [Rollover]`
// — the headline is the COMBINED total, with monthly/rollover only a breakdown
// beneath it. So there has only ever been one number to write, and the catalog
// used to define two buckets to receive it. The parser wrote the combined figure
// into the bucket labelled `monthly credits`, which was supposed to hold the
// smaller monthly grant, while a separate rollover bucket kept its own number:
// the rollover counted twice on any board that scraped after a manual entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHeyGenCredits } from '../src/lib/heygen.js';

const CAPTURED = Date.UTC(2026, 7, 27, 12, 0, 0);

test('the headline total is what it reads, and it lands on the one credits bucket', () => {
  const rows = parseHeyGenCredits('Credits  13 used · 1,706 remaining', { capturedAt: CAPTURED });
  assert.equal(rows.length, 1);
  const [r] = rows;
  assert.equal(r.tool, 'heygen');
  assert.equal(r.bucketLabel, 'credits',
    'must match the catalog label, or the reading is dropped with a log line and no error');
  assert.equal(r.remaining_amount, 1706, 'the combined headline, not the 587 monthly slice');
  assert.equal(r.via, 'browser_extension');
  assert.equal(r.confidence, 'scraped');
  assert.equal(r.measured_at, new Date(CAPTURED).toISOString());
});

test('commas are parsed, not truncated at the first group', () => {
  const [r] = parseHeyGenCredits('2,825 remaining', { capturedAt: CAPTURED });
  assert.equal(r.remaining_amount, 2825);
});

test('no match yields no row rather than a zero', () => {
  // A zero written as `scraped` onto a full account is a false signal, not a
  // degraded one — the same reason the API poller was removed on 2026-08-11.
  assert.deepEqual(parseHeyGenCredits('Credits', { capturedAt: CAPTURED }), []);
  assert.deepEqual(parseHeyGenCredits('', { capturedAt: CAPTURED }), []);
  assert.deepEqual(parseHeyGenCredits(null, { capturedAt: CAPTURED }), []);
});
