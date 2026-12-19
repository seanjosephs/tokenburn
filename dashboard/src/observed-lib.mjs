// Tokenburn — the "Also reported" readout, pure logic.
//
// A source sends more than a reader maps: Claude's per-model weekly slots,
// Codex's plan type and spend-control flag, the Partner 5-hour bucket beside
// the weekly one. The helper keeps all of it in source_observations
// (migration 63). This turns those rows into something a person can read and
// act on: Track makes a number a dial or a rail figure, Ignore puts it away.
//
// Same split as ultra-lib.mjs: app.js renders, this decides. Nothing here
// touches the DOM, React or the network.
import { displayToolName } from "./derive.js";
import { agoText } from "./compact-lib.mjs";

const TRACKABLE = new Set(["window", "balance", "count"]);
const FACT_KINDS = new Set(["plan", "renewal", "price"]);
// Numbers first: they are what Track is for.
const KIND_ORDER = ["window", "balance", "count", "reset_time", "expiry", "flag", "text"];

/**
 * The observations that belong to a set of tools, named the way a Settings
 * row or an Ultra dial names them. An observation reaches a tool by the tool's
 * catalog slug, or by the tool's own id for a tool with no catalog row.
 * @param {Array|null} observations  source_observations rows
 * @param {string[]} toolNames       names as shown (displayToolName applied or not)
 * @param {Array} tools              tools rows ({ id, name })
 * @param {object} slugByToolId      { [toolId]: catalogSlug }
 */
export function observedForTools(observations, toolNames, tools, slugByToolId) {
  if (!Array.isArray(observations) || !observations.length) return [];
  const names = new Set(toolNames || []);
  const mine = (tools || []).filter((t) => names.has(t.name) || names.has(displayToolName(t.name)));
  const ids = new Set(mine.map((t) => t.id));
  const slugs = new Set(mine.map((t) => slugByToolId?.[t.id]).filter(Boolean));
  return observations.filter((o) => (o.tool_id && ids.has(o.tool_id)) || (o.tool_slug && slugs.has(o.tool_slug)));
}

const num = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const money = (n, currency) => (currency === "USD"
  ? `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  : `${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`);
const amount = (v) => (v.currency ? money(v.amount, v.currency) : num(v.amount));
const dayText = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** One observation's value as a short plain phrase. */
export function observedValueText(o) {
  const v = o?.value || {};
  switch (o?.kind) {
    case "window":
      return `${num(v.percent)}% used${v.resets_at ? ` · resets ${dayText(v.resets_at)}` : ""}`;
    case "balance":
      if (v.role === "limit") return `limit ${amount(v)}`;
      if (v.role === "used") return `${amount(v)} used`;
      if (v.role === "remaining") return `${amount(v)} left`;
      return amount(v);
    case "count":
      if (v.role === "used") return `${num(v.amount)} used`;
      if (v.role === "limit") return `limit ${num(v.amount)}`;
      return v.role === "remaining" ? `${num(v.amount)} available` : num(v.amount);
    case "price": return amount(v);
    case "flag": return v.on ? "yes" : "no";
    case "plan": return String(v.text ?? "");
    case "text": return String(v.text ?? "").replace(/_/g, " ");
    case "reset_time":
    case "expiry":
    case "renewal":
      return v.at ? dayText(v.at) : "";
    default: return "nothing reported";
  }
}

/** Can this be turned into a reading? A ceiling is not one, and a tracked row already is. */
export function canTrack(o) {
  if (!o || o.status === "tracked" || !TRACKABLE.has(o.kind)) return false;
  return o.value?.role !== "limit";
}

/**
 * What the account itself states about the plan: facts to read against what
 * the row says, never written on their own.
 */
export function accountSays(observations) {
  const out = [];
  for (const o of observations || []) {
    if (o.status === "ignored" || !FACT_KINDS.has(o.kind)) continue;
    const value = observedValueText(o);
    if (!value) continue;
    const text = o.kind === "plan" ? `Your account says the plan is ${value}.`
      : o.kind === "renewal" ? `Your account says it renews ${value}.`
        : `Your account says the price is ${value}.`;
    out.push({ id: o.id, kind: o.kind, value, text });
  }
  const order = ["plan", "renewal", "price"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

const row = (o, nowMs) => ({
  id: o.id,
  kind: o.kind,
  title: o.label,
  valueText: observedValueText(o),
  seenText: agoText(o.last_seen_at, nowMs),
  sourceText: o.source,
  canTrack: canTrack(o),
  bucketId: o.bucket_id ?? null,
});

/**
 * The readout for one tool (or one Settings row's tools).
 * found: offered, numbers first. tracked: already a reading. ignored: put
 * away, can be brought back. Empty slots are counted and named in one line
 * rather than listed. Plan, renewal and price go to `facts`.
 */
export function observedModel(observations, nowMs) {
  const list = Array.isArray(observations) ? observations : [];
  const rank = (o) => { const i = KIND_ORDER.indexOf(o.kind); return i < 0 ? KIND_ORDER.length : i; };
  const sorted = [...list].sort((a, b) => rank(a) - rank(b) || String(a.label).localeCompare(String(b.label)));
  const listed = sorted.filter((o) => o.kind !== "empty" && !FACT_KINDS.has(o.kind));
  const found = listed.filter((o) => o.status === "found").map((o) => row(o, nowMs));
  const tracked = sorted.filter((o) => o.status === "tracked").map((o) => row(o, nowMs));
  const ignored = sorted.filter((o) => o.status === "ignored").map((o) => row(o, nowMs));
  const empties = sorted.filter((o) => o.kind === "empty" && o.status === "found");
  const facts = accountSays(list);
  const emptyText = empties.length
    ? `${empties.length} more ${empties.length === 1 ? "field is" : "fields are"} sent empty: ${empties.map((o) => o.label).join(", ")}.`
    : null;
  return {
    found, tracked, ignored, facts,
    emptyCount: empties.length,
    emptyText,
    count: found.length,
    any: found.length + tracked.length + ignored.length + empties.length + facts.length > 0,
  };
}
