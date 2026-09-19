// Derived Gemini activity (TT-057): window rises -> activity rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRiseActivity, readGeminiActivity } from '../src/readers/gemini-activity.mjs';

const at = (iso, pct, bucket_id = 'b5h') => ({ bucket_id, measured_at: iso, used_percent: pct });

test('deriveRiseActivity: only a strictly higher used_percent counts; drops (resets) and flats do not', () => {
  const rows = deriveRiseActivity([
    at('2026-08-13T14:17:00Z', 0), at('2026-08-13T15:17:00Z', 4), at('2026-08-13T16:17:00Z', 4),
    at('2026-08-13T17:17:00Z', 9), at('2026-08-13T22:17:00Z', 0),   // reset -> ignored
    at('2026-08-13T23:17:00Z', 0),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool_slug, 'gemini-app');
  assert.equal(rows[0].turns, 2);
  assert.equal(rows[0].sessions, 2);          // 15:17 and 17:17 are 120 min apart, past the 90-minute gap
  assert.equal(rows[0].active_minutes, 0);
});

test('deriveRiseActivity: rises more than gapMinutes apart are separate sessions; buckets are independent', () => {
  const rows = deriveRiseActivity([
    at('2026-08-13T14:17:00Z', 0), at('2026-08-13T15:17:00Z', 3),            // rise 1
    at('2026-08-13T20:17:00Z', 3), at('2026-08-13T21:17:00Z', 6),            // rise 2, > 90 min later
    at('2026-08-13T14:17:00Z', 10, 'bweek'), at('2026-08-13T15:17:00Z', 11, 'bweek'), // weekly cap rise, same hour as rise 1
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].turns, 3);
  assert.equal(rows[0].sessions, 2);
});

test('deriveRiseActivity: a day with no rise produces no row; unordered input is fine', () => {
  const rows = deriveRiseActivity([
    at('2026-08-14T15:17:00Z', 2), at('2026-08-14T14:17:00Z', 0),   // out of order -> still one rise on the 14th
    at('2026-08-15T14:17:00Z', 2), at('2026-08-15T15:17:00Z', 2),   // flat day
    { bucket_id: 'b5h', measured_at: 'garbage', used_percent: 99 },
    { bucket_id: 'b5h', measured_at: '2026-08-15T16:17:00Z', used_percent: null },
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
