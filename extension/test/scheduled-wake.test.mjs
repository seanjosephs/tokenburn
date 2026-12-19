import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWakeLog, WAKE_LOG_MAX, WAKE_TARGETS, WAKE_ALARM_NAME, POST_RESET_ALARM_NAME,
  WAKE_INTERVAL_MINUTES, postResetWakeTime,
} from '../src/lib/scheduled-wake.js';

test('appendWakeLog appends and caps at max, dropping oldest first', () => {
  const log = [{ at: 1 }, { at: 2 }];
  const next = appendWakeLog(log, { at: 3 }, 2);
  assert.deepEqual(next, [{ at: 2 }, { at: 3 }]);
});

test('appendWakeLog starts fresh from an empty/undefined log', () => {
  assert.deepEqual(appendWakeLog(undefined, { at: 1 }), [{ at: 1 }]);
});

test('appendWakeLog defaults to WAKE_LOG_MAX when no max given', () => {
  const log = Array.from({ length: WAKE_LOG_MAX }, (_, i) => ({ at: i }));
  const next = appendWakeLog(log, { at: 'new' });
  assert.equal(next.length, WAKE_LOG_MAX);
  assert.deepEqual(next[next.length - 1], { at: 'new' });
  assert.deepEqual(next[0], { at: 1 }); // oldest ({at:0}) dropped
});

test('wake constants: hourly cadence, correct alarm name', () => {
  assert.equal(WAKE_INTERVAL_MINUTES, 60);
  assert.equal(WAKE_ALARM_NAME, 'tokentool-scheduled-wake');
});

test('wake targets: Gemini and Flow usage surfaces, no composer marker', () => {
  const byTool = Object.fromEntries(WAKE_TARGETS.map((t) => [t.tool, t.url]));
  assert.equal(byTool['Gemini'], 'https://gemini.google.com/usage');
  assert.match(byTool['Google Flow'], /one\.google\.com\/ai\/activity\?/); // full deep link, not the bare bounce
  // Claude Code was a wake target until TT-073 gave the helper a browser-free
  // get_usage reader; the extension no longer opens a tab for it at all.
  assert.equal(byTool['Claude Code'], undefined);
  // TT-034 retired the "hi"-typing wake: no target carries the old ping marker.
  for (const t of WAKE_TARGETS) assert.doesNotMatch(t.url, /tokenburn-ping/);
});

test('postResetWakeTime schedules 60s after Gemini 5-hour resets_at and ignores weekly/past', () => {
  const nowMs = Date.parse('2026-12-09T19:52:52Z');
  const resets = '2026-12-09T20:12:00.000Z';
  const when = postResetWakeTime([
    { tool: 'gemini-app', bucketLabel: 'weekly cap', resets_at: '2026-12-13T11:12:00.000Z' },
    { tool: 'gemini-app', bucketLabel: '5-hour window', resets_at: resets },
  ], { nowMs });
  assert.equal(POST_RESET_ALARM_NAME, 'tokentool-gemini-post-reset');
  assert.equal(when, Date.parse(resets) + 60_000);
  // Past reset -> null
  assert.equal(postResetWakeTime([
    { tool: 'gemini-app', bucketLabel: '5-hour window', resets_at: '2026-12-09T19:00:00.000Z' },
  ], { nowMs }), null);
});
