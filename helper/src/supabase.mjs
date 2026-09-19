// Minimal PostgREST client for the Tokenburn helper — fetch only, zero deps.
// Auth = the user's Supabase JWT (Decision #3, Option A). We never use service_role.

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
  e.status = res.status; // callers branch on 401 to re-sign-in
  return e;
}

// Decode a JWT's exp claim (unix seconds) without verifying — enough to
// re-sign-in before an insert would 401. Null when undecodable.
export function jwtExp(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

// Headless sign-in for the scheduled helper: exchange email/password for a
// JWT. Uses the user's own credentials against their own Supabase — never
// service_role. Callers cache the session and re-sign-in near expiry.
export async function signIn(cfg) {
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: cfg.email, password: cfg.password }),
  });
  if (!res.ok) throw httpError('sign-in', res, await res.text());
  const j = await res.json();
  if (!j.access_token) throw new Error("sign-in: no access_token returned");
  return j.access_token;
}

// Call a SQL function (e.g. instantiate_tool) as the authenticated user.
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

// Map "<catalog slug>::<bucket label>" -> bucket id, for the caller's own buckets.
// bucket_slugs (migration 37) expresses the tool -> catalog join in SQL, so the
// clients need no PostgREST resource embedding. A backend that has not applied
// migration 37 answers 404/PGRST205 for it — an older hosted project, most
// obviously — so every lookup falls back to the embedded query it replaced.
// Probed once per process, then remembered.
let hasBucketSlugs = null; // null = unknown, true/false = probed

// PostgREST reports an unknown relation as 404 with code PGRST205.
function missingRelation(res, body) {
  return res.status === 404 && /PGRST205|bucket_slugs/.test(body || '');
}

export function _resetBucketSlugsProbe() { hasBucketSlugs = null; } // tests only

// RLS scopes this to the authenticated user automatically.
export async function bucketMap(cfg) {
  const add = (map, slug, label, id) => {
    if (!slug) return;
    map.set(`${slug}::${label}`, id);
    // Codex usage is now displayed and cataloged as ChatGPT, but the local
    // feed still comes from ~/.codex rollout logs and emits the legacy
    // "codex" source key. Keep that internal alias so refresh still writes.
    if (slug === 'chatgpt') map.set(`codex::${label}`, id);
  };

  if (hasBucketSlugs !== false) {
    const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?select=bucket_id,label,slug`,
      { headers: headers(cfg) });
    if (res.ok) {
      hasBucketSlugs = true;
      const map = new Map();
      for (const b of await res.json()) add(map, b.slug, b.label, b.bucket_id);
      return map;
    }
    const body = await res.text();
    if (!missingRelation(res, body)) throw httpError('buckets', res, body);
    hasBucketSlugs = false;
  }

  // Fallback: the embedded query, for a backend without migration 37.
  const q = 'select=id,label,tools!inner(tool_catalog!inner(slug))';
  const res = await fetch(`${cfg.url}/rest/v1/limit_buckets?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('buckets', res, await res.text());
  const map = new Map();
  for (const b of await res.json()) add(map, b.tools?.tool_catalog?.slug, b.label, b.id);
  return map;
}

// Bucket ids for one catalog slug (the caller's own tools; RLS scopes it).
export async function bucketIdsBySlug(cfg, slug) {
  if (hasBucketSlugs !== false) {
    const res = await fetch(
      `${cfg.url}/rest/v1/bucket_slugs?select=bucket_id&slug=eq.${encodeURIComponent(slug)}`,
      { headers: headers(cfg) });
    if (res.ok) { hasBucketSlugs = true; return (await res.json()).map((b) => b.bucket_id); }
    const body = await res.text();
    if (!missingRelation(res, body)) throw httpError('buckets by slug', res, body);
    hasBucketSlugs = false;
  }
  const q = `select=id,tools!inner(tool_catalog!inner(slug))&tools.tool_catalog.slug=eq.${encodeURIComponent(slug)}`;
  const res = await fetch(`${cfg.url}/rest/v1/limit_buckets?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('buckets by slug', res, await res.text());
  return (await res.json()).map((b) => b.id);
}

// Recent readings for a set of buckets, oldest first — the input to the
// derived Gemini activity reader (TT-057). Percent-only is all it needs.
// Paged: PostgREST caps a response at the server's max-rows (1000 on Supabase)
// and says nothing about it — a 30-day hourly feed across two buckets is ~1400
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
  if (hasBucketSlugs !== false) {
    const q = `select=tool_id,tool_name,provider,plan,bucket_id,label,kind,unit,allotment,reset_interval&tool_id=eq.${toolId}`;
    const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?${q}`, { headers: headers(cfg) });
    if (res.ok) {
      hasBucketSlugs = true;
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
    const body = await res.text();
    if (!missingRelation(res, body)) throw httpError('tools', res, body);
    hasBucketSlugs = false;
  }
  const q = `select=id,name,provider,plan,limit_buckets(id,label,kind,unit,allotment,reset_interval)&id=eq.${toolId}`;
  const res = await fetch(`${cfg.url}/rest/v1/tools?${q}`, { headers: headers(cfg) });
  if (!res.ok) throw httpError('tools', res, await res.text());
  const [tool] = await res.json();
  return tool ?? null;
}

// PostgREST bulk inserts require every row to carry the same keys (PGRST102);
// readers emit heterogeneous shapes (raw / resets_at optional), so pad to the union.
export function uniformRows(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
}

// Insert readings. user_id is filled by the column default (auth.uid()) from the JWT.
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
