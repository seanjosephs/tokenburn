import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCodexReadings, labelForWindow } from '../src/readers/codex.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, 'fixtures', 'rollout-rate-limits.sample.jsonl');

// Deterministic clock for every test: reader takes an injectable `now`.
const NOW = Date.parse('2026-07-01T12:00:00Z');
const TS = '2026-07-01T11:57:00.000Z'; // rollout line's own timestamp
const in2h = Math.floor(NOW / 1000) + 2 * 3600;
const in3d = Math.floor(NOW / 1000) + 3 * 86400;

function sessionsDirWith(lines) {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-'));
  const day = join(dir, '2026', '07', '01');
  mkdirSync(day, { recursive: true });
  const path = join(day, 'rollout-2026-07-01T12-00-00-abc.jsonl');
  writeFileSync(path, lines.join('\n') + '\n');
  return { dir, path };
}

function rlLine({ timestamp = TS, primary, secondary } = {}) {
  const o = {
    type: 'event_msg',
    payload: {
      type: 'token_count',
      rate_limits: {
        primary: primary ?? { used_percent: 73, window_minutes: 300, resets_at: in2h },
        secondary: secondary ?? { used_percent: 52, window_minutes: 10080, resets_at: in3d },
        credits: { has_credits: false, balance: null },
      },
    },
  };
  if (timestamp !== null) o.timestamp = timestamp;
  return JSON.stringify(o);
}

test('labelForWindow maps known windows', () => {
  assert.equal(labelForWindow(300), '5-hour window');
  assert.equal(labelForWindow(10080), 'weekly cap');
  assert.equal(labelForWindow(1440), '1-day window');
});

test('extracts 5h + weekly windows, taking the LAST rate_limits line', async () => {
  const stale = JSON.stringify({
    timestamp: '2026-07-01T09:00:00.000Z',
    rate_limits: { primary: { used_percent: 5, window_minutes: 300, resets_at: in2h } },
  });
  const { dir } = sessionsDirWith(['noise', stale, rlLine()]);

  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(r.length, 2);
  const five = r.find((x) => x.bucketLabel === '5-hour window');
  const week = r.find((x) => x.bucketLabel === 'weekly cap');
  assert.equal(five.used_percent, 73);
  assert.equal(five.remaining, 27);
  assert.equal(week.used_percent, 52);
  assert.equal(five.via, 'local_file');
  assert.equal(five.confidence, 'measured');
  assert.equal(five.resets_at, new Date(in2h * 1000).toISOString());
});

test('a later sub-model quota cannot overwrite the main ChatGPT allowance', async () => {
  const main = JSON.stringify({
    timestamp: TS,
    rate_limits: {
      limit_id: 'codex',
      primary: { used_percent: 73, window_minutes: 300, resets_at: in2h },
      secondary: { used_percent: 52, window_minutes: 10080, resets_at: in3d },
    },
  });
  const subModel = JSON.stringify({
    timestamp: '2026-07-01T11:58:00.000Z',
    rate_limits: {
      limit_id: 'codex_bengalfox',
      primary: { used_percent: 0, window_minutes: 300, resets_at: in2h },
      secondary: { used_percent: 0, window_minutes: 10080, resets_at: in3d },
    },
  });
  const { dir } = sessionsDirWith([main, subModel]);

  const readings = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(readings.find((x) => x.bucketLabel === '5-hour window').used_percent, 73);
  assert.equal(readings.find((x) => x.bucketLabel === 'weekly cap').used_percent, 52);
});

