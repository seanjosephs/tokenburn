import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  computeSdkReadings,
  resolveClaudeBin,
  readClaudeSdkReadings,
} from '../src/readers/claude-sdk.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, 'fixtures', 'claude-get-usage.sample.json'), 'utf8'));

// Deterministic clock: the fixture's timestamps sit safely after this instant.
const NOW = Date.parse('2026-09-19T13:00:00Z');

test('computeSdkReadings emits the 5-hour, weekly, and Fable rows from a real response shape', () => {
  const rows = computeSdkReadings(FIXTURE, { now: NOW, measuredAt: '2026-09-19T13:00:12.000Z' });
  assert.equal(rows.length, 3);

  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  const week = rows.find((r) => r.bucketLabel === 'weekly cap');
  const fable = rows.find((r) => r.bucketLabel === 'weekly cap · Fable');

  for (const r of [five, week, fable]) {
    assert.equal(r.tool, 'claude-code');
    assert.equal(r.via, 'api_endpoint');
    assert.equal(r.confidence, 'measured');
    assert.equal(r.measured_at, '2026-09-19T13:00:12.000Z');
  }
  assert.equal(five.used_percent, 32);
  assert.equal(five.resets_at, '2026-09-19T13:40:00.472587+00:00');
  assert.equal(week.used_percent, 29);
  assert.equal(fable.used_percent, 54);
  assert.equal(fable.resets_at, '2026-09-25T08:00:00.472817+00:00');
});

test('extra_usage and unrecognized model_scoped codenames never become rows', () => {
  const rows = computeSdkReadings(FIXTURE, { now: NOW });
  assert.ok(!rows.some((r) => r.bucketLabel.toLowerCase().includes('credit')));
  assert.ok(!rows.some((r) => r.bucketLabel.toLowerCase().includes('nimbus')));
});

test('measured_at defaults to now when not given', () => {
  const rows = computeSdkReadings(FIXTURE, { now: NOW });
  assert.equal(rows[0].measured_at, new Date(NOW).toISOString());
});

