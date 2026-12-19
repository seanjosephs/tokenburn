// observe.mjs: everything a source returns, classified, with what a reader
// already maps left out so nothing is shown twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { observePayload, KINDS } from '../src/observe.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => JSON.parse(readFileSync(join(FIX, name), 'utf8'));
const byPath = (list) => Object.fromEntries(list.map((o) => [o.path, o]));

const CLAUDE = fixture('claude-get-usage.sample.json');
const CODEX = fixture('codex-rate-limits.sample.json');

test('a window object becomes one observation carrying its percent and its reset', () => {
  const obs = byPath(observePayload(CLAUDE));
  assert.equal(obs.five_hour.kind, 'window');
  assert.equal(obs.five_hour.value.percent, 32);
  assert.equal(obs.five_hour.value.resets_at, '2026-09-19T13:40:00.472Z');
  // The parts of a window are not listed again on their own.
  assert.equal(obs['five_hour.utilization'], undefined);
  assert.equal(obs['five_hour.resets_at'], undefined);
});

test('an array of named things is addressed by name, so its order can change', () => {
  const obs = byPath(observePayload(CLAUDE));
  assert.equal(obs['model_scoped[Fable]'].kind, 'window');
  assert.equal(obs['model_scoped[Fable]'].value.percent, 54);
});

test('a slot the source sends empty is kept as empty, not dropped', () => {
  const obs = byPath(observePayload(CLAUDE));
  assert.equal(obs.seven_day_opus.kind, 'empty');
  assert.equal(obs.seven_day_sonnet.kind, 'empty');
});

test('what a reader already maps is left out; the rest stays', () => {
  const obs = byPath(observePayload(CLAUDE, { mapped: ['five_hour', 'seven_day', 'model_scoped[Fable]'] }));
  assert.equal(obs.five_hour, undefined);
  assert.equal(obs.seven_day, undefined);
  assert.equal(obs['model_scoped[Fable]'], undefined);
  // A mapped path is a whole path, not a prefix of a longer name.
  assert.equal(obs.seven_day_opus.kind, 'empty');
  assert.equal(obs.nimbus_quill.kind, 'window');
  assert.equal(obs.nimbus_quill.value.percent, 0);
  assert.equal(obs['extra_usage.used_credits'].kind, 'balance');
  assert.equal(obs['extra_usage.used_credits'].value.amount, 500);
  assert.equal(obs['extra_usage.used_credits'].value.role, 'used');
  assert.equal(obs['extra_usage.is_enabled'].kind, 'flag');
  assert.equal(obs['extra_usage.is_enabled'].value.on, false);
  assert.equal(obs['extra_usage.disabled_reason'].kind, 'text');
  assert.equal(obs['extra_usage.disabled_reason'].value.text, 'out_of_credits');
});

test('Codex: plan, spend control, the empty second window and the credit balance all surface', () => {
  const obs = byPath(observePayload(CODEX, { skip: ['rateLimitsByLimitId'] }));
  assert.equal(obs['rateLimits.planType'].kind, 'plan');
  assert.equal(obs['rateLimits.planType'].value.text, 'pro');
  assert.equal(obs['rateLimits.spendControlReached'].kind, 'flag');
  assert.equal(obs['rateLimits.secondary'].kind, 'empty');
  assert.equal(obs['rateLimits.primary'].kind, 'window');
  assert.equal(obs['rateLimits.primary'].value.percent, 12);
  assert.equal(obs['rateLimits.primary'].value.window_minutes, 10080);
  assert.equal(obs['rateLimits.primary'].value.resets_at, new Date(1792767160 * 1000).toISOString());
  assert.equal(obs['rateLimits.credits.balance'].kind, 'balance');
  assert.equal(obs['rateLimits.credits.balance'].value.amount, 50000);
  assert.equal(obs['rateLimits.credits.balance'].value.role, 'remaining');
  assert.equal(obs['rateLimitResetCredits.availableCount'].kind, 'count');
  assert.equal(obs['rateLimitResetCredits.availableCount'].value.amount, 2);
  assert.equal(obs['rateLimitResetCredits.credits[0].expiresAt'].kind, 'expiry');
  // skip drops a whole duplicate branch.
  assert.ok(!Object.keys(obs).some((p) => p.startsWith('rateLimitsByLimitId')));
});