test('fresh windows can be recovered from different recent rollout files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-multi-'));
  const day = join(dir, '2026', '07', '01');
  mkdirSync(day, { recursive: true });
  const older = join(day, 'rollout-older.jsonl');
  const newer = join(day, 'rollout-newer.jsonl');
  const lapsed = Math.floor(NOW / 1000) - 60;
  writeFileSync(older, rlLine({
    timestamp: '2026-07-01T11:50:00.000Z',
    primary: { used_percent: 31, window_minutes: 300, resets_at: in2h },
    secondary: { used_percent: 99, window_minutes: 10080, resets_at: lapsed },
  }) + '\n');
  writeFileSync(newer, rlLine({
    timestamp: '2026-07-01T11:59:00.000Z',
    primary: { used_percent: 99, window_minutes: 300, resets_at: lapsed },
    secondary: { used_percent: 44, window_minutes: 10080, resets_at: in3d },
  }) + '\n');
  utimesSync(older, new Date('2026-07-01T11:50:00.000Z'), new Date('2026-07-01T11:50:00.000Z'));
  utimesSync(newer, new Date('2026-07-01T11:59:00.000Z'), new Date('2026-07-01T11:59:00.000Z'));

  const readings = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(readings.find((x) => x.bucketLabel === '5-hour window').used_percent, 31);
  assert.equal(readings.find((x) => x.bucketLabel === 'weekly cap').used_percent, 44);
});

test('the newest rate-limit timestamp wins even when an older reading is in the newer-mtime file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-ts-order-'));
  const day = join(dir, '2026', '07', '01');
  mkdirSync(day, { recursive: true });
  const recentlyTouched = join(day, 'rollout-recently-touched.jsonl');
  const genuinelyNewer = join(day, 'rollout-genuinely-newer.jsonl');
  writeFileSync(recentlyTouched, rlLine({
    timestamp: '2026-07-01T11:45:00.000Z',
    primary: { used_percent: 18, window_minutes: 300, resets_at: in2h },
    secondary: { used_percent: 28, window_minutes: 10080, resets_at: in3d },
  }) + '\n');
  writeFileSync(genuinelyNewer, rlLine({
    timestamp: '2026-07-01T11:59:00.000Z',
    primary: { used_percent: 73, window_minutes: 300, resets_at: in2h },
    secondary: { used_percent: 52, window_minutes: 10080, resets_at: in3d },
  }) + '\n');
  utimesSync(recentlyTouched, new Date('2026-07-01T12:00:00.000Z'), new Date('2026-07-01T12:00:00.000Z'));
  utimesSync(genuinelyNewer, new Date('2026-07-01T11:59:00.000Z'), new Date('2026-07-01T11:59:00.000Z'));

  const readings = await readCodexReadings({ sessionsDir: dir, now: NOW });
  for (const reading of readings) {
    assert.equal(reading.measured_at, '2026-07-01T11:59:00.000Z');
  }
  assert.equal(readings.find((x) => x.bucketLabel === '5-hour window').used_percent, 73);
  assert.equal(readings.find((x) => x.bucketLabel === 'weekly cap').used_percent, 52);
});

test('measured_at comes from the rollout line timestamp, not now()', async () => {
  const { dir } = sessionsDirWith([rlLine()]);
  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(r.length, 2);
  for (const x of r) assert.equal(x.measured_at, TS);
});

test('measured_at falls back to file mtime when the line has no timestamp', async () => {
  const { dir, path } = sessionsDirWith([rlLine({ timestamp: null })]);
  const mtime = new Date('2026-07-01T11:30:00.000Z');
  utimesSync(path, mtime, mtime);
  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(r.length, 2);
  for (const x of r) assert.equal(x.measured_at, mtime.toISOString());
});

test('skips a lapsed window (resets_at in the past) but keeps the live one', async () => {
  const lapsed = Math.floor(NOW / 1000) - 60;
  const { dir } = sessionsDirWith([
    rlLine({ primary: { used_percent: 73, window_minutes: 300, resets_at: lapsed } }),
  ]);
  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(r.length, 1);
  assert.equal(r[0].bucketLabel, 'weekly cap');
});

test('returns [] when every window has lapsed', async () => {
  const lapsed = Math.floor(NOW / 1000) - 60;
  const { dir } = sessionsDirWith([
    rlLine({
      primary: { used_percent: 73, window_minutes: 300, resets_at: lapsed },
      secondary: { used_percent: 52, window_minutes: 10080, resets_at: lapsed },
    }),
  ]);
  assert.deepEqual(await readCodexReadings({ sessionsDir: dir, now: NOW }), []);
});