test('a lapsed window (reset already passed) is skipped', () => {
  const rows = computeSdkReadings(
    { five_hour: { utilization: 90, resets_at: '2026-09-19T12:00:00Z' }, seven_day: { utilization: 40, resets_at: '2026-09-25T08:00:00Z' } },
    { now: NOW },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap');
});

test('a null utilization is skipped, not written as 0', () => {
  const rows = computeSdkReadings(
    { five_hour: { utilization: null, resets_at: '2026-09-25T08:00:00Z' }, seven_day: { utilization: 40, resets_at: '2026-09-25T08:00:00Z' } },
    { now: NOW },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap');
});

test('a model_scoped entry with no matching bucket template is skipped, not invented', () => {
  const rows = computeSdkReadings(
    { model_scoped: [{ display_name: 'SomeFutureModel', utilization: 10, resets_at: '2026-09-25T08:00:00Z' }] },
    { now: NOW },
  );
  assert.deepEqual(rows, []);
});

test('rate_limits_available: false (API-key / Bedrock / Vertex session) -> clean empty', () => {
  assert.deepEqual(computeSdkReadings(null, { now: NOW }), []);
  assert.deepEqual(computeSdkReadings(undefined, { now: NOW }), []);
});

test('resolveClaudeBin: config.binPath wins over everything', () => {
  assert.equal(resolveClaudeBin({ binPath: '/custom/claude' }), '/custom/claude');
});

test('resolveClaudeBin: TOKENTOOL_CLAUDE_BIN env wins when no config override', () => {
  const prev = process.env.TOKENTOOL_CLAUDE_BIN;
  process.env.TOKENTOOL_CLAUDE_BIN = '/env/claude';
  try {
    assert.equal(resolveClaudeBin({}), '/env/claude');
  } finally {
    if (prev === undefined) delete process.env.TOKENTOOL_CLAUDE_BIN; else process.env.TOKENTOOL_CLAUDE_BIN = prev;
  }
});

test('resolveClaudeBin: always resolves to a non-empty string', () => {
  assert.ok(resolveClaudeBin({}).length > 0);
});

test('readClaudeSdkReadings: config.enabled === false short-circuits without calling query', async () => {
  let called = false;
  const rows = await readClaudeSdkReadings({ config: { enabled: false }, query: async () => { called = true; return FIXTURE; } });
  assert.deepEqual(rows, []);
  assert.equal(called, false);
});

test('readClaudeSdkReadings: wires an injected query through to computeSdkReadings', async () => {
  const rows = await readClaudeSdkReadings({ now: NOW, query: async () => FIXTURE });
  assert.equal(rows.length, 3);
  assert.ok(rows.some((r) => r.bucketLabel === 'weekly cap · Fable'));
});

test('readClaudeSdkReadings: a query that resolves null (timeout/spawn failure) -> clean empty', async () => {
  const rows = await readClaudeSdkReadings({ now: NOW, query: async () => null });
  assert.deepEqual(rows, []);
});

test('readClaudeSdkReadings: query receives the resolved bin, cwd, and configured timeout', async () => {
  let seen;
  await readClaudeSdkReadings({
    config: { binPath: '/custom/claude', timeoutMs: 5000 },
    query: async (args) => { seen = args; return null; },
  });
  assert.equal(seen.bin, '/custom/claude');
  assert.equal(seen.timeoutMs, 5000);
  assert.ok(seen.cwd.length > 0);
});

// TT-099: a request that gives no readings says why in the helper's log. Every
// failure used to be a bare null, and Fable read nothing for two days unseen.
test('readClaudeSdkReadings: no readings -> the reason is logged', async () => {
  const lines = [];
  const rows = await readClaudeSdkReadings({
    now: NOW,
    log: (m) => lines.push(m),
    query: async () => ({ rateLimits: null, reason: 'the claude command-line tool has no plan usage to report: it is signed out' }),
  });
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[claude\] usage request gave no readings: the claude command-line tool has no plan usage to report: it is signed out/);
});

test('readClaudeSdkReadings: readings -> nothing logged; a bare null still reads as no answer', async () => {
  const lines = [];
  const rows = await readClaudeSdkReadings({ now: NOW, log: (m) => lines.push(m), query: async () => ({ rateLimits: FIXTURE, reason: null }) });
  assert.equal(rows.length, 3);
  assert.deepEqual(lines, []);
  await readClaudeSdkReadings({ now: NOW, log: (m) => lines.push(m), query: async () => null });
  assert.match(lines[0], /gave no readings: no answer$/);
});

// Smoke test against the real machine, when present (non-fatal, no mocking):
// proves the actual wire protocol still works against whatever `claude`
// version is installed, and that it costs nothing.
test('smoke: real get_usage call against the installed CLI, if found', async (t) => {
  const bin = resolveClaudeBin({});
  if (bin === 'claude' && !existsSync(bin)) return t.skip('no resolvable claude binary on this machine');
  if (bin !== 'claude' && !existsSync(bin)) return t.skip(`resolved claude binary not found at ${bin}`);
  const rows = await readClaudeSdkReadings({ config: { timeoutMs: 20_000 } });
  for (const r of rows) {
    assert.equal(r.tool, 'claude-code');
    assert.ok(['5-hour window', 'weekly cap', 'weekly cap · Fable', 'extra allowance'].includes(r.bucketLabel));
    if (r.used_percent != null) assert.ok(r.used_percent >= 0 && r.used_percent <= 100);
    assert.equal(r.confidence, 'measured');
  }
});

test('computeSdkReadings supports claude-enterprise tool slug and dollar extra allowance pools', async () => {
  const payload = {
    ...FIXTURE,
    harbor_lantern: {
      utilization: 11.12,
      resets_at: '2026-09-20T03:49:51.000Z',
      limit_dollars: 100,
      used_dollars: 11.13,
      remaining_dollars: 88.87,
    },
  };
  const rows = await readClaudeSdkReadings({
    config: { tool: 'claude-enterprise', configDir: '/tmp/claude-ent' },
    now: NOW,
    query: async (args) => {
      assert.equal(args.configDir, '/tmp/claude-ent');
      return { rateLimits: payload, reason: null };
    },
  });
  const extra = rows.find((r) => r.bucketLabel === 'extra allowance');
  assert.ok(extra);
  assert.equal(extra.tool, 'claude-enterprise');
  assert.equal(extra.remaining_amount, 88.87);
  assert.equal(extra.used_amount, 11.13);
  assert.equal(extra.resets_at, '2026-09-20T03:49:51.000Z');
});
