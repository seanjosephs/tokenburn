// The extension's copy of readingFromObservation must answer exactly as the
// helper's does (helper/src/observe.mjs). The extension cannot import from
// helper/, so the function lives twice; this keeps the two in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readingFromObservation as ext } from '../src/lib/observation-reading.js';
import { readingFromObservation as helper } from '../../helper/src/observe.mjs';

const AT = '2026-12-19T10:00:00.000Z';
const CASES = [
  [{ path: 'weekly', kind: 'window', value: { percent: 18, resets_at: '2026-12-21T09:00:00Z' } }, 'b', 'page: a.example'],
  [{ path: 'weekly', kind: 'window', value: { percent: 18 } }, 'b', 'codex'],
  [{ path: 'weekly', kind: 'window', value: {} }, 'b', 'page: a.example'],
  [{ path: 'credits', kind: 'balance', value: { amount: 310, role: 'remaining' } }, 'b', 'page: a.example'],
  [{ path: 'credits', kind: 'balance', value: { amount: 12, role: 'used' } }, 'b', 'deepseek'],
  [{ path: 'credits', kind: 'balance', value: { amount: 500, role: 'limit' } }, 'b', 'page: a.example'],
  [{ path: 'resets', kind: 'count', value: { amount: 2 } }, 'b', 'codex'],
  [{ path: 'plan', kind: 'plan', value: { text: 'Pro' } }, 'b', 'codex'],
  [{ path: 'credits', kind: 'balance', value: { amount: 1 } }, null, 'codex'],
  [null, 'b', 'codex'],
];

for (const [obs, bucket, source] of CASES) {
  test(`same answer: ${obs?.kind ?? 'nothing'} ${JSON.stringify(obs?.value ?? null)} from ${source}`, () => {
    const a = ext(obs, bucket, { measuredAt: AT, source });
    const b = helper(obs, bucket, { measuredAt: AT, source });
    assert.deepEqual(a, b);
    // Key order too, so a row reads the same on either side.
    assert.deepEqual(a && Object.keys(a), b && Object.keys(b));
  });
}
