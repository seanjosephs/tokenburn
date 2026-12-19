import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  computeAppServerReadings,
  resolveCodexBin,
  readCodexAppServerReadings,
} from '../src/readers/codex-app-server.mjs';
import { preferByKey } from '../src/rows.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, 'fixtures', 'codex-rate-limits.sample.json'), 'utf8'));

// The fixture's weekly window resets at 1792767160 (2026-10-23T14:52:40Z).
const NOW = Date.parse('2026-10-16T15:00:00Z');

test('computeAppServerReadings emits the weekly cap, codex credits, and reset credits from a real response shape', () => {
  const rows = computeAppServerReadings(FIXTURE, { now: NOW });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    tool: 'codex',
    bucketLabel: 'weekly cap',
    used_percent: 12,
    resets_at: '2026-10-23T14:52:40.000Z',
    measured_at: '2026-10-16T15:00:00.000Z',
    via: 'api_endpoint',
    confidence: 'measured',
  });
  assert.equal(rows.find((r) => r.bucketLabel === 'codex credits').remaining_amount, 50000);
  assert.equal(rows.find((r) => r.bucketLabel === 'reset credits').remaining_amount, 2);
});

test('the per-limit view wins over the backward-compatible one', () => {
  const result = structuredClone(FIXTURE);
  result.rateLimits.primary.usedPercent = 99;
  assert.equal(computeAppServerReadings(result, { now: NOW })[0].used_percent, 12);
  delete result.rateLimitsByLimitId;
  assert.equal(computeAppServerReadings(result, { now: NOW })[0].used_percent, 99);
});

test('a 5-hour window in either slot routes by its length, not its slot', () => {
  const result = structuredClone(FIXTURE);
  result.rateLimitsByLimitId.codex.secondary = { usedPercent: 30, windowDurationMins: 300, resetsAt: 1792648800 };
  const labels = computeAppServerReadings(result, { now: NOW }).map((r) => r.bucketLabel).sort();
  assert.deepEqual(labels, ['5-hour window', 'codex credits', 'reset credits', 'weekly cap']);
});

test('a lapsed window, a missing percent and an empty answer give no window readings', () => {
  const lapsed = structuredClone(FIXTURE);
  lapsed.rateLimitsByLimitId.codex.primary.resetsAt = Math.floor(NOW / 1000) - 60;
  lapsed.rateLimitsByLimitId.codex.credits = null;
  delete lapsed.rateLimitResetCredits;
  assert.deepEqual(computeAppServerReadings(lapsed, { now: NOW }), []);
  const noPct = structuredClone(FIXTURE);
  noPct.rateLimitsByLimitId.codex.primary.usedPercent = null;
  noPct.rateLimitsByLimitId.codex.credits = null;
  delete noPct.rateLimitResetCredits;
  assert.deepEqual(computeAppServerReadings(noPct, { now: NOW }), []);
  assert.deepEqual(computeAppServerReadings(null, { now: NOW }), []);
});

test('the reader logs why it read nothing, so the log reader can take over visibly', async () => {
  const lines = [];
  const rows = await readCodexAppServerReadings({
    now: NOW,
    query: async () => ({ result: null, reason: 'could not run codex (ENOENT)' }),
    log: (msg) => lines.push(msg),
  });
  assert.deepEqual(rows, []);
  assert.match(lines[0], /could not run codex \(ENOENT\).*falling back to the session logs/);
});

test('disabled in config, it never spawns codex', async () => {
  let spawned = false;
  const rows = await readCodexAppServerReadings({ config: { enabled: false }, query: async () => { spawned = true; return { result: FIXTURE, reason: null }; } });
  assert.deepEqual(rows, []);
  assert.equal(spawned, false);
});

test('a live read outranks the log snapshot for the same bucket; the log fills what it misses', async () => {
  const live = await readCodexAppServerReadings({ now: NOW, query: async () => ({ result: FIXTURE, reason: null }) });
  const logRows = [
    { tool: 'codex', bucketLabel: 'weekly cap', used_percent: 80, via: 'local_file', confidence: 'measured' },
    { tool: 'codex', bucketLabel: '5-hour window', used_percent: 5, via: 'local_file', confidence: 'measured' },
  ];
  const merged = preferByKey(live, logRows);
  assert.equal(merged.find((r) => r.bucketLabel === 'weekly cap').used_percent, 12);
  assert.equal(merged.find((r) => r.bucketLabel === '5-hour window').via, 'local_file');
});

test('resolveCodexBin honors config, then the environment', () => {
  assert.equal(resolveCodexBin({ binPath: '/x/codex' }), '/x/codex');
  const saved = process.env.TOKENTOOL_CODEX_BIN;
  process.env.TOKENTOOL_CODEX_BIN = '/y/codex';
  try { assert.equal(resolveCodexBin({}), '/y/codex'); }
  finally { if (saved === undefined) delete process.env.TOKENTOOL_CODEX_BIN; else process.env.TOKENTOOL_CODEX_BIN = saved; }
});

test('computeAppServerReadings emits codex credits and available reset credits', () => {
  const payload = structuredClone(FIXTURE);
  payload.rateLimitsByLimitId.codex.credits = { hasCredits: true, unlimited: false, balance: '52819.85' };
  const expSoon = Math.floor(NOW / 1000) + 3600;
  const expLater = Math.floor(NOW / 1000) + 86400 * 5;
  const expired = Math.floor(NOW / 1000) - 60;
  payload.rateLimitResetCredits = {
    availableCount: 3,
    credits: [
      { id: 'r1', resetType: 'codexRateLimits', status: 'available', expiresAt: expLater, title: 'Full reset' },
      { id: 'r2', resetType: 'codexRateLimits', status: 'available', expiresAt: expSoon, title: 'Full reset' },
      { id: 'r3', resetType: 'codexRateLimits', status: 'available', expiresAt: expired, title: 'Expired reset' },
    ],
  };
  const rows = computeAppServerReadings(payload, { now: NOW });
  const cred = rows.find((r) => r.bucketLabel === 'codex credits');
  const reset = rows.find((r) => r.bucketLabel === 'reset credits');
  assert.equal(cred.remaining_amount, 52820);
  assert.equal(reset.remaining_amount, 2);
  assert.equal(reset.resets_at, new Date(expSoon * 1000).toISOString());
  assert.equal(reset.raw.credits.length, 2);
});
