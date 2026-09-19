// supabase.js — PostgREST/GoTrue client, exercised with an injected fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  jwtExp, signInWithPassword, refreshSession, sessionAlive, bucketMap, insertReadings,
} from '../src/lib/supabase.js';

// --- helpers -----------------------------------------------------------------

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const makeJwt = (payload) => `${b64url({ alg: 'none' })}.${b64url(payload)}.sig`;

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const res = handler(url, init);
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

const CFG = { url: 'https://example.supabase.co', anonKey: 'anon-key' };

// --- jwtExp / sessionAlive ----------------------------------------------------

test('jwtExp decodes exp from a base64url JWT payload', () => {
  assert.equal(jwtExp(makeJwt({ exp: 1234567890, sub: 'u' })), 1234567890);
});

test('jwtExp -> null for garbage', () => {
  assert.equal(jwtExp('not-a-jwt'), null);
  assert.equal(jwtExp(''), null);
  assert.equal(jwtExp(makeJwt({ sub: 'u' })), null); // no exp claim
});

test('sessionAlive honors exp with 60s skew', () => {
  const nowS = 1000;
  assert.ok(sessionAlive({ accessToken: 't', exp: nowS + 120 }, { nowS }));
  assert.ok(!sessionAlive({ accessToken: 't', exp: nowS + 30 }, { nowS })); // inside skew
  assert.ok(!sessionAlive(null, { nowS }));
  assert.ok(sessionAlive({ accessToken: 't', exp: null }, { nowS })); // undecodable exp = trust until 401
});

// --- auth flows ----------------------------------------------------------------

test('signInWithPassword posts to grant_type=password with apikey, returns session, no password kept', async () => {
  const token = makeJwt({ exp: 9999999999 });
  const fetch = mockFetch(() => ({ body: { access_token: token, refresh_token: 'refresh-1' } }));
  const s = await signInWithPassword({ ...CFG, fetch }, 'me@example.com', 'hunter2');
  assert.deepEqual(s, { accessToken: token, refreshToken: 'refresh-1', exp: 9999999999 });
  const [call] = fetch.calls;
  assert.equal(call.url, 'https://example.supabase.co/auth/v1/token?grant_type=password');
  assert.equal(call.init.headers.apikey, 'anon-key');
  assert.deepEqual(JSON.parse(call.init.body), { email: 'me@example.com', password: 'hunter2' });
  assert.ok(!('password' in s)); // session carries tokens only
});

test('signInWithPassword throws with status on 400', async () => {
  const fetch = mockFetch(() => ({ status: 400, body: { error: 'invalid_grant' } }));
  await assert.rejects(
    signInWithPassword({ ...CFG, fetch }, 'me@example.com', 'wrong'),
    (e) => e.status === 400 && /sign-in/.test(e.message),
  );
});

test('refreshSession posts the refresh token to grant_type=refresh_token', async () => {
  const token = makeJwt({ exp: 123 });
  const fetch = mockFetch(() => ({ body: { access_token: token, refresh_token: 'refresh-2', expires_at: 456 } }));
  const s = await refreshSession({ ...CFG, fetch }, 'refresh-1');
  assert.deepEqual(s, { accessToken: token, refreshToken: 'refresh-2', exp: 456 }); // expires_at wins
  assert.equal(fetch.calls[0].url, 'https://example.supabase.co/auth/v1/token?grant_type=refresh_token');
  assert.deepEqual(JSON.parse(fetch.calls[0].init.body), { refresh_token: 'refresh-1' });
});

test('auth response without access_token throws', async () => {
  const fetch = mockFetch(() => ({ body: {} }));
  await assert.rejects(refreshSession({ ...CFG, fetch }, 'r'), /no access_token/);
});

// --- PostgREST ------------------------------------------------------------------

test('bucketMap builds slug::label -> id from the flat bucket_slugs view', async () => {
  // bucket_slugs (migration 37) expresses the tool -> catalog join in SQL, so the
  // rows arrive flat. A bucket whose tool has no catalog row has slug null and is
  // never routable, same as the old `tools: null` case.
  const fetch = mockFetch(() => ({
    body: [
      { bucket_id: 'b1', label: '5-hour window', slug: 'claude-code' },
      { bucket_id: 'b2', label: 'weekly cap', slug: 'claude-code' },
      { bucket_id: 'b3', label: 'monthly credits', slug: 'google-flow' },
      { bucket_id: 'b4', label: 'orphan', slug: null }, // custom tool: never routable
    ],
  }));
  const map = await bucketMap({ ...CFG, accessToken: 'jwt', fetch });
  assert.equal(map.get('claude-code::5-hour window'), 'b1');
  assert.equal(map.get('claude-code::weekly cap'), 'b2');
  assert.equal(map.get('google-flow::monthly credits'), 'b3');
  assert.equal(map.size, 3);
  const [call] = fetch.calls;
  assert.ok(call.url.includes('bucket_slugs')); // same flat view the helper uses
  assert.ok(!call.url.includes('!inner')); // no PostgREST resource embedding
  assert.equal(call.init.headers.Authorization, 'Bearer jwt'); // user JWT, never service_role
  assert.equal(call.init.headers.apikey, 'anon-key');
});

