// Minimal PostgREST client for the Tokenburn helper — fetch only, zero deps.
// The store is on loopback and has no auth, so a request carries nothing but
// its body's type and, for writes, what it wants back.

function headers(cfg, extra = {}) {
  return { 'Content-Type': 'application/json', ...extra };
}

function httpError(prefix, res, text) {
  const e = new Error(`${prefix} -> ${res.status}: ${text}`);
  e.status = res.status;
  return e;
}



// Call a SQL function (e.g. instantiate_tool).
export async function rpc(cfg, fn, args = {}) {
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: headers(cfg),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw httpError(`rpc ${fn}`, res, await res.text());
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

// Map "<catalog slug>::<bucket label>" -> bucket id, for every tracked tool.
// bucket_slugs (migration 37) expresses the tool -> catalog join in SQL, so the
// clients need no PostgREST resource embedding (the store does not support it).
export async function bucketMap(cfg) {
  const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?select=bucket_id,label,slug`,
    { headers: headers(cfg) });
  if (!res.ok) throw httpError('buckets', res, await res.text());
  const map = new Map();
  for (const b of await res.json()) {
    if (!b.slug) continue;
    map.set(`${b.slug}::${b.label}`, b.bucket_id);
    // Codex usage is now displayed and cataloged as ChatGPT, but the local
    // feed still comes from ~/.codex rollout logs and emits the legacy
    // "codex" source key. Keep that internal alias so refresh still writes.
    if (b.slug === 'chatgpt') map.set(`codex::${b.label}`, b.bucket_id);
  }
  return map;
}

// The catalog slugs already on the board: every preset with a tracked tool.
// Same lookup as bucketMap, reduced to the slugs (discover.mjs).
export async function boardSlugs(cfg) {
  const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?select=slug`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('board slugs', res, await res.text());
  return [...new Set((await res.json()).map((b) => b.slug).filter(Boolean))];
}

// Bucket ids for one catalog slug.
export async function bucketIdsBySlug(cfg, slug) {
  const res = await fetch(
    `${cfg.url}/rest/v1/bucket_slugs?select=bucket_id&slug=eq.${encodeURIComponent(slug)}`,
    { headers: headers(cfg) });
  if (!res.ok) throw httpError('buckets by slug', res, await res.text());
  return (await res.json()).map((b) => b.bucket_id);
}

// Recent readings for a set of buckets, oldest first — the input to the
// derived Gemini activity reader (TT-057). Percent-only is all it needs.
// Paged: a PostgREST server may cap a response at its max-rows and say
// nothing about it — a 30-day hourly feed across two buckets is ~1400
// rows, and the first cut of this silently stopped mid-month.
export async function recentReadings(cfg, bucketIds, sinceIso, pageSize = 1000) {
  if (!bucketIds.length) return [];
  const ids = bucketIds.map((id) => `"${id}"`).join(',');
  const base = `select=bucket_id,measured_at,used_percent&bucket_id=in.(${ids})&measured_at=gte.${encodeURIComponent(sinceIso)}&order=measured_at.asc,id.asc`;
  const out = [];
  for (let offset = 0; ; offset += pageSize) {
    const res = await fetch(`${cfg.url}/rest/v1/readings?${base}&limit=${pageSize}&offset=${offset}`, { headers: headers(cfg) });
    if (!res.ok) throw httpError('readings', res, await res.text());
    const page = await res.json();
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

// The shared preset menu — what --instantiate accepts.
export async function listCatalog(cfg) {
  const q = 'select=slug,provider,name,description&order=slug';
  const res = await fetch(`${cfg.url}/rest/v1/tool_catalog?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('tool_catalog', res, await res.text());
  return res.json();
}

// One instantiated tool + its buckets, for printing after --instantiate.
export async function toolWithBuckets(cfg, toolId) {
  const q = `select=tool_id,tool_name,provider,plan,bucket_id,label,kind,unit,allotment,reset_interval&tool_id=eq.${toolId}`;
  const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('tools', res, await res.text());
  const rows = await res.json();
  if (!rows.length) return null;
  // Re-shape the flat rows back into the nested form callers already print.
  const { tool_id, tool_name, provider, plan } = rows[0];
  return {
    id: tool_id, name: tool_name, provider, plan,
    limit_buckets: rows.map(({ bucket_id, label, kind, unit, allotment, reset_interval }) =>
      ({ id: bucket_id, label, kind, unit, allotment, reset_interval })),
  };
}

// PostgREST bulk inserts require every row to carry the same keys (PGRST102);
// readers emit heterogeneous shapes (raw / resets_at optional), so pad to the union.
export function uniformRows(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
}

// Insert readings. user_id is filled by the column default (auth.uid(), a constant locally).
export async function insertReadings(cfg, rows) {
  if (!rows.length) return [];
  const res = await fetch(`${cfg.url}/rest/v1/readings`, {
    method: 'POST',
    headers: headers(cfg, { Prefer: 'return=representation' }),
    body: JSON.stringify(uniformRows(rows)),
  });
  if (!res.ok) throw httpError('insert readings', res, await res.text());
  return res.json();
}

// Upsert per-day activity rows (unique user_id,tool_slug,day — merge on
// conflict so re-emitting a growing day is idempotent). user_id fills from the
// column default. A 404 (migration 13 not applied yet) surfaces as an error
// the caller downgrades to a log line — activity must never block readings.
export async function upsertActivity(cfg, rows) {
  if (!rows.length) return [];
  const res = await fetch(`${cfg.url}/rest/v1/activity?on_conflict=user_id,tool_slug,day`, {
    method: 'POST',
    headers: headers(cfg, { Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify(uniformRows(rows)),
  });
  if (!res.ok) throw httpError('upsert activity', res, await res.text());
  return res.json();
}

// Upsert imported token-volume facts. user_id is filled by the column default.
export async function upsertTokenUsage(cfg, rows) {
  if (!rows.length) return [];
  const conflict = 'user_id,tool_slug,day,granularity,model,source';
  const res = await fetch(`${cfg.url}/rest/v1/token_usage?on_conflict=${conflict}`, {
    method: 'POST',
    headers: headers(cfg, { Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify(uniformRows(rows)),
  });
  if (!res.ok) throw httpError('upsert token_usage', res, await res.text());
  return res.json();
}
