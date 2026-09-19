// Codex token-volume reader (TT-063) — per-call sums over synthetic rollouts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tokensFromRolloutLines, readCodexTokenUsage } from '../src/readers/codex-tokens.mjs';
import { dayKey } from '../src/readers/activity.mjs';

const meta = (ts, extra = {}) => JSON.stringify({ timestamp: ts, type: 'session_meta', payload: { id: 's1', ...extra } });
const msg = (ts) => JSON.stringify({ timestamp: ts, type: 'response_item', payload: { type: 'message' } });
// One token_count event: `cum` is the thread's running total, `call` this call's own.
const tc = (ts, cum, call) => JSON.stringify({
  timestamp: ts, type: 'event_msg',
  payload: {
    type: 'token_count',
    info: {
      total_token_usage: { input_tokens: cum - 10, output_tokens: 10, total_tokens: cum },
      last_token_usage: { input_tokens: call - 5, cached_input_tokens: 1, output_tokens: 5, total_tokens: call },
    },
    rate_limits: { limit_id: 'codex', primary: { used_percent: 1, window_minutes: 10080 } },
  },
});
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

test('tokensFromRolloutLines: sums each call once, input and output kept apart', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-18T10:00:00.000Z'),
    tc('2026-09-18T10:01:00.000Z', 100, 100),
    tc('2026-09-18T10:02:00.000Z', 300, 200),
  ], { dayOf: utcDay });
  assert.deepEqual(days, { '2026-09-18': { input: 290, output: 10, total: 300, calls: 2 } });
});

test('tokensFromRolloutLines: a repeat emission of the same running total is not a new call', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-18T10:00:00.000Z'),
    tc('2026-09-18T10:01:00.000Z', 100, 100),
    tc('2026-09-18T10:01:01.000Z', 100, 100),
    tc('2026-09-18T10:02:00.000Z', 250, 150),
  ], { dayOf: utcDay });
  assert.equal(days['2026-09-18'].total, 250);
  assert.equal(days['2026-09-18'].calls, 2);
});

test('tokensFromRolloutLines: a fork skips the replayed parent history, then counts its own calls', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-18T15:18:28.686Z', { forked_from_id: 'parent' }),
    // parent history, re-stamped in one burst at the fork instant
    tc('2026-09-18T15:18:28.687Z', 24_000, 24_000),
    msg('2026-09-18T15:18:28.700Z'),
    tc('2026-09-18T15:18:28.750Z', 49_000_000, 56_000),
    // the fork's own work, minutes later; its running total need not continue
    msg('2026-09-18T15:29:50.041Z'),
    tc('2026-09-18T15:30:05.007Z', 51_000_000, 37_000),
  ], { dayOf: utcDay });
  assert.deepEqual(days, { '2026-09-18': { input: 36_995, output: 5, total: 37_000, calls: 1 } });
});

test('tokensFromRolloutLines: a non-forked file counts from its first event', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-18T15:18:28.686Z'),
    tc('2026-09-18T15:18:28.700Z', 500, 500),
  ], { dayOf: utcDay });
  assert.equal(days['2026-09-18'].total, 500);
});

test('tokensFromRolloutLines: calls split across days by their own timestamp', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-17T23:50:00.000Z'),
    tc('2026-09-17T23:59:00.000Z', 100, 100),
    tc('2026-09-18T00:01:00.000Z', 400, 300),
  ], { dayOf: utcDay });
  assert.equal(days['2026-09-17'].total, 100);
  assert.equal(days['2026-09-18'].total, 300);
});

test('tokensFromRolloutLines: malformed lines and count events without a call are ignored', () => {
  const days = tokensFromRolloutLines([
    meta('2026-09-18T10:00:00.000Z'),
    '{"timestamp":"2026-09-18T10:00:30.000Z","type":"event_msg","payload":{"type":"token_count","info":null}}',
    '{"timestamp":"2026-09-18T10:00:40.000Z", not json "token_count"',
    tc('2026-09-18T10:01:00.000Z', 100, 100),
  ], { dayOf: utcDay });
  assert.equal(days['2026-09-18'].calls, 1);
});

test('readCodexTokenUsage: sums both roots per local day, caches unchanged files, and windows by keepDays', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-codex-tokens-'));
  try {
    const sessions = join(dir, 'sessions', '2026', '09', '18');
    const archived = join(dir, 'archived_sessions');
    mkdirSync(sessions, { recursive: true });
    mkdirSync(archived, { recursive: true });
    const now = Date.parse('2026-09-19T12:00:00Z');
    const t = (hoursAgo) => new Date(now - hoursAgo * 3_600_000).toISOString();
    const live = join(sessions, 'rollout-a.jsonl');
    writeFileSync(live, [meta(t(3)), tc(t(2), 1_000, 1_000)].join('\n') + '\n');
    writeFileSync(join(archived, 'rollout-b.jsonl'), [meta(t(3)), tc(t(2.5), 4_000, 4_000)].join('\n') + '\n');
    // an event older than the window is dropped even though the file is fresh
    writeFileSync(join(archived, 'rollout-c.jsonl'), [meta(t(24 * 40)), tc(t(24 * 40), 9_000, 9_000), tc(t(1), 9_500, 500)].join('\n') + '\n');
    const statePath = join(dir, 'state.json');
    const roots = [join(dir, 'sessions'), archived];

    const rows = await readCodexTokenUsage({ roots, statePath, now, config: { keepDays: 35 } });
    const today = dayKey(now - 2 * 3_600_000);
    const row = rows.find((r) => r.day === today);
    assert.equal(rows.filter((r) => r.day < dayKey(now - 35 * 86_400_000)).length, 0);
    assert.equal(rows.reduce((n, r) => n + r.total_tokens, 0), 5_500);
    assert.equal(row.tool_slug, 'codex');
    assert.equal(row.granularity, 'day');
    assert.equal(row.model, 'all');
    assert.equal(row.source, 'codex_rollout');

    // cached: a cached day survives even when the file's cache entry is forged,
    // proving an unchanged file is not re-read
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.codexTokens.files[live].days = { [today]: { input: 0, output: 0, total: 77, calls: 1 } };
    writeFileSync(statePath, JSON.stringify(state));
    const cachedRows = await readCodexTokenUsage({ roots, statePath, now });
    assert.equal(cachedRows.reduce((n, r) => n + r.total_tokens, 0), 4_577);

    // a grown file is re-read in full
    appendFileSync(live, tc(t(1), 3_000, 2_000) + '\n');
    const grown = await readCodexTokenUsage({ roots, statePath, now });
    assert.equal(grown.reduce((n, r) => n + r.total_tokens, 0), 7_500);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