test('account identifiers, names, emails and keys are never kept', () => {
  const list = observePayload({
    id: 'acct_123', userId: 'u1', email: 'someone@example.com', username: 'example-user',
    account: { uuid: 'abc', organization_name: 'Example Org' },
    api_key: 'sk-live-xxxx', access_token: 'tok', teamId: '0000',
    credits: { current_balance: 24.5, currency: 'USD' },
  });
  const paths = list.map((o) => o.path);
  assert.deepEqual(paths, ['credits.current_balance']);
  assert.equal(list[0].value.currency, 'USD');
  // Belt and braces: no kept value carries an identifier-looking string.
  assert.ok(!JSON.stringify(list).match(/acct_123|example\.com|example-user|Example Org|sk-live|tok/));
  // The fal poller fixture carries a username; it must not come through.
  assert.ok(!JSON.stringify(observePayload(fixture('poller-fal.sample.json'))).includes('example-user'));
});

test('a text value that looks like an identifier is dropped whatever its key is called', () => {
  const obs = byPath(observePayload({
    note: 'someone@example.com',
    ref: '0f8fad5b-d9cb-469f-a165-70867728950e',
    blob: 'x'.repeat(200),
    state: 'active',
  }));
  assert.deepEqual(Object.keys(obs), ['state']);
});

test('kinds: renewal date, price, a ratio as a percent, epoch milliseconds', () => {
  const obs = byPath(observePayload({
    subscription: { next_billing_date: '2027-01-03T00:00:00Z', price_monthly: 20, tier: 'Plus' },
    quota: { remainingFraction: 0.25, resetTime: 1792767160000 },
    credits_remaining: 310,
    monthly_limit: 1000,
    resets_available: 3,
  }));
  assert.equal(obs['subscription.next_billing_date'].kind, 'renewal');
  assert.equal(obs['subscription.next_billing_date'].value.at, '2027-01-03T00:00:00.000Z');
  assert.equal(obs['subscription.price_monthly'].kind, 'price');
  assert.equal(obs['subscription.tier'].kind, 'plan');
  // A fraction remaining is a window: 25% left is 75% used.
  assert.equal(obs.quota.kind, 'window');
  assert.equal(obs.quota.value.percent, 75);
  assert.equal(obs.quota.value.resets_at, new Date(1792767160000).toISOString());
  assert.equal(obs.credits_remaining.kind, 'balance');
  assert.equal(obs.credits_remaining.value.role, 'remaining');
  assert.equal(obs.monthly_limit.value.role, 'limit');
  assert.equal(obs.resets_available.kind, 'count');
});

test('every observation is well formed, for every committed fixture', () => {
  const files = readdirSync(FIX).filter((f) => f.endsWith('.sample.json'));
  assert.ok(files.length >= 9, 'the reader and poller fixtures are all here');
  for (const f of files) {
    const list = observePayload(fixture(f));
    assert.ok(Array.isArray(list), f);
    const seen = new Set();
    for (const o of list) {
      assert.ok(KINDS.includes(o.kind), `${f} ${o.path}: kind ${o.kind}`);
      assert.equal(typeof o.path, 'string');
      assert.ok(o.path.length > 0 && o.path.length <= 200, `${f}: path length`);
      assert.equal(typeof o.label, 'string');
      assert.ok(o.label.length > 0, `${f} ${o.path}: label`);
      assert.ok(o.value && typeof o.value === 'object', `${f} ${o.path}: value`);
      assert.ok(!seen.has(o.path), `${f}: ${o.path} listed twice`);
      seen.add(o.path);
    }
  }
});

test('labels read as words', () => {
  const obs = byPath(observePayload(CODEX, { skip: ['rateLimitsByLimitId'] }));
  assert.equal(obs['rateLimits.planType'].label, 'rate limits: plan type');
  assert.equal(obs['rateLimits.spendControlReached'].label, 'rate limits: spend control reached');
  const c = byPath(observePayload(CLAUDE));
  assert.equal(c.seven_day_opus.label, 'seven day opus');
  assert.equal(c['model_scoped[Fable]'].label, 'model scoped: Fable');
  assert.equal(c['extra_usage.used_credits'].label, 'extra usage: used credits');
});

