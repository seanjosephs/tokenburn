// Derived Gemini activity (TT-057): window rises -> activity rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRiseActivity, readGeminiActivity } from '../src/readers/gemini-activity.mjs';

const at = (iso, pct, bucket_id = 'b5h') => ({ bucket_id, measured_at: iso, used_percent: pct });

// Activity is bucketed by the machine's local day, so the instants are built
// from local wall-clock parts (August 2026, day/hour/minute). Fixed UTC strings
// put a late-evening reading on the next day east of UTC.
const L = (d, h, mi) => new Date(2026, 7, d, h, mi, 0).toISOString();

test('deriveRiseActivity: only a strictly higher used_percent counts; drops (resets) and flats do not', () => {
  const rows = deriveRiseActivity([
    at(L(13, 14, 17), 0), at(L(13, 15, 17), 4), at(L(13, 16, 17), 4),
    at(L(13, 17, 17), 9), at(L(13, 22, 17), 0),   // reset -> ignored
    at(L(13, 23, 17), 0),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool_slug, 'gemini-app');
  assert.equal(rows[0].turns, 2);
  assert.equal(rows[0].sessions, 2);          // 15:17 and 17:17 are 120 min apart, past the 90-minute gap
  assert.equal(rows[0].active_minutes, 0);
});

test('deriveRiseActivity: rises more than gapMinutes apart are separate sessions; buckets are independent', () => {
  const rows = deriveRiseActivity([
    at(L(13, 14, 17), 0), at(L(13, 15, 17), 3),            // rise 1
    at(L(13, 20, 17), 3), at(L(13, 21, 17), 6),            // rise 2, > 90 min later
    at(L(13, 14, 17), 10, 'bweek'), at(L(13, 15, 17), 11, 'bweek'), // weekly cap rise, same hour as rise 1
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].turns, 3);
  assert.equal(rows[0].sessions, 2);
});

test('deriveRiseActivity: a day with no rise produces no row; unordered input is fine', () => {
  const rows = deriveRiseActivity([
    at(L(14, 15, 17), 2), at(L(14, 14, 17), 0),   // out of order -> still one rise on the 14th
    at(L(15, 14, 17), 2), at(L(15, 15, 17), 2),   // flat day
    { bucket_id: 'b5h', measured_at: 'garbage', used_percent: 99 },
    { bucket_id: 'b5h', measured_at: L(15, 16, 17), used_percent: null },
  ]);
  assert.deepEqual(rows.map((r) => [r.day, r.turns]), [['2026-08-14', 1]]);
});

test('readGeminiActivity: no Gemini buckets -> no rows and no readings fetch', async () => {
  let fetched = false;
  const rows = await readGeminiActivity({}, {
    bucketIdsBySlug: async () => [],
    recentReadings: async () => { fetched = true; return []; },
  });
  assert.deepEqual(rows, []);
  assert.equal(fetched, false);
});
