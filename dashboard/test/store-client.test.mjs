// store-client.mjs — the dashboard's fetch layer, exercised with an injected fetch.
// The query strings asserted here are the ones local/src/postgrest.mjs parses;
// local/test/notification-lifecycle.test.mjs runs the banner select's string
// through that builder against a real store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, localStoreUrl } from "../src/store-client.mjs";

function fakeFetch(respond = () => ({ status: 200, body: [] })) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const r = respond(url, init);
    if (r instanceof Error) throw r;
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => text };
  };
  return { fetch, calls };
}
const path = (url) => decodeURIComponent(url.replace("http://127.0.0.1:6601", ""));

test("a select is a GET with the columns and filters PostgREST spells", async () => {
  const f = fakeFetch(() => ({ status: 200, body: [{ id: 1 }] }));
  const store = createStore("http://127.0.0.1:6601/", f);
  const r = await store.from("activity").select("*").gte("day", "2026-09-01");
  assert.deepEqual(r, { data: [{ id: 1 }], error: null });
  assert.equal(path(f.calls[0].url), "/rest/v1/activity?select=*&day=gte.2026-09-01");
  assert.equal(f.calls[0].init.method, "GET");
  assert.equal(f.calls[0].init.body, undefined);
});

test("the popover's banner select puts exactly the string the store's builder is tested with", async () => {
  const f = fakeFetch();
  const store = createStore("http://127.0.0.1:6601", f);
  await store.from("renewal_queue").select("*")
    .eq("status", "pending").eq("is_due", true).is("notified_at", null)
    .order("due_at", { ascending: true });
  assert.equal(path(f.calls[0].url),
    "/rest/v1/renewal_queue?select=*&status=eq.pending&is_due=eq.true&notified_at=is.null&order=due_at.asc");
});

test("order descending, in-lists and limit", async () => {
  const f = fakeFetch();
  const store = createStore("http://127.0.0.1:6601", f);
  await store.from("subscription_periods").select("*").order("started_on", { ascending: false });
  assert.equal(path(f.calls[0].url), "/rest/v1/subscription_periods?select=*&order=started_on.desc");
  await store.from("limit_buckets").select("id,unit").in("tool_id", ["a", "b,c"]).eq("purchasable", true).limit(1);
  assert.equal(path(f.calls[1].url), '/rest/v1/limit_buckets?select=id,unit&tool_id=in.(a,"b,c")&purchasable=eq.true&limit=1');
});

test("an insert without select() posts the row and asks for nothing back", async () => {
  const f = fakeFetch(() => ({ status: 201, body: [] }));
  const store = createStore("http://127.0.0.1:6601", f);
  const r = await store.from("readings").insert({ bucket_id: "b", value: 3 });
  assert.deepEqual(r, { data: null, error: null });
  assert.equal(path(f.calls[0].url), "/rest/v1/readings");
  assert.equal(f.calls[0].init.method, "POST");
  assert.equal(f.calls[0].init.headers.Prefer, undefined);
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { bucket_id: "b", value: 3 });
});

test("insert().select().single() asks for the row back and hands over just it", async () => {
  const f = fakeFetch(() => ({ status: 201, body: [{ id: "new" }] }));
  const store = createStore("http://127.0.0.1:6601", f);
  const r = await store.from("limit_buckets").insert({ label: "Credits" }).select("id").single();
  assert.deepEqual(r, { data: { id: "new" }, error: null });
  assert.equal(f.calls[0].init.headers.Prefer, "return=representation");
  assert.equal(path(f.calls[0].url), "/rest/v1/limit_buckets?select=id");
});

test("single() on anything but one row is an error, not a guess", async () => {
  const f = fakeFetch(() => ({ status: 201, body: [] }));
  const r = await createStore("http://x", f).from("t").insert({}).select("id").single();
  assert.equal(r.data, null);
  assert.match(r.error.message, /expected one row, got 0/);
});

test("update().eq() is a PATCH carrying the filter", async () => {
  const f = fakeFetch(() => ({ status: 200, body: [] }));
  const store = createStore("http://127.0.0.1:6601", f);
  const r = await store.from("subscriptions").update({ managed_via: "app_store" }).eq("id", "s1");
  assert.deepEqual(r, { data: null, error: null });
  assert.equal(f.calls[0].init.method, "PATCH");
  assert.equal(path(f.calls[0].url), "/rest/v1/subscriptions?id=eq.s1");
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { managed_via: "app_store" });
});

test("rpc posts named args and returns the store's answer, scalar or rows", async () => {
  const f = fakeFetch(() => ({ status: 200, body: 12.5 }));
  const store = createStore("http://127.0.0.1:6601", f);
  const r = await store.rpc("tokenburn_subscription_cost_in_window", { p_subscription_id: "s", p_start: "2026-09-01", p_end: "2026-09-29" });
  assert.deepEqual(r, { data: 12.5, error: null });
  assert.equal(path(f.calls[0].url), "/rest/v1/rpc/tokenburn_subscription_cost_in_window");
  assert.equal(f.calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { p_subscription_id: "s", p_start: "2026-09-01", p_end: "2026-09-29" });
  await store.rpc("generate_renewal_reviews");
  assert.equal(f.calls[1].init.body, "{}");
});

test("a refused query resolves with the store's message; it never rejects", async () => {
  const f = fakeFetch(() => ({ status: 404, body: { message: "unknown relation: strip_alerts" } }));
  const r = await createStore("http://x", f).from("strip_alerts").select("*");
  assert.equal(r.data, null);
  assert.equal(r.error.message, "unknown relation: strip_alerts");
  assert.equal(r.error.status, 404);
});

test("a plain-text refusal is kept; a foreign HTML error page is reduced to its status", async () => {
  const text = fakeFetch(() => ({ status: 403, body: "Tokenburn only answers its own dashboard." }));
  assert.equal((await createStore("http://x", text).from("t").select("*")).error.message,
    "Tokenburn only answers its own dashboard.");
  const page = fakeFetch(() => ({ status: 404, body: "<!DOCTYPE HTML>\n<html><body>File not found</body></html>" }));
  assert.equal((await createStore("http://x", page).from("t").select("*")).error.message, "HTTP 404");
});

test("an unreachable store resolves as an error too, so loaders' null branches hold", async () => {
  const f = fakeFetch(() => new TypeError("Load failed"));
  const store = createStore("http://x", f);
  const q = await store.from("bucket_status").select("*");
  assert.deepEqual(q, { data: null, error: { message: "Load failed", code: "" } });
  const r = await store.rpc("generate_renewal_reviews");
  assert.equal(r.error.message, "Load failed");
});

test("the store is the page's own loopback origin, else the well-known port", () => {
  assert.equal(localStoreUrl("http://127.0.0.1:6601"), "http://127.0.0.1:6601");
  assert.equal(localStoreUrl("http://127.0.0.1:6799"), "http://127.0.0.1:6799");
  assert.equal(localStoreUrl("http://localhost:6601"), "http://localhost:6601");
  assert.equal(localStoreUrl("tauri://localhost"), "http://127.0.0.1:6601");
  assert.equal(localStoreUrl("null"), "http://127.0.0.1:6601");
  assert.equal(localStoreUrl("https://evil.test"), "http://127.0.0.1:6601");
});
