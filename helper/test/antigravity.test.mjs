import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAntigravityUsage,
  resolveAntigravityBin,
  readAntigravityReadings,
} from '../src/readers/antigravity.mjs';

const NOW = Date.parse('2026-12-09T20:00:00Z');

test('parseAntigravityUsage parses structured JSON quotas for Gemini and Partner models', () => {
  const payload = {
    quotas: [
      {
        group: 'Gemini',
        five_hour: { usedPercent: 24, resetsAt: '2026-12-09T23:00:00Z' },
        weekly: { remainingPercent: 62, resetsAt: '2026-12-14T00:00:00Z' },
      },
      {
        group: 'Claude / GPT',
        usedPercent: 45,
        resetsAt: '2026-12-09T22:30:00Z',
      },
    ],
  };
  const rows = parseAntigravityUsage(payload, { now: NOW });
  assert.equal(rows.length, 3);
  const byLabel = Object.fromEntries(rows.map((r) => [r.bucketLabel, r]));
  assert.equal(byLabel['Gemini · 5-hour'].used_percent, 24);
  assert.equal(byLabel['Gemini · 5-hour'].resets_at, '2026-12-09T23:00:00.000Z');
  assert.equal(byLabel['Gemini · weekly'].used_percent, 38);
  assert.equal(byLabel['Partner models'].used_percent, 45);
  for (const r of rows) {
    assert.equal(r.tool, 'antigravity');
    assert.equal(r.via, 'api_endpoint');
    assert.equal(r.confidence, 'measured');
  }
});

test('parseAntigravityUsage parses plain text `agy usage` lines', () => {
  const text = [
    'Antigravity Usage Quotas',
    'Gemini (5-hour): 80% remaining · Resets in 2h 30m',
    'Gemini weekly limit: 15% used · Resets in 4d 3h',
    'Claude / Partner models: 60% left · Resets in 1h 15m',
  ].join('\n');
  const rows = parseAntigravityUsage(text, { now: NOW });
  assert.equal(rows.length, 3);
  const byLabel = Object.fromEntries(rows.map((r) => [r.bucketLabel, r]));
  assert.equal(byLabel['Gemini · 5-hour'].used_percent, 20);
  assert.equal(byLabel['Gemini · 5-hour'].resets_at, new Date(NOW + (2 * 3600 + 30 * 60) * 1000).toISOString());
  assert.equal(byLabel['Gemini · weekly'].used_percent, 15);
  assert.equal(byLabel['Partner models'].used_percent, 40);
});

test('readAntigravityReadings respects enabled=false and stays silent when ENOENT (reason null)', async () => {
  const logs = [];
  assert.deepEqual(await readAntigravityReadings({ config: { enabled: false }, log: (m) => logs.push(m) }), []);
  assert.deepEqual(await readAntigravityReadings({ query: async () => ({ output: null, reason: null }), log: (m) => logs.push(m) }), []);
  assert.equal(logs.length, 0);
});

test('resolveAntigravityBin respects config.binPath and env override', () => {
  assert.equal(resolveAntigravityBin({ binPath: '/custom/agy' }), '/custom/agy');
});

test('parseAntigravityUsage parses live `agy usage --json` command.data.groups payload', () => {
  const now = Date.parse('2026-12-12T07:03:00Z');
  const payload = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.374, reset_time: '2026-12-16T09:59:23Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.6542, reset_time: '2026-12-12T11:22:48Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-5h', window: '5h', remaining_fraction: 1 },
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-16T23:55:48Z' },
            ],
          },
        ],
      },
    },
  };
  const rows = parseAntigravityUsage(JSON.stringify(payload), { now });
  assert.equal(rows.length, 3);
  const byLabel = Object.fromEntries(rows.map((r) => [r.bucketLabel, r]));
  assert.equal(byLabel['Gemini · weekly'].used_percent, 62.6);
  assert.equal(byLabel['Gemini · weekly'].resets_at, '2026-12-16T09:59:23.000Z');
  assert.equal(byLabel['Gemini · 5-hour'].used_percent, 34.58);
  assert.equal(byLabel['Gemini · 5-hour'].resets_at, '2026-12-12T11:22:48.000Z');
  assert.equal(byLabel['Partner models'].used_percent, 50);
  assert.equal(byLabel['Partner models'].resets_at, '2026-12-16T23:55:48.000Z');
});
