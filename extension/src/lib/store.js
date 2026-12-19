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

// --- capture this page (migrations 63 and 64) ---

// Call a SQL function. A function that returns one row answers with that row
// in an array; a set-returning one answers with all of its rows.
async function rpc(cfg, fn, args) {
  return call(cfg, `rpc ${fn}`, `/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: HEADERS, body: JSON.stringify(args),
  });
}
const firstRow = (res) => (Array.isArray(res) ? res[0] ?? null : res ?? null);

// The tools on the board, for the picker: the ones in use first, then by name.
// catalog_id is what ties a tool to its catalog slug; it is null for a tool
// someone added by hand.
export async function listTools(cfg) {
  return call(cfg, 'tools', '/rest/v1/tools?select=id,name,provider,is_active,catalog_id&order=is_active.desc,name.asc', { headers: HEADERS });
}

// Catalog rows, only to guess which tool a page belongs to (lib/capture.js suggestTool).
export async function listCatalog(cfg) {
  return call(cfg, 'tool_catalog', '/rest/v1/tool_catalog?select=id,slug,name,docs_url', { headers: HEADERS });
}

// Every captured page, oldest first.
export async function listRecipes(cfg) {
  return call(cfg, 'page_recipes', '/rest/v1/page_recipes?select=*&order=created_at.asc,id.asc', { headers: HEADERS });
}

// What one page showed, as proposals. Answers with the rows of this tool and
// source that are tracked, each with the bucket it is written to.
export async function recordObservations(cfg, { source, rows, toolId }) {
  const res = await rpc(cfg, 'record_observations', { p_source: source, p_rows: rows, p_tool_id: toolId });
  return Array.isArray(res) ? res : [];
}

// Remember the page a tool is read from. The store drops the query string and
// the fragment, and refuses a timer under 30 minutes.
export async function savePageRecipe(cfg, { toolId, url, refreshMinutes = null }) {
  return firstRow(await rpc(cfg, 'save_page_recipe', { p_tool_id: toolId, p_url: url, p_refresh_minutes: refreshMinutes }));
}

export async function markPageRecipeRun(cfg, id, status) {
  return firstRow(await rpc(cfg, 'mark_page_recipe_run', { p_id: id, p_status: status }));
}

export async function deletePageRecipe(cfg, id) {
  return call(cfg, 'delete page_recipes', `/rest/v1/page_recipes?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: HEADERS,
  });
}
