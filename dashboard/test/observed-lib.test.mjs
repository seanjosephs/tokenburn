// observed-lib.mjs: the "Also reported" readout. What a source sent that no
// reader maps, as rows a person can read, track or ignore.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  observedForTools, observedModel, observedValueText, accountSays, canTrack,
} from "../src/observed-lib.mjs";

const NOW = new Date(2026, 8, 19, 10, 0, 0).getTime();
const at = (d, h = 8, mi = 0) => new Date(2026, 8, d, h, mi, 0).toISOString();
const obs = (o) => ({
  id: o.path, tool_slug: "claude-code", tool_id: null, source: "claude get_usage",
  status: "found", bucket_id: null, label: o.path, first_seen_at: at(18), last_seen_at: at(19, 9, 55),
  value: {}, ...o,
});

const TOOLS = [
  { id: "t-claude", name: "Claude Code", catalog_id: "c1" },
  { id: "t-codex", name: "Codex", catalog_id: "c2" },
  { id: "t-own", name: "My own tool", catalog_id: null },
];
const SLUGS = { "t-claude": "claude-code", "t-codex": "chatgpt" };

test("observations reach a tool by its catalog slug or by its own id", () => {
  const all = [
    obs({ path: "a" }),
    obs({ path: "b", tool_slug: "chatgpt" }),
    obs({ path: "c", tool_slug: null, tool_id: "t-own", source: "page: example.com" }),
    obs({ path: "d", tool_slug: "antigravity" }),
  ];
  assert.deepEqual(observedForTools(all, ["Claude Code"], TOOLS, SLUGS).map((o) => o.path), ["a"]);
  // Ultra and Settings show Codex under the name ChatGPT.
  assert.deepEqual(observedForTools(all, ["ChatGPT"], TOOLS, SLUGS).map((o) => o.path), ["b"]);
  assert.deepEqual(observedForTools(all, ["My own tool"], TOOLS, SLUGS).map((o) => o.path), ["c"]);
  assert.deepEqual(observedForTools(all, ["Claude Code", "My own tool"], TOOLS, SLUGS).map((o) => o.path), ["a", "c"]);
  assert.deepEqual(observedForTools(null, ["Claude Code"], TOOLS, SLUGS), []);
  assert.deepEqual(observedForTools(all, ["Nothing"], TOOLS, SLUGS), []);
});

test("each kind reads as a plain value", () => {
  const resets = at(25, 3, 0);
  const day = new Date(resets).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" });
  assert.equal(observedValueText(obs({ kind: "window", value: { percent: 71 } }), NOW), "71% used");
  assert.equal(observedValueText(obs({ kind: "window", value: { percent: 71, resets_at: resets } }), NOW), `71% used · resets ${day}`);
  assert.equal(observedValueText(obs({ kind: "balance", value: { amount: 310, role: "remaining" } }), NOW), "310 left");
  assert.equal(observedValueText(obs({ kind: "balance", value: { amount: 500, role: "used", currency: "USD" } }), NOW), "$500.00 used");
  assert.equal(observedValueText(obs({ kind: "balance", value: { amount: 12.5, role: "remaining", currency: "EUR" } }), NOW), "12.50 EUR left");
  assert.equal(observedValueText(obs({ kind: "balance", value: { amount: 100000, role: "limit" } }), NOW), "limit 100,000");
  assert.equal(observedValueText(obs({ kind: "balance", value: { amount: 7, role: null } }), NOW), "7");
  assert.equal(observedValueText(obs({ kind: "count", value: { amount: 2, role: "remaining" } }), NOW), "2 available");
  assert.equal(observedValueText(obs({ kind: "count", value: { amount: 3, role: "used" } }), NOW), "3 used");
  assert.equal(observedValueText(obs({ kind: "flag", value: { on: true } }), NOW), "yes");
  assert.equal(observedValueText(obs({ kind: "flag", value: { on: false } }), NOW), "no");
  assert.equal(observedValueText(obs({ kind: "plan", value: { text: "pro" } }), NOW), "pro");
  assert.equal(observedValueText(obs({ kind: "text", value: { text: "out_of_credits" } }), NOW), "out of credits");
  assert.equal(observedValueText(obs({ kind: "price", value: { amount: 20, currency: "USD" } }), NOW), "$20.00");
  assert.equal(observedValueText(obs({ kind: "expiry", value: { at: resets } }), NOW), day);
  assert.equal(observedValueText(obs({ kind: "empty", value: {} }), NOW), "nothing reported");
});

