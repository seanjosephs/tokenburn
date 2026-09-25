// store.js — the extension's client for the local store, exercised with an injected fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketMap, bucketStatus, insertReadings, isLoopback, LOCAL_URL } from '../src/lib/store.js';

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const res = handler(url, init);
    if (res instanceof Error) throw res;
    return {
      ok: res.status ? res.status < 400 : true,
      status: res.status ?? 200,
      json: async () => res.body,
      text: async () => JSON.stringify(res.body),
    };
  };
  fn.calls = calls;
  return fn;
}

const CFG = { url: LOCAL_URL };

test('bucketMap builds slug::label -> id from the flat bucket_slugs view', async () => {
  // A bucket whose tool has no catalog row has slug null and is never routable.
  const fetch = mockFetch(() => ({
    body: [
      { bucket_id: 'b1', label: 'Daily prompts', slug: 'gemini-app' },
      { bucket_id: 'b2', label: 'Deep Research', slug: 'gemini-app' },
      { bucket_id: 'b3', label: 'monthly credits', slug: 'google-flow' },
      { bucket_id: 'b4', label: 'orphan', slug: null },
    ],
  }));
  const map = await bucketMap({ ...CFG, fetch });
  assert.equal(map.get('gemini-app::Daily prompts'), 'b1');
  assert.equal(map.get('gemini-app::Deep Research'), 'b2');
  assert.equal(map.get('google-flow::monthly credits'), 'b3');
  assert.equal(map.size, 3);
  const [call] = fetch.calls;
  assert.equal(call.url, 'http://127.0.0.1:6601/rest/v1/bucket_slugs?select=bucket_id,label,slug');
});

test('requests carry no credentials: the store has none to check', async () => {
  const fetch = mockFetch(() => ({ body: [] }));
  await bucketMap({ ...CFG, fetch });
  await bucketStatus({ ...CFG, fetch });
  await insertReadings({ ...CFG, fetch }, [{ bucket_id: 'b', used_percent: 1 }]);
  for (const { init } of fetch.calls) {
    const names = Object.keys(init.headers).map((h) => h.toLowerCase());
    assert.ok(!names.includes('authorization'), 'no bearer token');
    assert.ok(!names.includes('apikey'), 'no anon key');
  }
});

test('insertReadings posts rows with Prefer return=representation; [] short-circuits', async () => {
  const rows = [{ bucket_id: 'b1', used_percent: 6, via: 'browser_extension', confidence: 'measured' }];
  const fetch = mockFetch(() => ({ body: rows }));
  const out = await insertReadings({ ...CFG, fetch }, rows);
  assert.deepEqual(out, rows);
  const [call] = fetch.calls;
  assert.equal(call.url, 'http://127.0.0.1:6601/rest/v1/readings');
  assert.equal(call.init.headers.Prefer, 'return=representation');
  assert.deepEqual(JSON.parse(call.init.body), rows);

  assert.deepEqual(await insertReadings({ ...CFG, fetch }, []), []);
  assert.equal(fetch.calls.length, 1); // no request for the empty batch
});

test('insertReadings pads mixed-key rows to uniform keys (PGRST102 guard)', async () => {
  const mixed = [
    { bucket_id: 'g1', used_percent: 12, via: 'browser_extension', confidence: 'scraped', resets_at: '2026-07-02T10:00:00Z' },
    { bucket_id: 'g2', used_percent: 30, via: 'browser_extension', confidence: 'scraped' },
  ];
  const fetch = mockFetch(() => ({ body: [] }));
  await insertReadings({ ...CFG, fetch }, mixed);
  const sent = JSON.parse(fetch.calls[0].init.body);
  const keys = sent.map((r) => Object.keys(r).sort().join(','));
  assert.equal(keys[0], keys[1]);
  assert.equal(sent[1].resets_at, null);
  assert.equal(sent[0].resets_at, '2026-07-02T10:00:00Z');
});

test('a refusal carries its status; nothing answering is marked unreachable', async () => {
  const refused = mockFetch(() => ({ status: 400, body: { message: 'unknown column' } }));
  await assert.rejects(insertReadings({ ...CFG, fetch: refused }, [{ bucket_id: 'b', used_percent: 1 }]),
    (e) => e.status === 400 && !e.unreachable);
  const down = mockFetch(() => new TypeError('Failed to fetch'));
  await assert.rejects(bucketStatus({ ...CFG, fetch: down }),
    (e) => e.unreachable === true && /Tokenburn is not answering \(Failed to fetch\)/.test(e.message));
});

test('only a loopback address counts as Tokenburn', () => {
  for (const good of ['http://127.0.0.1:6601', 'http://localhost:6601', 'http://[::1]:6601'])
    assert.equal(isLoopback(good), true, good);
  for (const bad of ['https://example.supabase.co', 'http://192.168.1.9:6601', 'http://evil.test', 'not a url', undefined])
    assert.equal(isLoopback(bad), false, String(bad));
});