test('nothing to walk gives nothing, and a runaway payload is capped', () => {
  assert.deepEqual(observePayload(null), []);
  assert.deepEqual(observePayload('text'), []);
  const wide = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`remaining_${i}`, i]));
  assert.ok(observePayload(wide).length <= 200);
  let deep = { remaining: 1 };
  for (let i = 0; i < 50; i++) deep = { inner: deep };
  assert.deepEqual(observePayload(deep), []);
});

// --- readers hand their whole reply over, with what they mapped marked ---

import { readClaudeSdkReadings } from '../src/readers/claude-sdk.mjs';
import { readCodexAppServerReadings } from '../src/readers/codex-app-server.mjs';
import { readAntigravityReadings } from '../src/readers/antigravity.mjs';

const seenBy = async (run) => {
  const calls = [];
  const rows = await run((o) => calls.push(o));
  assert.equal(calls.length, 1, 'the reader hands its reply over once');
  const { tool, source, payload, used, skip, mapped } = calls[0];
  return { rows, tool, source, obs: byPath(observePayload(payload, { used, skip, mapped })) };
};

test('Claude: the two windows and Fable are written; the rest is listed, once', async () => {
  const now = Date.parse('2026-09-19T10:00:00Z');
  const { rows, tool, source, obs } = await seenBy((observe) => readClaudeSdkReadings({
    now, observe, query: async () => ({ rateLimits: CLAUDE, reason: null }),
  }));
  assert.deepEqual(rows.map((r) => r.bucketLabel).sort(), ['5-hour window', 'weekly cap', 'weekly cap · Fable']);
  assert.equal(tool, 'claude-code');
  assert.equal(source, 'claude get_usage');
  assert.deepEqual(Object.keys(obs).sort(), [
    'extra_usage.disabled_reason', 'extra_usage.is_enabled', 'extra_usage.used_credits',
    'extra_usage.utilization', 'nimbus_quill', 'seven_day_opus', 'seven_day_sonnet',
  ]);
});

test('Claude Enterprise observes under its own tool', async () => {
  const { tool } = await seenBy((observe) => readClaudeSdkReadings({
    now: Date.parse('2026-09-19T10:00:00Z'), observe, config: { tool: 'claude-enterprise' },
    query: async () => ({ rateLimits: CLAUDE, reason: null }),
  }));
  assert.equal(tool, 'claude-enterprise');
});

test('Claude: a model with no dial of its own is listed, by name', async () => {
  const reply = { ...CLAUDE, model_scoped: [...CLAUDE.model_scoped, { display_name: 'Opus', utilization: 71, resets_at: '2026-09-25T08:00:00Z' }] };
  const { obs } = await seenBy((observe) => readClaudeSdkReadings({
    now: Date.parse('2026-09-19T10:00:00Z'), observe, query: async () => ({ rateLimits: reply, reason: null }),
  }));
  assert.equal(obs['model_scoped[Opus]'].kind, 'window');
  assert.equal(obs['model_scoped[Opus]'].value.percent, 71);
  assert.equal(obs['model_scoped[Fable]'], undefined);
});

test('Codex: the window, credits and reset credits are written; plan and flags are listed', async () => {
  const now = Date.parse('2026-10-20T00:00:00Z');
  const { rows, tool, source, obs } = await seenBy((observe) => readCodexAppServerReadings({
    now, observe, query: async () => ({ result: CODEX, reason: null }),
  }));
  assert.equal(rows.length, 3);
  assert.equal(tool, 'chatgpt');
  assert.equal(source, 'codex account/rateLimits/read');
  assert.deepEqual(Object.keys(obs).sort(), [
    'rateLimits.individualLimit', 'rateLimits.limitName',
    'rateLimits.planType', 'rateLimits.rateLimitReachedType',
    'rateLimits.secondary', 'rateLimits.spendControlReached',
  ]);
  assert.equal(obs['rateLimits.planType'].label, 'rate limits: plan type');
});

