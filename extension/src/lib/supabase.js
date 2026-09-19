// Minimal PostgREST/GoTrue client for the extension — fetch only, zero deps.
// Browser-side port of helper/src/supabase.mjs with one addition: refresh-token
// sessions. Auth = the user's own Supabase JWT + RLS; service_role never ships.
// The password is used ONCE at sign-in and never persisted (matches the
// dashboard: sessions survive via refresh tokens only).
//
// Pure ESM, no chrome.* — cfg carries { url, anonKey, accessToken?, fetch? }.
// node --test injects cfg.fetch; the service worker uses global fetch.

const f = (cfg) => cfg.fetch || globalThis.fetch;

function headers(cfg, extra = {}) {
  return {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${cfg.accessToken || cfg.anonKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function httpError(prefix, res, text) {
  const e = new Error(`${prefix} -> ${res.status}: ${text}`);
  e.status = res.status; // callers branch on 401 to refresh the session
  return e;
}

// Decode a JWT's exp claim (unix seconds) without verifying — enough to
// refresh before an insert would 401. Null when undecodable.
export function jwtExp(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

// Session shape used everywhere: { accessToken, refreshToken, exp }.
function toSession(j) {
  if (!j.access_token) throw new Error('auth: no access_token returned');
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? null,
    exp: typeof j.expires_at === 'number' ? j.expires_at : jwtExp(j.access_token),
  };
}

// One-shot password sign-in. The caller must NOT store the password —
// store the returned session (refresh token) instead.
export async function signInWithPassword(cfg, email, password) {
  const res = await f(cfg)(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw httpError('sign-in', res, await res.text());
  return toSession(await res.json());
}

// Exchange a refresh token for a fresh session (GoTrue rotates the token).
export async function refreshSession(cfg, refreshToken) {
  const res = await f(cfg)(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!res.ok) throw httpError('refresh', res, await res.text());
  return toSession(await res.json());
}

// Session still good for at least skewS seconds?
export function sessionAlive(session, { nowS = Math.floor(Date.now() / 1000), skewS = 60 } = {}) {
  if (!session?.accessToken) return false;
  return session.exp == null || session.exp - skewS > nowS;
}

// Map "<catalog slug>::<bucket label>" -> bucket id, for the caller's own
// buckets. RLS scopes this to the authenticated user automatically.
// Same inner-join query as helper/src/supabase.mjs bucketMap().
export async function bucketMap(cfg) {
  // bucket_slugs (migration 37) expresses the join in SQL, so this is a flat
  // select — no PostgREST resource embedding, works against any backend.
  const q = 'select=bucket_id,label,slug';
  const res = await f(cfg)(`${cfg.url}/rest/v1/bucket_slugs?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('buckets', res, await res.text());
  const map = new Map();
  for (const b of await res.json()) {
    if (b.slug) map.set(`${b.slug}::${b.label}`, b.bucket_id);
  }
  return map;
}

// The live dial feed for the popup — same view the dashboard reads. RLS scopes
// it to the authenticated user.
export async function bucketStatus(cfg) {
  const res = await f(cfg)(`${cfg.url}/rest/v1/bucket_status?select=*`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('bucket_status', res, await res.text());
  return res.json();
}

// PostgREST bulk inserts require every row to carry the same keys (PGRST102);
// parsers emit heterogeneous shapes (resets_at optional per card), so pad to the union.
export function uniformRows(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
}

// Insert readings. user_id is filled by the column default (auth.uid()) from the JWT.
export async function insertReadings(cfg, rows) {
  if (!rows.length) return [];
  const res = await f(cfg)(`${cfg.url}/rest/v1/readings`, {
    method: 'POST',
    headers: headers(cfg, { Prefer: 'return=representation' }),
    body: JSON.stringify(uniformRows(rows)),
  });
  if (!res.ok) throw httpError('insert readings', res, await res.text());
  return res.json();
}