test("only a number can be tracked, and a ceiling is not a reading", () => {
  assert.equal(canTrack(obs({ kind: "window", value: { percent: 1 } })), true);
  assert.equal(canTrack(obs({ kind: "balance", value: { amount: 1, role: "remaining" } })), true);
  assert.equal(canTrack(obs({ kind: "count", value: { amount: 1, role: null } })), true);
  assert.equal(canTrack(obs({ kind: "balance", value: { amount: 1, role: "limit" } })), false);
  assert.equal(canTrack(obs({ kind: "plan", value: { text: "pro" } })), false);
  assert.equal(canTrack(obs({ kind: "empty" })), false);
  assert.equal(canTrack(obs({ kind: "window", value: { percent: 1 }, status: "tracked", bucket_id: "b" })), false);
});

test("the model: numbers first, empty slots counted not listed, tracked and ignored kept apart", () => {
  const m = observedModel([
    obs({ path: "seven_day_opus", label: "seven day opus", kind: "empty" }),
    obs({ path: "seven_day_sonnet", label: "seven day sonnet", kind: "empty" }),
    obs({ path: "extra_usage.is_enabled", label: "extra usage: is enabled", kind: "flag", value: { on: false } }),
    obs({ path: "nimbus_quill", label: "nimbus quill", kind: "window", value: { percent: 0 } }),
    obs({ path: "x", label: "x pool", kind: "window", value: { percent: 5 }, status: "tracked", bucket_id: "b1" }),
    obs({ path: "y", label: "y flag", kind: "flag", value: { on: true }, status: "ignored" }),
  ], NOW);
  assert.deepEqual(m.found.map((r) => r.title), ["nimbus quill", "extra usage: is enabled"]);
  assert.equal(m.found[0].valueText, "0% used");
  assert.equal(m.found[0].canTrack, true);
  assert.equal(m.found[0].seenText, "5m ago");
  assert.equal(m.found[0].sourceText, "claude get_usage");
  assert.equal(m.found[1].canTrack, false);
  assert.deepEqual(m.tracked.map((r) => r.title), ["x pool"]);
  assert.deepEqual(m.ignored.map((r) => r.title), ["y flag"]);
  assert.equal(m.emptyCount, 2);
  assert.equal(m.emptyText, "2 more fields are sent empty: seven day opus, seven day sonnet.");
  assert.equal(m.count, 2);
  assert.equal(m.any, true);
});

test("nothing found is nothing to show", () => {
  const m = observedModel([], NOW);
  assert.equal(m.any, false);
  assert.equal(m.count, 0);
  assert.equal(m.emptyText, null);
  assert.equal(observedModel(null, NOW).any, false);
});

test("one empty field reads in the singular", () => {
  const m = observedModel([obs({ path: "a", label: "second window", kind: "empty" })], NOW);
  assert.equal(m.emptyText, "1 more field is sent empty: second window.");
  assert.equal(m.any, true);
});

test("your account says: plan, renewal and price are facts, shown apart from numbers", () => {
  const renew = at(28, 0, 0);
  const day = new Date(renew).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const facts = accountSays([
    obs({ path: "rateLimits.planType", label: "rate limits: plan type", kind: "plan", value: { text: "pro" } }),
    obs({ path: "sub.next_billing_date", label: "sub: next billing date", kind: "renewal", value: { at: renew } }),
    obs({ path: "sub.price", label: "sub: price", kind: "price", value: { amount: 20, currency: "USD" } }),
    obs({ path: "n", kind: "window", value: { percent: 3 } }),
    obs({ path: "ig", kind: "plan", value: { text: "x" }, status: "ignored" }),
  ], NOW);
  assert.deepEqual(facts.map((f) => f.text), [
    "Your account says the plan is pro.",
    `Your account says it renews ${day}.`,
    "Your account says the price is $20.00.",
  ]);
  // Facts are not repeated in the numbered list.
  const m = observedModel([
    obs({ path: "rateLimits.planType", label: "rate limits: plan type", kind: "plan", value: { text: "pro" } }),
    obs({ path: "n", label: "n", kind: "window", value: { percent: 3 } }),
  ], NOW);
  assert.deepEqual(m.found.map((r) => r.title), ["n"]);
  assert.equal(m.facts.length, 1);
});

test("no sentence here judges the person or uses a long dash", () => {
  const m = observedModel([
    obs({ path: "a", label: "a", kind: "empty" }),
    obs({ path: "b", label: "b", kind: "plan", value: { text: "pro" } }),
    obs({ path: "c", label: "c", kind: "window", value: { percent: 3 } }),
  ], NOW);
  const text = JSON.stringify(m);
  assert.ok(!text.includes("\u2014"));
  assert.ok(!/\b(you should|you forgot|you have not|you haven't|missing|failed)\b/i.test(text));
});