test('Antigravity: the Partner 5-hour bucket the reader passes over is listed', async () => {
  const now = Date.parse('2026-12-12T07:03:00Z');
  const payload = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.374, reset_time: '2026-12-16T09:59:23Z' },
      { id: 'gemini-5h', window: '5h', remaining_fraction: 0.6542, reset_time: '2026-12-12T11:22:48Z' },
    ] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-5h', window: '5h', remaining_fraction: 0.9 },
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-16T23:55:48Z' },
    ] },
  ] } } };
  const { rows, tool, source, obs } = await seenBy((observe) => readAntigravityReadings({
    now, observe, query: async () => ({ output: JSON.stringify(payload), reason: null }),
  }));
  assert.equal(rows.length, 3);
  assert.equal(tool, 'antigravity');
  assert.equal(source, 'agy usage --json');
  const windows = Object.entries(obs).filter(([, o]) => o.kind === 'window');
  assert.equal(windows.length, 1);
  assert.equal(windows[0][0], 'command.data.groups[Claude and GPT models].buckets[3p-5h]');
  assert.equal(windows[0][1].value.percent, 10);
});

test('a reader with nothing to report hands nothing over', async () => {
  const calls = [];
  await readClaudeSdkReadings({ observe: (o) => calls.push(o), query: async () => ({ rateLimits: null, reason: 'signed out' }) });
  await readCodexAppServerReadings({ observe: (o) => calls.push(o), query: async () => ({ result: null, reason: 'no codex' }) });
  await readAntigravityReadings({ observe: (o) => calls.push(o), query: async () => ({ output: null, reason: null }) });
  assert.equal(calls.length, 0);
});

// --- what the helper sends the store, and what a tracked field becomes ---

import { observationBatches, readingFromObservation } from '../src/observe.mjs';

test('one batch per tool and source; a second reply from the same source replaces the first', () => {
  const batches = observationBatches([
    { tool: 'claude-code', source: 'claude get_usage', payload: { seven_day_opus: null } },
    { tool: 'claude-enterprise', source: 'claude get_usage', payload: { seven_day_opus: { utilization: 3 } } },
    { tool: 'claude-code', source: 'claude get_usage', payload: { seven_day_opus: { utilization: 9 } } },
  ]);
  assert.equal(batches.length, 2);
  const code = batches.find((b) => b.tool === 'claude-code');
  assert.equal(code.rows.length, 1);
  assert.equal(code.rows[0].value.percent, 9);
});

test('a tracked window becomes a percent reading on its bucket', () => {
  const r = readingFromObservation(
    { path: 'model_scoped[Opus]', kind: 'window', value: { percent: 71, resets_at: '2026-09-25T08:00:00.000Z' } },
    'bucket-1', { measuredAt: '2026-09-19T10:00:00.000Z' });
  assert.deepEqual(r, {
    bucket_id: 'bucket-1', used_percent: 71, resets_at: '2026-09-25T08:00:00.000Z',
    measured_at: '2026-09-19T10:00:00.000Z', via: 'api_endpoint', confidence: 'measured',
    raw: { observed: 'model_scoped[Opus]' },
  });
});

test('a balance is what is left unless the source says it is what was used', () => {
  const at = { measuredAt: '2026-09-19T10:00:00.000Z' };
  assert.equal(readingFromObservation({ path: 'a', kind: 'balance', value: { amount: 40, role: 'remaining' } }, 'b', at).remaining_amount, 40);
  assert.equal(readingFromObservation({ path: 'a', kind: 'balance', value: { amount: 40, role: null } }, 'b', at).remaining_amount, 40);
  assert.equal(readingFromObservation({ path: 'a', kind: 'count', value: { amount: 2, role: 'remaining' } }, 'b', at).remaining_amount, 2);
  const used = readingFromObservation({ path: 'a', kind: 'balance', value: { amount: 500, role: 'used' } }, 'b', at);
  assert.equal(used.used_amount, 500);
  assert.equal(used.remaining_amount, undefined);
});

test('a page source is marked as read by the extension, and scraped', () => {
  const r = readingFromObservation({ path: 'credits left', kind: 'balance', value: { amount: 310, role: 'remaining' } },
    'b', { measuredAt: '2026-09-19T10:00:00.000Z', source: 'page: example.com' });
  assert.equal(r.via, 'browser_extension');
  assert.equal(r.confidence, 'scraped');
});

