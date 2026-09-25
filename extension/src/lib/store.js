// The extension's way into Tokenburn's store — fetch only, zero deps.
// The store runs on this Mac, on loopback, with no account and no key, so a
// request carries nothing but its body. The same flat queries as
// helper/src/store.mjs.
//
// Pure ESM, no chrome.* — cfg carries { url, fetch? }.
// node --test injects cfg.fetch; the service worker uses global fetch.

export const LOCAL_URL = 'http://127.0.0.1:6601';

// The only place readings may go. A saved address that fails this (an older
// version could be pointed at a hosted project) is treated as not connected.
// URL.hostname keeps the brackets on an IPv6 literal — "[::1]", never "::1".
export function isLoopback(u) {
  try {
    const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch { return false; }
}

const HEADERS = { 'Content-Type': 'application/json' };

async function call(cfg, what, path, init = {}) {
  let res;
  try {
    res = await (cfg.fetch || globalThis.fetch)(`${cfg.url}${path}`, init);
  } catch (e) {
    // Nothing answered: Tokenburn.app is not running, or is still starting.
    throw Object.assign(new Error(`Tokenburn is not answering (${e.message})`), { status: 0, unreachable: true });
  }
  if (!res.ok) {
    const e = new Error(`${what} -> ${res.status}: ${await res.text()}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

// Map "<catalog slug>::<bucket label>" -> bucket id. bucket_slugs (migration 37)
// expresses the tool -> catalog join in SQL, so this is a flat select.
export async function bucketMap(cfg) {
  const rows = await call(cfg, 'buckets', '/rest/v1/bucket_slugs?select=bucket_id,label,slug', { headers: HEADERS });
  const map = new Map();
  for (const b of rows) {
    if (b.slug) map.set(`${b.slug}::${b.label}`, b.bucket_id);
  }
  return map;
}

// The live dial feed for the popup — the same view the dashboard reads.
export async function bucketStatus(cfg) {
  return call(cfg, 'bucket_status', '/rest/v1/bucket_status?select=*', { headers: HEADERS });
}

// PostgREST bulk inserts require every row to carry the same keys (PGRST102);
// parsers emit heterogeneous shapes (resets_at optional per card), so pad to the union.
export function uniformRows(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
}

export async function insertReadings(cfg, rows) {
  if (!rows.length) return [];
  return call(cfg, 'insert readings', '/rest/v1/readings', {
    method: 'POST',
    headers: { ...HEADERS, Prefer: 'return=representation' },
    body: JSON.stringify(uniformRows(rows)),
  });
}
