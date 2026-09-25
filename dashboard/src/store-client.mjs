// store-client.mjs — the dashboard's and popover's way into the local store.
// The store speaks a PostgREST subset on /rest/v1 (local/src/postgrest.mjs);
// this is the handful of calls the two pages actually make, and nothing else.
//
// Every query is a thenable: `await store.from("x").select("*").eq("a", 1)`
// resolves to { data, error } and never rejects. A failed request, a refused
// query and an unreachable store all come back as `error`, so the loaders'
// "absent view = null" branches work the same whatever went wrong.
//
// No DOM, no imports — node --test injects fetch.

const inValue = (v) => {
  const s = String(v);
  // PostgREST's in.(…) list: quote anything carrying a delimiter.
  return /[,()"\\\s]/.test(s) ? `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : s;
};

async function send(fetchImpl, url, init) {
  let res;
  try { res = await fetchImpl(url, init); }
  catch (e) { return { data: null, error: { message: String(e?.message || e), code: "" } }; }
  const text = await res.text().catch(() => "");
  let body = null;
  if (text) { try { body = JSON.parse(text); } catch { body = text; } }
  if (!res.ok) {
    // The store answers errors as JSON, or as one plain sentence (its 403).
    // Anything else answering on the port (an HTML error page) is just a status.
    const said = typeof body === "string" && !/^\s*</.test(body) ? body.trim() : "";
    const message = (body && typeof body === "object" && body.message) || said || `HTTP ${res.status}`;
    return { data: null, error: { message, code: body?.code ?? "", status: res.status } };
  }
  return { data: body, error: null };
}

class Query {
  constructor(base, fetchImpl, rel) {
    this.base = base; this.fetch = fetchImpl; this.rel = rel;
    this.method = "GET"; this.body = undefined;
    this.params = new URLSearchParams();
    this.returning = false; this.one = false;
  }
  select(cols = "*") {
    this.params.set("select", cols);
    // after insert/update, select() asks for the written rows back
    if (this.method !== "GET") this.returning = true;
    return this;
  }
  insert(rows) { this.method = "POST"; this.body = rows; return this; }
  update(patch) { this.method = "PATCH"; this.body = patch; return this; }
  eq(col, v) { this.params.append(col, `eq.${v}`); return this; }
  gte(col, v) { this.params.append(col, `gte.${v}`); return this; }
  is(col, v) { this.params.append(col, `is.${v === null ? "null" : v}`); return this; }
  in(col, list) { this.params.append(col, `in.(${list.map(inValue).join(",")})`); return this; }
  order(col, { ascending = true } = {}) { this.params.set("order", `${col}.${ascending ? "asc" : "desc"}`); return this; }
  limit(n) { this.params.set("limit", String(n)); return this; }
  single() { this.one = true; return this; }

  async run() {
    const qs = this.params.toString();
    const headers = { "Content-Type": "application/json" };
    if (this.method !== "GET" && this.returning) headers.Prefer = "return=representation";
    const r = await send(this.fetch, `${this.base}/rest/v1/${this.rel}${qs ? `?${qs}` : ""}`, {
      method: this.method, headers,
      body: this.body === undefined ? undefined : JSON.stringify(this.body),
    });
    if (r.error) return r;
    // A write that did not ask for its rows back has nothing to hand over.
    if (this.method !== "GET" && !this.returning) return { data: null, error: null };
    if (!this.one) return r;
    const rows = Array.isArray(r.data) ? r.data : [];
    if (rows.length !== 1) return { data: null, error: { message: `expected one row, got ${rows.length}`, code: "PGRST116" } };
    return { data: rows[0], error: null };
  }
  then(resolve, reject) { return this.run().then(resolve, reject); }
}

// The store, served by `node local/src/server.mjs`. When the page is itself
// served from loopback, its own origin IS the store; anywhere else (a file
// opened directly, an older shell's tauri:// origin) it is the well-known port.
export const LOCAL_PORT = 6601;
export function localStoreUrl(origin) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(origin))
    ? String(origin) : `http://127.0.0.1:${LOCAL_PORT}`;
}

// Where the pages once kept a hosted project's URL, anon key and email. Nothing
// reads it now; each page clears it on load so it does not linger.
export const RETIRED_CONFIG_KEY = "tokentool";

export function createStore(url,{ fetch: fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  const base = String(url).replace(/\/+$/, "");
  return {
    url: base,
    from: (rel) => new Query(base, fetchImpl, rel),
    rpc: (fn, args = {}) => send(fetchImpl, `${base}/rest/v1/rpc/${fn}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args),
    }),
  };
}