test('supports the resets_in_seconds variant relative to the line timestamp', async () => {
  const { dir } = sessionsDirWith([
    rlLine({
      primary: { used_percent: 40, window_minutes: 300, resets_in_seconds: 7200 },
      secondary: { used_percent: 10, window_minutes: 10080, resets_in_seconds: 3 * 86400 },
    }),
  ]);
  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.equal(r.length, 2);
  const five = r.find((x) => x.bucketLabel === '5-hour window');
  assert.equal(five.resets_at, new Date(Date.parse(TS) + 7200 * 1000).toISOString());
});

test('resets_at stays null when only resets_in_seconds is given without a timestamp anchor', async () => {
  // No line timestamp -> anchor falls back to file mtime, so relative resets still resolve.
  const { dir, path } = sessionsDirWith([
    rlLine({ timestamp: null, primary: { used_percent: 40, window_minutes: 300, resets_in_seconds: 7200 } }),
  ]);
  const mtime = new Date('2026-07-01T11:30:00.000Z');
  utimesSync(path, mtime, mtime);
  const r = await readCodexReadings({ sessionsDir: dir, now: NOW });
  const five = r.find((x) => x.bucketLabel === '5-hour window');
  assert.equal(five.resets_at, new Date(mtime.getTime() + 7200 * 1000).toISOString());
});

test('returns [] when no rollout logs exist', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-empty-'));
  assert.deepEqual(await readCodexReadings({ sessionsDir: dir }), []);
});

test('fixture: parses a captured real rollout line (redacted)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-fixture-'));
  const day = join(dir, '2026', '07', '02');
  mkdirSync(day, { recursive: true });
  copyFileSync(FIXTURE, join(day, 'rollout-2026-07-02T02-41-10-fixture.jsonl'));

  const fixtureNow = Date.parse('2026-07-02T02:41:20Z'); // 10s after capture
  const r = await readCodexReadings({ sessionsDir: dir, now: fixtureNow });
  assert.equal(r.length, 2);
  const five = r.find((x) => x.bucketLabel === '5-hour window');
  const week = r.find((x) => x.bucketLabel === 'weekly cap');
  assert.equal(five.used_percent, 35);
  assert.equal(week.used_percent, 61);
  assert.equal(five.measured_at, '2026-07-02T02:41:10.582Z');
  assert.equal(five.resets_at, new Date(1782973202 * 1000).toISOString());
  assert.equal(week.resets_at, new Date(1783392031 * 1000).toISOString());
});

// Smoke test against the real machine, when present (non-fatal).
test('smoke: reads real ~/.codex if available', async (t) => {
  const real = join(homedir(), '.codex', 'sessions');
  if (!existsSync(real)) return t.skip('no local ~/.codex/sessions');
  const r = await readCodexReadings({ sessionsDir: real });
  for (const x of r) {
    assert.ok(x.used_percent >= 0 && x.used_percent <= 100);
    assert.ok(['5-hour window', 'weekly cap'].includes(x.bucketLabel) || x.bucketLabel.endsWith('window'));
    assert.ok(Date.parse(x.measured_at) <= Date.now());
  }
});

// TT-062 (Sean 2026-09-14): a sub-model quota never feeds the whole-tool
// buckets, even when the file carries no main allowance. Before this the
// file-level fallback routed codex_bengalfox's own 300-minute window into
// ChatGPT's 5-hour bucket and painted 0% for all of ChatGPT.
test('a file with only sub-model quotas yields no readings at all', async () => {
  const subModel = JSON.stringify({
    timestamp: TS,
    rate_limits: {
      limit_id: 'codex_bengalfox',
      primary: { used_percent: 0, window_minutes: 300, resets_at: in2h },
      secondary: { used_percent: 0, window_minutes: 10080, resets_at: in3d },
    },
  });
  const { dir } = sessionsDirWith([subModel]);
  const readings = await readCodexReadings({ sessionsDir: dir, now: NOW });
  assert.deepEqual(readings, []);
});