test('nothing writable gives no reading: a limit, an empty slot, a field that turned to text', () => {
  const at = { measuredAt: '2026-09-19T10:00:00.000Z' };
  assert.equal(readingFromObservation({ path: 'a', kind: 'balance', value: { amount: 1000, role: 'limit' } }, 'b', at), null);
  assert.equal(readingFromObservation({ path: 'a', kind: 'empty', value: {} }, 'b', at), null);
  assert.equal(readingFromObservation({ path: 'a', kind: 'text', value: { text: 'x' } }, 'b', at), null);
  assert.equal(readingFromObservation({ path: 'a', kind: 'window', value: {} }, 'b', at), null);
});

// --- the API pollers hand their replies over too ---

import { readApiPollers } from '../src/readers/api-pollers.mjs';

test('a poller hands its reply over with the field it writes marked; a failed call hands nothing', async () => {
  const replies = {
    'api.dev.runwayml.com': fixture('poller-runway.sample.json'),
    'api.deepseek.com': fixture('poller-deepseek.sample.json'),
  };
  const fetch = async (url) => {
    const body = replies[new URL(url).hostname];
    return body ? { ok: true, json: async () => body } : { ok: false, status: 401, json: async () => ({}) };
  };
  const calls = [];
  const rows = await readApiPollers({
    config: { apiKeys: { runway: 'k', deepseek: 'k', grok: 'k' } }, fetch, observe: (o) => calls.push(o),
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(calls.map((c) => [c.tool, c.source]).sort(), [['deepseek', 'api.deepseek.com'], ['runway', 'api.dev.runwayml.com']]);
  const batches = observationBatches(calls);
  const runway = byPath(batches.find((b) => b.tool === 'runway').rows);
  assert.equal(runway.creditBalance, undefined, 'the balance the poller writes is not listed again');
  assert.equal(runway['tier.maxMonthlyCreditSpend'].value.role, 'limit');
  assert.equal(runway['usage.models.gen4_turbo.dailyGenerations'].value.role, 'used');
  const deepseek = byPath(batches.find((b) => b.tool === 'deepseek').rows);
  assert.equal(deepseek['balance_infos[0].total_balance'], undefined);
  assert.equal(deepseek['balance_infos[0].granted_balance'].value.amount, 2.34);
});

// --- key names only, for an evidence report that must carry no values ---

import { keyPaths } from '../src/observe.mjs';

test('keyPaths lists every field name with its shape, and no value', () => {
  const keys = keyPaths(CODEX);
  assert.ok(keys.includes('rateLimits.primary.usedPercent: number'));
  assert.ok(keys.includes('rateLimits.planType: string'));
  assert.ok(keys.includes('rateLimits.secondary: null'));
  assert.ok(keys.includes('rateLimitResetCredits.credits[]: object'));
  assert.ok(keys.includes('rateLimitResetCredits.credits[].expiresAt: number'));
  const text = keys.join('\n');
  for (const value of ['50000', '1792767160', 'RateLimitResetCredit_example1', 'Full reset', 'pro\n']) {
    assert.ok(!text.includes(value), `no value in key paths: ${value}`);
  }
  // Sorted and without repeats, so two reports can be compared line by line.
  assert.deepEqual(keys, [...new Set(keys)].sort());
});

test('keyPaths replaces a key that is itself an identifier', () => {
  const keys = keyPaths({
    teams: { '0f8fad5b-d9cb-469f-a165-70867728950e': { balance: 3 } },
    users: { 'someone@example.com': { plan: 'x' } },
    byToken: { sk_live_abcdefghijklmnopqrstuvwxyz: 1 },
    models: { gen4_turbo: { dailyGenerations: 3 } },
  });
  assert.deepEqual(keys, [
    'byToken.<id>: number',
    'models.gen4_turbo.dailyGenerations: number',
    'teams.<id>.balance: number',
    'users.<id>.plan: string',
  ]);
});

test('keyPaths of nothing is nothing', () => {
  assert.deepEqual(keyPaths(null), []);
  assert.deepEqual(keyPaths('x'), []);
});