test('insertReadings posts rows with Prefer return=representation; [] short-circuits', async () => {
  const rows = [{ bucket_id: 'b1', used_percent: 6, via: 'browser_extension', confidence: 'measured' }];
  const fetch = mockFetch(() => ({ body: rows }));
  const out = await insertReadings({ ...CFG, accessToken: 'jwt', fetch }, rows);
  assert.deepEqual(out, rows);
  const [call] = fetch.calls;
  assert.equal(call.url, 'https://example.supabase.co/rest/v1/readings');
  assert.equal(call.init.headers.Prefer, 'return=representation');
  assert.deepEqual(JSON.parse(call.init.body), rows);

  assert.deepEqual(await insertReadings({ ...CFG, fetch }, []), []);
  assert.equal(fetch.calls.length, 1); // no request for the empty batch
});

test('401 insert surfaces e.status for the refresh-and-retry path', async () => {
  const fetch = mockFetch(() => ({ status: 401, body: { message: 'JWT expired' } }));
  await assert.rejects(
    insertReadings({ ...CFG, accessToken: 'stale', fetch }, [{ bucket_id: 'b', used_percent: 1 }]),
    (e) => e.status === 401,
  );
});

test('insertReadings pads mixed-key rows to uniform keys (PGRST102 guard)', async () => {
  const mixed = [
    { bucket_id: 'g1', used_percent: 12, via: 'browser_extension', confidence: 'scraped', resets_at: '2026-07-02T10:00:00Z' },
    { bucket_id: 'g2', used_percent: 30, via: 'browser_extension', confidence: 'scraped' },
  ];
  const fetch = mockFetch(() => ({ body: [] }));
  await insertReadings({ ...CFG, accessToken: 'jwt', fetch }, mixed);
  const sent = JSON.parse(fetch.calls[0].init.body);
  const keys = sent.map((r) => Object.keys(r).sort().join(','));
  assert.equal(keys[0], keys[1]);
  assert.equal(sent[1].resets_at, null);
  assert.equal(sent[0].resets_at, '2026-07-02T10:00:00Z');
});

// -----------------------------------------------------------------------------
// Local store: connecting without an account
// -----------------------------------------------------------------------------
test('the local store answers sign-in with a long-lived inert session', async () => {
  // local/src/server.mjs replies to /auth/v1/token with an inert session
  // regardless of credentials, so the ordinary sign-in path reaches it
  // unchanged. This locks the shape connect-local depends on.
  const fetch = mockFetch(() => ({ body: {
    access_token: 'local-no-auth', token_type: 'bearer', expires_in: 3155760000,
    expires_at: 4102444800, refresh_token: 'local-no-auth',
    user: { id: '00000000-0000-4000-8000-000000000001', email: 'local@tokenburn' },
  } }));
  const session = await signInWithPassword(
    { url: 'http://127.0.0.1:6601', anonKey: 'local', fetch }, 'local@tokenburn', 'local');
  assert.equal(session.accessToken, 'local-no-auth');
  assert.equal(session.refreshToken, 'local-no-auth');
  assert.equal(session.exp, 4102444800);
  assert.equal(sessionAlive(session), true, 'a local session never expires mid-use');
  assert.equal(fetch.calls[0].url, 'http://127.0.0.1:6601/auth/v1/token?grant_type=password');
});

test('connect-local refuses anything that is not loopback', () => {
  // The guard in the service worker, mirrored here as the contract: this path
  // stores a placeholder key and email, so it must never point off-machine.
  // URL.hostname keeps the brackets on an IPv6 literal — "[::1]", never "::1".
  const isLoopback = (u) => {
    try {
      const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
      return h === '127.0.0.1' || h === 'localhost' || h === '::1';
    } catch { return false; }
  };
  for (const good of ['http://127.0.0.1:6601', 'http://localhost:6601', 'http://[::1]:6601'])
    assert.equal(isLoopback(good), true, good);
  for (const bad of ['https://example.supabase.co', 'http://192.168.1.9:6601', 'http://evil.test', 'not a url'])
    assert.equal(isLoopback(bad), false, bad);
});
