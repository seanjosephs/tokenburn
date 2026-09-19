// rows.js — row building, addressing keys, change detection (port of helper/src/rows.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRow, readingKey, sameReading, shouldWrite } from '../src/lib/rows.js';

const reading = {
  tool: 'claude-code',
  bucketLabel: '5-hour window',
  used_percent: 6,
  resets_at: '2026-07-01T19:20:00.000Z',
  measured_at: '2026-07-01T18:20:00.000Z',
  via: 'browser_extension',
  confidence: 'measured',
  raw: { window: '5h' },
  extraneous: 'dropped',
};

test('buildRow copies exactly the contract columns and drops extras', () => {
  const row = buildRow(reading, 'bucket-1');
  assert.deepEqual(row, {
    bucket_id: 'bucket-1',
    used_percent: 6,
    resets_at: '2026-07-01T19:20:00.000Z',
    measured_at: '2026-07-01T18:20:00.000Z',
    via: 'browser_extension',
    confidence: 'measured',
    raw: { window: '5h' },
  });
});

test('buildRow -> null for a metric-less reading (readings_has_some_value)', () => {
  assert.equal(buildRow({ via: 'browser_extension', confidence: 'scraped' }, 'b'), null);
});

test('readingKey is slug::label, byte-exact', () => {
  assert.equal(readingKey(reading), 'claude-code::5-hour window');
});

test('sameReading compares metrics + resets_at, ignores measured_at/via', () => {
  const a = { used_percent: 6, resets_at: 'X', measured_at: 't1', via: 'browser_extension' };
  const b = { used_percent: 6, resets_at: 'X', measured_at: 't2', via: 'manual' };
  assert.ok(sameReading(a, b));
  assert.ok(!sameReading(a, { ...b, used_percent: 7 }));
  assert.ok(!sameReading(a, { ...b, resets_at: 'Y' }));
});

test('shouldWrite: first sighting and changed values always write', () => {
  const row = { used_percent: 6, resets_at: 'X', measured_at: 't2' };
  assert.ok(shouldWrite(row, undefined));
  assert.ok(shouldWrite(row, { used_percent: 5, resets_at: 'X', measured_at: 't1', writtenAt: 0 }));
});

test('shouldWrite: unchanged within heartbeat is skipped, past heartbeat writes', () => {
  const nowMs = 1_000_000_000;
  const row = { used_percent: 6, resets_at: 'X', measured_at: 't2' };
  const recent = { used_percent: 6, resets_at: 'X', measured_at: 't1', writtenAt: nowMs - 100_000 };
  const old = { ...recent, writtenAt: nowMs - 500_000 };
  assert.ok(!shouldWrite(row, recent, { nowMs }));
  assert.ok(shouldWrite(row, old, { nowMs }));
});

test('shouldWrite: heartbeat re-writes the same observation past the window (staleness = nobody checked)', () => {
  const nowMs = 1_000_000_000;
  const row = { used_percent: 6, resets_at: 'X', measured_at: 't1' };
  const oldWrite = { used_percent: 6, resets_at: 'X', measured_at: 't1', writtenAt: nowMs - 500_000 };
  const freshWrite = { ...oldWrite, writtenAt: nowMs - 100_000 };
  assert.ok(shouldWrite(row, oldWrite, { nowMs }), 'past the heartbeat window: re-deliver');
  assert.ok(!shouldWrite(row, freshWrite, { nowMs }), 'inside the window: skip');
});
