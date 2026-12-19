// The real service worker, loaded under a stub of the chrome.* APIs it touches.
// What this pins: connecting is saving a loopback address (no sign-in), an
// upgrade from a version that signed in keeps the address and drops the rest,
// and no request the worker makes carries a credential.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let storage = {};
const listeners = {};
globalThis.chrome = {
  storage: { local: {
    async get(key) { return key in storage ? { [key]: storage[key] } : {}; },
    async set(obj) { Object.assign(storage, structuredClone(obj)); },
    async remove(keys) { for (const k of [].concat(keys)) delete storage[k]; },
  } },
  action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
  alarms: { async create() {}, async clear() {}, onAlarm: { addListener() {} } },
  tabs: { async create() { return { id: 1 }; }, async remove() {} },
  permissions: { onAdded: { addListener() {} } },
  runtime: {
    onMessage: { addListener(fn) { listeners.message = fn; } },
    onInstalled: { addListener(fn) { listeners.installed = fn; } },
  },
};

let calls = [];
let answer = () => ({ status: 200, body: [] });
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url, init });
  const r = answer(url, init);
  if (r instanceof Error) throw r;
  return { ok: r.status < 400, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) };
};

await import('../src/background/service-worker.js');

const send = (msg) => new Promise((resolve) => listeners.message(msg, {}, resolve));

beforeEach(() => { storage = {}; calls = []; answer = () => ({ status: 200, body: [] }); });

test('connect saves only the loopback address and proves it answers', async () => {
  answer = (url) => ({ status: 200, body: url.includes('bucket_slugs') ? [{ bucket_id: 'b1', label: 'Daily prompts', slug: 'gemini-app' }] : [] });
  const res = await send({ type: 'tokentool:connect', url: 'http://127.0.0.1:6601/' });
  assert.deepEqual(res, { ok: true, buckets: 1 });
  assert.deepEqual(storage.config, { url: 'http://127.0.0.1:6601' });
  assert.equal(storage.status.state, 'ok');
  assert.deepEqual(calls.map((c) => c.url), ['http://127.0.0.1:6601/rest/v1/bucket_slugs?select=bucket_id,label,slug']);
  assert.ok(!calls.some((c) => c.url.includes('/auth/v1/')), 'nothing asks for a session');
});

test('connect refuses an address off this machine and saves nothing', async () => {
  const res = await send({ type: 'tokentool:connect', url: 'https://example.supabase.co' });
  assert.equal(res.ok, false);
  assert.match(res.error, /only ever on this Mac/);
  assert.equal(storage.config, undefined);
  assert.equal(calls.length, 0);
});

test('connect while Tokenburn is not running says so, and keeps the address to retry', async () => {
  answer = () => new TypeError('Failed to fetch');
  const res = await send({ type: 'tokentool:connect' });
  assert.equal(res.ok, false);
  assert.match(res.error, /Tokenburn is not answering/);
  // The next capture tries again, so opening Tokenburn is the whole fix.
  assert.deepEqual(storage.config, { url: 'http://127.0.0.1:6601' });
});

test('upgrade from a signed-in version keeps the address and drops key, email, session', async () => {
  storage = {
    config: { url: 'http://127.0.0.1:6601', anonKey: 'local', email: 'local@tokenburn', local: true },
    session: { accessToken: 'local-no-auth', refreshToken: 'local-no-auth', exp: 4102444800 },
    status: { state: 'signed_out', message: 'Open options and connect to Tokenburn.', at: 1 },
    scheduledWakeEnabled: true,
  };
  await listeners.installed();
  assert.deepEqual(storage.config, { url: 'http://127.0.0.1:6601' });
  assert.equal(storage.session, undefined);
  assert.equal(storage.status, undefined, 'a status asking to sign in is forgotten');
  const s = await send({ type: 'tokentool:get-status' });
  assert.equal(s.connected, true);
  assert.equal(s.status.state, 'ok');
  assert.equal('signedIn' in s || 'email' in s, false);
});

test('upgrade from a version pointed at a hosted project forgets it', async () => {
  storage = {
    config: { url: 'https://example.supabase.co', anonKey: 'eyJ', email: 'you@example.com' },
    session: { accessToken: 'jwt', refreshToken: 'r', exp: 1 },
    bucketCache: { entries: { 'gemini-app::Daily prompts': 'x' }, at: 1 },
  };
  await listeners.installed();
  assert.equal(storage.config, undefined);
  assert.equal(storage.session, undefined);
  assert.equal(storage.bucketCache, undefined);
  assert.equal(storage.status.state, 'not_configured');
  const d = await send({ type: 'tokentool:dials' });
  assert.deepEqual({ rows: d.rows, notConnected: d.notConnected }, { rows: [], notConnected: true });
  assert.equal(calls.length, 0, 'nothing is sent to the forgotten address');
});

test('dials and readings carry no credentials', async () => {
  storage = { config: { url: 'http://127.0.0.1:6601' } };
  answer = (url) => ({ status: 200, body: url.includes('bucket_status') ? [{ bucket_id: 'b1' }] : [] });
  const d = await send({ type: 'tokentool:dials' });
  assert.deepEqual(d.rows, [{ bucket_id: 'b1' }]);
  for (const { init } of calls) {
    const names = Object.keys(init.headers || {}).map((h) => h.toLowerCase());
    assert.ok(!names.includes('authorization') && !names.includes('apikey'));
  }
});

test('disconnect forgets the address', async () => {
  storage = { config: { url: 'http://127.0.0.1:6601' }, bucketCache: { entries: {}, at: 1 } };
  assert.deepEqual(await send({ type: 'tokentool:disconnect' }), { ok: true });
  assert.equal(storage.config, undefined);
  assert.equal(storage.bucketCache, undefined);
  assert.equal((await send({ type: 'tokentool:get-status' })).connected, false);
});
