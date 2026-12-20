import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionView, readerRows, recipeRows, wakeSummary, READERS } from '../src/lib/options-view.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

test('connection: three states, each with a next step and no backend names', () => {
  const views = [
    connectionView({ status: { state: 'ok' } }),
    connectionView({ status: { state: 'error' }, connected: true }),
    connectionView({ status: { state: 'error' }, connected: false }),
    connectionView({ status: { state: 'not_configured' } }),
    connectionView(null),
  ];
  assert.deepEqual(views.map((v) => v.tone), ['ok', 'bad', 'bad', 'idle', 'idle']);
  assert.deepEqual(views.map((v) => v.connected), [true, true, false, false, false]);
  for (const v of views) assert.doesNotMatch(v.title + v.detail, /supabase|anon|sign.?in/i);
});

test('readers: one row per site, even with nothing read', () => {
  const rows = readerRows({}, NOW);
  assert.equal(rows.length, READERS.length);
  assert.ok(rows.every((r) => r.state === 'none' && /No reading yet/.test(r.text)));
});

test('readers: a tool with two windows is one row naming both', () => {
  const rows = readerRows({
    'gemini-app::5-hour window': { used_percent: 16, seenAt: NOW - 3 * MIN },
    'gemini-app::weekly cap': { used_percent: 50, seenAt: NOW - 3 * MIN },
  }, NOW);
  const g = rows.find((r) => r.slug === 'gemini-app');
  assert.equal(g.state, 'ok');
  assert.equal(g.text, '5-hour window: 84% left · weekly cap: 50% left · read 3m ago');
});

test('readers: a reading with nowhere to land says to add the tool', () => {
  const rows = readerRows({ 'heygen::credits': { remaining_amount: 40, seenAt: NOW - MIN, note: 'no bucket' } }, NOW);
  const h = rows.find((r) => r.slug === 'heygen');
  assert.equal(h.state, 'untracked');
  assert.match(h.text, /not tracked in Tokenburn yet\. Add it in Settings\./);
  assert.doesNotMatch(h.text, /bucket|instantiate/);
});

test('readers: activeSlugs hides inactive tools with no prior reading and keeps ones with readings', () => {
  const rows = readerRows(
    { 'heygen::credits': { remaining_amount: 100, seenAt: NOW - MIN } },
    NOW,
    { activeSlugs: ['gemini-app', 'google-flow'] },
  );
  assert.deepEqual(rows.map((r) => r.slug), ['gemini-app', 'google-flow', 'heygen']);
});

test('recipes: formats saved Capture this page rows cleanly', () => {
  const rows = recipeRows([
    { id: 'r1', toolName: 'Runway', url: 'https://app.runwayml.com/usage', host: 'app.runwayml.com', refresh_minutes: 60, last_run_at: NOW - 10 * MIN, last_status: 'ok' },
    { id: 'r2', toolName: 'Suno', url: 'https://suno.com/account', refresh_minutes: null, last_run_at: null, last_status: null },
  ], NOW);
  assert.equal(rows[0].scheduleText, 'Every 60m');
  assert.equal(rows[0].statusText, 'Last read 10m ago');
  assert.equal(rows[1].host, 'suno.com');
  assert.equal(rows[1].scheduleText, 'Manual only');
  assert.equal(rows[1].statusText, 'No background check yet');
});

test('wake: one sentence, never a list', () => {
  const log = [];
  for (let h = 5; h >= 1; h--) for (const tool of ['Gemini', 'Google Flow']) log.push({ at: NOW - h * 60 * MIN, ok: true, tool });
  assert.equal(wakeSummary(log, true, NOW).text, 'On. Last refresh 1h ago, and it worked.');
  assert.match(wakeSummary([], true, NOW).text, /first refresh/);
  assert.match(wakeSummary(log, false, NOW).text, /^Off\./);
});

test('wake: a failure in the last round is named; an older one is not', () => {
  const old = [{ at: NOW - 120 * MIN, ok: false, tool: 'Gemini', note: 'tab closed' }, { at: NOW - 60 * MIN, ok: true, tool: 'Gemini' }];
  assert.equal(wakeSummary(old, true, NOW).tone, 'ok');
  const recent = [{ at: NOW - 60 * MIN, ok: true, tool: 'Gemini' }, { at: NOW - 60 * MIN + 1000, ok: false, tool: 'Google Flow', note: 'tab closed' }];
  const v = wakeSummary(recent, true, NOW);
  assert.equal(v.tone, 'bad');
  assert.match(v.text, /for Google Flow: tab closed\. It tries again next hour\./);
});
