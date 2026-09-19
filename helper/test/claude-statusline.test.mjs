import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizeWindow,
  computeStatuslineReadings,
  readClaudeStatuslineReadings,
} from '../src/readers/claude-statusline.mjs';

// Deterministic clock: the reader takes an injectable `now`.
const NOW = Date.parse('2026-07-03T19:00:00Z');
const UPDATED = Math.floor(Date.parse('2026-07-03T18:58:00Z') / 1000); // file's own stamp
const in2h = Math.floor(NOW / 1000) + 2 * 3600;
const in3d = Math.floor(NOW / 1000) + 3 * 86400;

function fileWith(obj) {
  const dir = mkdtempSync(join(tmpdir(), 'tt-cl-'));
  const path = join(dir, 'rate_limits.json');
  writeFileSync(path, JSON.stringify(obj));
  return path;
}

test('normalizeWindow accepts used_percentage and used_percent, computes reset ms', () => {
  assert.deepEqual(normalizeWindow({ used_percentage: 23.5, resets_at: 100 }), { used_percent: 23.5, resetsAtMs: 100_000, measuredAtMs: null });
  assert.deepEqual(normalizeWindow({ used_percent: 40 }), { used_percent: 40, resetsAtMs: null, measuredAtMs: null });
  assert.deepEqual(normalizeWindow({ used_percentage: 10, measured_at: 5 }), { used_percent: 10, resetsAtMs: null, measuredAtMs: 5_000 });
  assert.equal(normalizeWindow({}), null);
  assert.equal(normalizeWindow(null), null);
});

test('computeStatuslineReadings emits measured 5h + weekly rows', () => {
  const rows = computeStatuslineReadings(
    { five_hour: { used_percentage: 23.5, resets_at: in2h }, seven_day: { used_percentage: 41.2, resets_at: in3d }, updated_at: UPDATED },
    { now: NOW },
  );
  assert.equal(rows.length, 2);
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  const week = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.equal(five.tool, 'claude-code');
  assert.equal(five.used_percent, 23.5);
  assert.equal(five.remaining, 76.5);
  assert.equal(five.confidence, 'measured');
  assert.equal(five.via, 'local_file');
  assert.equal(five.resets_at, new Date(in2h * 1000).toISOString());
  // measured_at honors the file's updated_at, never wall-clock now
  assert.equal(five.measured_at, new Date(UPDATED * 1000).toISOString());
  assert.equal(week.used_percent, 41.2);
});

test('per-window measured_at overrides the file-level stamp (carried-forward window keeps its age)', () => {
  const olderSec = Math.floor(Date.parse('2026-07-03T12:00:00Z') / 1000); // seven_day carried forward
  const rows = computeStatuslineReadings(
    {
      five_hour: { used_percentage: 20, resets_at: in2h, measured_at: UPDATED },
      seven_day: { used_percentage: 40, resets_at: in3d, measured_at: olderSec },
      updated_at: UPDATED,
    },
    { now: NOW },
  );
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  const week = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.equal(five.measured_at, new Date(UPDATED * 1000).toISOString());
  assert.equal(week.measured_at, new Date(olderSec * 1000).toISOString()); // not faked to the file stamp
});

test('maxAgeMs drops a window whose measurement is too old (yields to fallback)', () => {
  const dayOldSec = Math.floor((NOW - 26 * 3600 * 1000) / 1000); // 26h before NOW
  const rows = computeStatuslineReadings(
    {
      five_hour: { used_percentage: 20, resets_at: in2h, measured_at: UPDATED },      // fresh
      seven_day: { used_percentage: 40, resets_at: in3d, measured_at: dayOldSec },    // 26h stale
      updated_at: UPDATED,
    },
    { now: NOW, maxAgeMs: 24 * 3600 * 1000 },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, '5-hour window'); // stale weekly dropped
});

test('a window whose reset already passed is skipped (lapsed)', () => {
  const past = Math.floor(NOW / 1000) - 60;
  const rows = computeStatuslineReadings(
    { five_hour: { used_percentage: 90, resets_at: past }, seven_day: { used_percentage: 41, resets_at: in3d }, updated_at: UPDATED },
    { now: NOW },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap'); // lapsed 5-hour dropped
});

test('an independently-absent window is simply omitted', () => {
  const rows = computeStatuslineReadings({ seven_day: { used_percentage: 41, resets_at: in3d }, updated_at: UPDATED }, { now: NOW });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap');
});

test('readClaudeStatuslineReadings reads the file end to end', async () => {
  const path = fileWith({ five_hour: { used_percentage: 12, resets_at: in2h }, seven_day: { used_percentage: 30, resets_at: in3d }, updated_at: UPDATED });
  const rows = await readClaudeStatuslineReadings({ path, now: NOW });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.bucketLabel === '5-hour window').used_percent, 12);
});

test('missing file -> clean empty (no throw)', async () => {
  const rows = await readClaudeStatuslineReadings({ path: join(tmpdir(), 'tt-does-not-exist', 'rate_limits.json'), now: NOW });
  assert.deepEqual(rows, []);
});

test('corrupt JSON -> clean empty (half-written file this tick)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-cl-'));
  const path = join(dir, 'rate_limits.json');
  writeFileSync(path, '{ "five_hour": { "used_per');
  assert.deepEqual(await readClaudeStatuslineReadings({ path, now: NOW }), []);
});

test('config.enabled === false disables the reader', async () => {
  const path = fileWith({ five_hour: { used_percentage: 12, resets_at: in2h }, updated_at: UPDATED });
  assert.deepEqual(await readClaudeStatuslineReadings({ path, config: { enabled: false }, now: NOW }), []);
});

test('no updated_at -> falls back to file mtime, never "now"', async () => {
  const path = fileWith({ five_hour: { used_percentage: 12, resets_at: in2h } });
  const mtime = new Date('2026-07-03T18:50:00Z');
  utimesSync(path, mtime, mtime);
  const rows = await readClaudeStatuslineReadings({ path, now: NOW });
  assert.equal(rows[0].measured_at, mtime.toISOString());
});
