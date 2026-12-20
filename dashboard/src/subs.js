// Subscriptions data layer (TT-041 step 4 / TT-043)
// =============================================================================
// Migrations 21–23 built `subscriptions` + `subscription_tools` and left them
// INERT: the dashboard still reads cost from tool_settings.monthly_cost merged
// with the browser's `tokentool.subCost`. This module is the bridge that makes
// the tables real, and it is deliberately pure — no store client, no
// localStorage, no DOM — so the part that can silently corrupt Sean's cost data
// (the key mapping) is testable without a browser.
//
// IDENTITY (TT-058, Sean 2026-09-15): the client and the server now share one
// key. subscriptionsOf() groups rollups by "subscription:<id>" whenever
// indexSubscriptions() links the rollup's tool to a `subscriptions` row, so
// Gemini and Google Flow are ONE Google row on both sides and a plan rename
// changes subscriptions.label, never the key. A rollup with no server link
// (table unavailable, tool never onboarded) keeps the pre-TT-058 text key,
// `${provider}·${plan}`, exported here as legacySubscriptionKey so the re-key
// effect in app.js can migrate records written against it.
//
// The mapping still goes through TOOL NAMES, never through key text: that is
// how the fallback rows resolve, and how a shared charge is confirmed to be
// one server row rather than two.

import { planTier } from "./catalog.js";

// The localStorage store the Value tab has been writing (app.js SUBCOST_KEY).
// A value is `{ planId, price, priceYr, cadence, metered, label, startDate,
// credits, creditCost }`; very old entries are a bare number.
import { defaultPlanName } from "./catalog.js";
// The fallback text key lives in derive.js (it needs subscriptionPlan); this
// module is where callers that speak about local records expect to find it.
export { legacySubscriptionKey } from "./derive.js";

export const SUBCOST_KEY = "tokentool.subCost";

// Fields the `subscriptions` table has no column for. They are NOT dropped
// silently — planImport() reports them as `carried`, so a later step (credit
// grants) can pick them up rather than discovering they were lost.
export const NON_SUBSCRIPTION_FIELDS = ["credits", "creditCost", "metered"];

// -----------------------------------------------------------------------------
// Normalisation
// -----------------------------------------------------------------------------
// Accepts the bare-number legacy shape and the object shape, and returns the
// object shape. Mirrors readSubCosts() in app.js so both agree on what old data
// means; it does NOT apply the OpenAI legacy-key aliasing, which is a key-level
// concern handled by the caller.
export function normalizeConf(conf) {
  if (conf == null) return {};
  if (typeof conf === "number") return { price: conf };
  if (typeof conf === "string") return conf.trim() === "" ? {} : { price: Number(conf) };
  if (typeof conf !== "object") return {};
  return { ...conf };
}

// "" and "  " mean "cleared", not zero. Number("") === 0 is the bug this exists
// to prevent: a blank price field must not assert that a paid plan is free.
export function numOrNull(v) {
  if (v == null) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

// A `date` column wants YYYY-MM-DD or null. The date input already produces
// that, but a hand-edited store can hold anything.
export function dateOrNull(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return isFinite(t) ? s : null;
}

export function localDateISO(value = new Date(), timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  if (!isFinite(date.getTime())) return null;
  if (timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function normalizeSettingsNotes(value, legacyDate = localDateISO()) {
  const fallbackDate = dateOrNull(legacyDate) ?? localDateISO();
  if (typeof value === "string") {
    const text = value.trim();
    return text ? [{ date: fallbackDate, text }] : [];
  }
  if (!Array.isArray(value)) return [];
  return value
    .map((note, index) => ({
      date: dateOrNull(note?.date) ?? fallbackDate,
      text: String(note?.text ?? "").trim(),
      index,
    }))
    .filter((note) => note.text)
    .sort((a, b) => b.date.localeCompare(a.date) || a.index - b.index)
    .map(({ date, text }) => ({ date, text }));
}

export function appendSettingsNote(value, text, date = localDateISO()) {
  const nextText = String(text ?? "").trim();
  if (!nextText) return value;
  return normalizeSettingsNotes([
    { date: dateOrNull(date) ?? localDateISO(), text: nextText },
    ...normalizeSettingsNotes(value, date),
  ], date);
}

export function migrateSettingsNoteHistories(record, sourceKeys, stableKey, legacyDate = localDateISO()) {
  const source = record && typeof record === "object" ? record : {};
  if (!stableKey) return source;
  const priorKeys = [...new Set(sourceKeys || [])].filter((key) =>
    key && key !== stableKey && Object.prototype.hasOwnProperty.call(source, key));
  const hasStableHistory = Object.prototype.hasOwnProperty.call(source, stableKey);
  if (!hasStableHistory && !priorKeys.length) return source;
  const merged = normalizeSettingsNotes([
    ...normalizeSettingsNotes(source[stableKey], legacyDate),
    ...priorKeys.flatMap((key) => normalizeSettingsNotes(source[key], legacyDate)),
  ], legacyDate);
  if (!priorKeys.length && Array.isArray(source[stableKey])
      && JSON.stringify(source[stableKey]) === JSON.stringify(merged)) return source;
  const next = { ...source, [stableKey]: merged };
  for (const key of priorKeys) delete next[key];
  return next;
}

export function migrateSettingsNoteDrafts(record, sourceKeys, stableKey) {
  const source = record && typeof record === "object" ? record : {};
  if (!stableKey) return source;
  const priorKeys = [...new Set(sourceKeys || [])].filter((key) =>
    key && key !== stableKey && Object.prototype.hasOwnProperty.call(source, key));
  if (!priorKeys.length) return source;
  const values = [source[stableKey], ...priorKeys.map((key) => source[key])]
    .filter((value) => String(value ?? "").trim())
    .map(String)
    .filter((value, index, all) => all.indexOf(value) === index);
  const next = { ...source, [stableKey]: values.join("\n") };
  for (const key of priorKeys) delete next[key];
  return next;
}

export function validateCreditEntry(entry) {
  const costText = String(entry?.cost ?? "").trim();
  const valueText = String(entry?.value ?? "").trim();
  const errors = {};
  const cost = Number(costText);
  const creditValue = valueText === "" ? null : Number(valueText);
  if (costText === "" || !isFinite(cost) || cost <= 0) errors.cost = "Cost is required.";
  if (valueText !== "" && (!isFinite(creditValue) || creditValue <= 0)) errors.value = "Value must be greater than zero.";
  const date = dateOrNull(entry?.date);
  if (!date) errors.date = "Choose a date.";
  if (Object.keys(errors).length) return { valid: false, errors };
  return { valid: true, value: { cost, creditValue, date }, errors: {} };
}

export function creditGrantInsertPayload({ bucketId, subscriptionId = null, cost, creditValue = null, unit, date }) {
  const cash = Number(cost);
  const value = creditValue == null ? null : Number(creditValue);
  const costOnly = value == null;
  return {
    bucket_id: bucketId,
    subscription_id: subscriptionId,
    origin: "purchase",
    granted_on: date,
    amount: costOnly ? cash : value,
    unit: costOnly ? "usd" : unit,
    cost: cash,
    notes: costOnly
      ? "credit value not recorded"
      : value > cash ? "discounted credit purchase" : null,
  };
}

export function settingsWorkspaceLayout({ hasCredits = false, creditOnly = false } = {}) {
  return {
    variant: hasCredits ? "plan-credits-timeline-notes" : "plan-timeline-notes",
    columns: hasCredits ? ["plan-credits", "timeline", "notes"] : ["plan", "timeline", "notes"],
    activityMetric: creditOnly ? "balance-runway" : "days-used",
  };
}

export function toggleSettingsAdjustment(currentKey, localKey) {
  return currentKey === localKey ? null : localKey;
}

export function openSettingsWorkspace({
  localKey, listRef, scrollRef, setPlanEditKey, setOpenKey, requestFrame,
}) {
  scrollRef.current = listRef.current?.scrollTop || 0;
  setPlanEditKey(null);
  setOpenKey(localKey);
  requestFrame(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  });
}

export function closeSettingsWorkspace({
  listRef, scrollRef, setPlanEditKey, setOpenKey, requestFrame,
}) {
  setPlanEditKey(null);
  setOpenKey(null);
  requestFrame(() => {
    if (listRef.current) listRef.current.scrollTop = scrollRef.current;
  });
}

export function settingsMoney(value) {
  if (value == null || !isFinite(Number(value))) return "—";
  return `$${Number(value).toFixed(2)}`;
}

// Same as settingsMoney but drops a trailing ".00" — the tight, single-line
// spots (the resting row's cost zone, the Timeline's plan rows), where a
// round-dollar plan reads cleaner as "$200" than "$200.00". Left out of
// settingsMoney itself so copy that reads like real accounting text
// ("recorded $X.XX paid") keeps its cents unconditionally.
export function settingsMoneyWhole(value) {
  return settingsMoney(value).replace(/\.00$/, "");
}

export function settingsRenewalLabel(date) {
  if (!(date instanceof Date) || !isFinite(date.getTime())) return null;
  return `renews ${date.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

export function settingsRenewalLines(label) {
  const [first = "", ...rest] = String(label ?? "").trim().split(/\s+/);
  return [first, rest.join(" ")];
}

export function settingsRunwayLines(days) {
  if (days == null || !isFinite(Number(days))) return [];
  const rounded = Math.round(Number(days));
  const amount = Number(days) < 1 ? "under a day" : `${rounded} day${rounded === 1 ? "" : "s"}`;
  return [`≈ ${amount} at`, "your pace"];
}

export function subscriptionDisplayConf(serverConf, localConf, { staged = false, extraFields = [] } = {}) {
  const server = normalizeConf(serverConf);
  const local = normalizeConf(localConf);
  if (staged) return { ...server, ...local };
  const extras = {};
  for (const field of extraFields) if (local[field] != null) extras[field] = local[field];
  return { ...server, ...extras };
}

export function unifiedSubscriptionTimeline({ periods = [], grants = [], money = [] } = {}) {
  const rows = [
    ...periods.map((p) => ({
      key: `p:${p.id}`, tag: "PLAN", date: p.started_on,
      label: p.label, amount: p.price, cadence: p.cadence,
      endedOn: p.ended_on ?? null, current: p.ended_on == null,
    })),
    ...grants.map((g) => ({
      key: `g:${g.id}`, tag: g.unit === "usd" ? "MONEY" : "CREDIT",
      date: g.granted_on, amount: g.amount, unit: g.unit, cost: g.cost ?? null,
      origin: g.origin,
    })),
    ...money.map((m) => ({
      key: `m:${m.id}`,
      tag: m.add && m.add !== "money" ? "CREDIT" : "MONEY",
      date: m.date ?? m.occurredAt,
      amount: m.add && m.add !== "money" ? (Number(m.qty) || null) : null,
      unit: m.add && m.add !== "money" ? m.add : null,
      cost: Number(m.paidUSD ?? m.amountUSD) || 0,
    })),
  ];
  return rows.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.key.localeCompare(a.key));
}

export function subscriptionPlanChangeArgs(subscriptionId, conf, intent, catalogDate = null) {
  const patch = subscriptionPatchFromConf(conf, { catalogAsOf: conf?.catalogAsOf ?? catalogDate });
  return {
    p_subscription_id: subscriptionId,
    p_label: String(conf?.label || "").trim(),
    p_catalog_plan_id: conf?.planId || null,
    p_catalog_as_of: patch.catalog_as_of ?? null,
    p_cadence: patch.cadence,
    p_price: patch.price,
    p_billing_anchor: patch.billing_anchor ?? null,
    p_edit_intent: intent === "correction" ? "correction" : "change",
  };
}

// tool_id(s) with no server subscription yet -> attach_subscription_to_tools'
// RPC args. Mirrors subscriptionPlanChangeArgs' shape for its closest sibling
// RPC, reusing the same subscriptionPatchFromConf pure helper rather than
// inventing a new arg-shaping path. Does NOT invent a label fallback — like
// subscriptionPlanChangeArgs, it only ever reads conf.label; any fallback
// chain (or the decision to skip the call on an empty label) belongs to the
// caller, not here.
export function attachSubscriptionArgs(toolIds, conf, catalogDate = null) {
  const patch = subscriptionPatchFromConf(conf, { catalogAsOf: conf?.catalogAsOf ?? catalogDate });
  return {
    p_tool_ids: toolIds,
    p_plan_label: String(conf?.label || "").trim(),
    p_cadence: patch.cadence,
    p_price: patch.price,
    p_plan_catalog_id: conf?.planId || null,
    p_catalog_as_of: patch.catalog_as_of ?? null,
    p_billing_anchor: patch.billing_anchor ?? null,
  };
}

export function completeSubscriptionDraft(server, draft) {
  return { ...confFromSubscription(server), ...normalizeConf(draft) };
}

function purchaseMatchKey(date, cost) {
  const n = Number(cost);
  if (!date || !isFinite(n)) return null;
  return `${String(date).slice(0, 10)}|${n.toFixed(2)}`;
}

export function ledgerEntriesNotBackedByGrants(entries = [], grants = []) {
  const imported = new Map();
  for (const grant of grants || []) {
    if (grant?.origin !== "purchase" || !/tokentool\.ledger/i.test(String(grant?.notes || ""))) continue;
    const key = purchaseMatchKey(
      grant.granted_on,
      grant.cost ?? (grant.unit === "usd" ? grant.amount : null),
    );
    if (key) imported.set(key, (imported.get(key) || 0) + 1);
  }
  return (entries || []).filter((entry) => {
    if (entry?.add && entry.add !== "money") return true;
    const key = purchaseMatchKey(entry?.date ?? entry?.occurredAt, entry?.paidUSD ?? entry?.amountUSD);
    const count = key ? imported.get(key) || 0 : 0;
    if (!count) return true;
    if (count === 1) imported.delete(key);
    else imported.set(key, count - 1);
    return false;
  });
}

export function subscriptionStorageKey(clientSub, serverSub, tools = []) {
  const idByName = new Map((tools || []).map((tool) => [tool.name, tool.id]));
  const toolIds = (clientSub?.tools || []).map((name) => idByName.get(name)).filter(Boolean).sort();
  if (serverSub?.id && toolIds.length) return `subscription:${serverSub.id}:tools:${toolIds.join("+")}`;
  if (serverSub?.id) return `subscription:${serverSub.id}`;
  if (toolIds.length) return `tools:${toolIds.join("+")}`;
  return clientSub?.key ?? null;
}

export function rekeyLocalRecord(record, displayKey, stableKey) {
  const source = record && typeof record === "object" ? record : {};
  if (!displayKey || !stableKey || displayKey === stableKey || !(displayKey in source)) return source;
  const next = { ...source };
  if (!(stableKey in next)) next[stableKey] = next[displayKey];
  delete next[displayKey];
  return next;
}

// The ledger variant of rekeyLocalRecord: entries CONCATENATE instead of the
// first source winning, because a shared charge's row inherits more than one
// history (TT-058: Flow's old row and Gemini's old row both become the Google
// row). `sources` is [{ key, tool }]; an entry that does not yet say which
// tool it was logged against is stamped with its source's tool on the way
// over, so Flow's credits never read as Gemini's. Entries dedupe by id.
export function mergeLocalLedger(record, sources, stableKey) {
  const source = record && typeof record === "object" ? record : {};
  if (!stableKey) return source;
  const froms = (sources || []).filter((x) => x?.key && x.key !== stableKey
    && Object.prototype.hasOwnProperty.call(source, x.key));
  if (!froms.length) return source;
  const seen = new Set();
  const merged = [];
  const push = (entry, tool) => {
    if (!entry || typeof entry !== "object") return;
    if (entry.id != null) { if (seen.has(entry.id)) return; seen.add(entry.id); }
    merged.push(tool && !entry.tool ? { ...entry, tool } : entry);
  };
  for (const e of Array.isArray(source[stableKey]) ? source[stableKey] : []) push(e, null);
  for (const { key, tool } of froms) for (const e of Array.isArray(source[key]) ? source[key] : []) push(e, tool || null);
  const next = { ...source, [stableKey]: merged };
  for (const { key } of froms) delete next[key];
  return next;
}

export function rekeyLocalOrder(order, displayKey, stableKey) {
  if (!Array.isArray(order) || !displayKey || !stableKey || displayKey === stableKey) return order;
  return order.map((key) => key === displayKey ? stableKey : key)
    .filter((key, index, all) => all.indexOf(key) === index);
}

// -----------------------------------------------------------------------------
// conf <-> row
// -----------------------------------------------------------------------------
// Client conf -> the subset of `subscriptions` columns it can speak for.
// Deliberately partial: it never emits `label` or `provider` (identity, owned by
// the row) and never emits `id` or `user_id`.
//
// cadence 'annual' puts the yearly figure in `price`, because the column means
// "what is ACTUALLY charged per period" and the period is then a year. Anything
// that displays a monthly figure divides by 12, exactly as derive.js already
// does for conf.priceYr.
export function subscriptionPatchFromConf(conf, { catalogAsOf = null } = {}) {
  const c = normalizeConf(conf);
  const cadence = c.cadence === "annual" ? "annual" : c.cadence === "none" ? "none" : "monthly";
  const price = cadence === "none" ? null : (cadence === "annual" ? numOrNull(c.priceYr) : numOrNull(c.price));
  const patch = { cadence, price };

  // Only claim a catalog id when there is one. Writing null would erase an id
  // the Settings picker set earlier from a conf that predates the field.
  if (c.planId) {
    patch.catalog_plan_id = c.planId;
    if (catalogAsOf) patch.catalog_as_of = catalogAsOf;
  }

  // The "starting" date field the editor has been collecting all along IS the
  // billing anchor — the thing State reports as missing everywhere and step 5's
  // renewal reviews are blocked on. The constraint from migration 21 forbids an
  // anchor on a prepaid wallet (cadence 'none'), so none is omitted there.
  if (cadence !== "none") {
    const anchor = dateOrNull(c.startDate);
    if (anchor) patch.billing_anchor = anchor;
  }

  return patch;
}

// DB row -> client conf, so the editor can render a row it did not write.
// The inverse is lossy by design: credits/creditCost/metered live nowhere in
// `subscriptions`, so a round-trip through the server drops them unless the
// caller merges them back from the local store.
export function confFromSubscription(sub) {
  if (!sub) return {};
  const cadence = sub.cadence === "annual" ? "annual" : sub.cadence === "none" ? "none" : "monthly";
  const conf = { cadence };
  if (cadence === "annual") conf.priceYr = sub.price ?? null;
  else if (cadence === "monthly") conf.price = sub.price ?? null;
  else conf.price = null;
  if (sub.catalog_plan_id) conf.planId = sub.catalog_plan_id;
  if (sub.catalog_as_of) conf.catalogAsOf = sub.catalog_as_of;
  if (cadence !== "none" && sub.billing_anchor) conf.startDate = sub.billing_anchor;
  if (sub.label) conf.label = sub.label;
  return conf;
}

// -----------------------------------------------------------------------------
// Mapping client rows -> server rows
// -----------------------------------------------------------------------------
// Index server state by tool name, which is the identity both models share.
//   dbSubs   rows from `subscriptions`
//   subTools rows from `subscription_tools` ({subscription_id, tool_id, is_primary})
//   tools    rows from `tools` ({id, name})
export function indexSubscriptions(dbSubs = [], subTools = [], tools = []) {
  const nameById = new Map((tools || []).map((t) => [t.id, t.name]));
  const toolIdByName = new Map((tools || []).map((t) => [t.name, t.id]));   // complement of nameById
  const byId = new Map((dbSubs || []).map((s) => [s.id, s]));
  const byToolName = new Map();
  // primaryToolById: subscription id -> the tools.name flagged is_primary, so
  // a shared charge's row can put its fronting tool first (TT-058).
  const primaryToolById = new Map();
  for (const link of subTools || []) {
    const name = nameById.get(link.tool_id);
    const sub = byId.get(link.subscription_id);
    if (name && sub) byToolName.set(name, sub);
    if (name && sub && link.is_primary) primaryToolById.set(sub.id, name);
  }
  return { byId, byToolName, toolIdByName, primaryToolById };
}

// Resolve one client subscription row (from subscriptionsOf) to its server row.
//
// Returns { sub, status }:
//   'matched'   every tool that resolves points at the same server row
//   'unmatched' no tool resolves — the server has no row for this charge yet
//   'split'     tools disagree, which would mean the two models genuinely
//               diverged. Never silently pick one; the caller must surface it.
export function resolveSubscription(clientSub, index) {
  const hits = [];
  for (const name of clientSub?.tools || []) {
    const sub = index.byToolName.get(name);
    if (sub) hits.push(sub);
  }
  if (!hits.length) return { sub: null, status: "unmatched" };
  const ids = new Set(hits.map((s) => s.id));
  if (ids.size > 1) return { sub: null, status: "split", candidates: [...ids] };
  return { sub: hits[0], status: "matched" };
}

// tool_id(s) behind one client subscription row's `.tools` names — the id-side
// mirror of what resolveSubscription already does through those same names.
// Used only when resolveSubscription's status is 'unmatched': there is no
// server subscription row to read ids from, so they come from tools directly.
export function toolIdsForClientSub(clientSub, index) {
  const ids = [];
  for (const name of clientSub?.tools || []) {
    const id = index?.toolIdByName?.get(name);
    if (id) ids.push(id);
  }
  return ids;
}

// -----------------------------------------------------------------------------
// The localStorage import (TT-043)
// -----------------------------------------------------------------------------
// Pure planner. It decides and explains; it never writes. The caller runs it,
// shows the plan, and only then applies it — which is what makes it safe to run
// in an origin whose contents nobody has seen yet (the Tauri app and a browser
// at localhost do NOT share localStorage, so there may be two divergent copies).
//
// Local wins on conflict: these are Sean's own edits, and the server baseline was
// only ever a backfill of tool_settings. But every overwrite is reported with
// both values so a surprise is visible before it is committed, never after.
export function planImport(subCosts, clientSubs, index, { catalogAsOf = null } = {}) {
  const writes = [];
  const skipped = [];
  const conflicts = [];
  const carried = [];

  for (const clientSub of clientSubs || []) {
    const key = clientSub.key;
    const raw = subCosts?.[key];
    if (raw === undefined) continue;                       // nothing stored locally
    const conf = normalizeConf(raw);
    if (!Object.keys(conf).length) continue;               // stored but empty

    const { sub, status } = resolveSubscription(clientSub, index);
    if (status !== "matched") {
      skipped.push({ key, reason: status === "split"
        ? "its tools map to different server subscriptions. Resolve by hand."
        : "no server subscription covers these tools yet", status, tools: clientSub.tools });
      continue;
    }

    const patch = subscriptionPatchFromConf(conf, { catalogAsOf });

    // Report anything the local store holds that `subscriptions` cannot express,
    // so it is visibly deferred rather than quietly lost.
    const extras = NON_SUBSCRIPTION_FIELDS.filter((f) => conf[f] != null && conf[f] !== "");
    if (extras.length) carried.push({ key, subscriptionId: sub.id,
      fields: Object.fromEntries(extras.map((f) => [f, conf[f]])) });

    // Only emit columns that actually change, so a re-run is a no-op and the
    // updated_at trigger does not fire on rows nobody touched.
    const changes = {};
    for (const [col, val] of Object.entries(patch)) {
      const before = sub[col] ?? null;
      const after = val ?? null;
      const same = col === "price"
        ? numOrNull(before) === numOrNull(after)
        : String(before ?? "") === String(after ?? "");
      if (same) continue;
      changes[col] = after;
      if (before != null && after != null && col === "price") {
        conflicts.push({ key, subscriptionId: sub.id, column: col, server: before, local: after });
      }
    }
    if (!Object.keys(changes).length) continue;

    writes.push({ key, subscriptionId: sub.id, label: sub.label, changes });
  }

  return { writes, skipped, conflicts, carried };
}

// One-line human summary of a plan, for the confirm step in the UI.
export function describePlan(plan) {
  const n = (a) => (a ? a.length : 0);
  const bits = [`${n(plan?.writes)} to write`];
  if (n(plan?.conflicts)) bits.push(`${n(plan.conflicts)} overwriting a server value`);
  if (n(plan?.skipped)) bits.push(`${n(plan.skipped)} skipped`);
  if (n(plan?.carried)) bits.push(`${n(plan.carried)} field set deferred to credit grants`);
  return bits.join(" · ");
}

// -----------------------------------------------------------------------------
// Inline plan editing (TT-060)
// -----------------------------------------------------------------------------
// What the plan editor should SHOW.
//
// The local draft (`tokentool.subCost`) is absent on a fresh profile, so an
// editor read from it alone renders every field empty. Seeding from the server
// row and letting the draft override it shows what a save would actually write:
// what you see is what gets sent.
//
// cadence 'none' is carried through rather than coerced. confFromSubscription
// maps it to 'monthly' (it has no annual/monthly answer for a prepaid wallet),
// and seeding the editor from that would show a recurring charge on a wallet and
// convert it into one on the next save — the double-count migration 38's cost
// function exists to avoid, since a wallet's money already lives in credit_grants.
export function planEditorSeed(server, draft) {
  const local = normalizeConf(draft);
  if (!server) return { ...local, cadence: local.cadence === "annual" ? "annual" : local.cadence || "monthly" };
  const base = confFromSubscription(server);
  if (server.cadence === "none") base.cadence = "none";
  const seed = { ...base, ...local };
  // A prepaid wallet stays prepaid unless the draft deliberately says otherwise.
  if (server.cadence === "none" && local.cadence == null) seed.cadence = "none";
  return seed;
}

// What picking a catalog preset in the drawer's PLAN menu writes into the
// draft. The menu label is the whole price list ("Pro — $29/mo · $348/yr");
// copying it into NAME (as the picker did until TT-082) buried the real
// charge behind the catalog's own numbers. Onboarding already names a plan
// brand + tier through defaultPlanName; the picker now does the same.
//
// NAME is overwritten only when it is not Sean's own: empty, the previous
// preset's menu label (the old picker's residue, which also self-heals live
// rows like Agent Opus on their next pick), the name this helper generated
// last time, or the new preset's own menu label. Anything else was typed on
// purpose and stays.
//
// The cycle stays what the row has when the preset offers it: an annual row
// keeps annual with the preset's yearly price (the YR button's shape), and
// falls back to monthly only when the preset has no yearly price. The old
// picker forced monthly on every pick, which silently changed an annual
// row's cycle.
export function presetDraft(current, preset, provider, toolName, prevPreset = null) {
  const cur = current || {};
  const typed = String(cur.label ?? "").trim();
  const prevDefault = prevPreset ? defaultPlanName(provider, prevPreset, toolName) : "";
  const prevVendorDefault = prevPreset ? defaultPlanName(provider, prevPreset) : "";
  const prevTierDefault = prevPreset ? defaultPlanName(provider, prevPreset.label, toolName) : "";
  const prevVendorTierDefault = prevPreset ? defaultPlanName(provider, prevPreset.label) : "";
  const prevTierOnly = prevPreset ? planTier(prevPreset.label) : "";
  const prevBaseTier = prevTierOnly.replace(/\s+\d+[×x]?$/i, "").trim();
  const prevBaseDefault = prevBaseTier ? defaultPlanName(provider, prevBaseTier, toolName) : "";
  const prevBaseVendorDefault = prevBaseTier ? defaultPlanName(provider, prevBaseTier) : "";
  const nextTierDefault = preset ? defaultPlanName(provider, preset.label, toolName) : "";
  const nextVendorTierDefault = preset ? defaultPlanName(provider, preset.label) : "";
  const stale = new Set([
    "",
    String(prevPreset?.label ?? "").trim(),
    prevDefault,
    prevVendorDefault,
    prevTierDefault,
    prevVendorTierDefault,
    prevTierOnly,
    prevBaseDefault,
    prevBaseVendorDefault,
    String(preset?.label ?? "").trim(),
    nextTierDefault,
    nextVendorTierDefault,
    String(toolName ?? "").trim(),
    String(provider ?? "").trim(),
  ]);
  const isParentheticalPrevious = Boolean(
    prevPreset && prevPreset.id !== preset?.id && (
      (prevDefault && typed.startsWith(`${prevDefault} (`))
      || (prevVendorDefault && typed.startsWith(`${prevVendorDefault} (`))
      || (prevTierDefault && typed.startsWith(`${prevTierDefault} (`))
      || (prevVendorTierDefault && typed.startsWith(`${prevVendorTierDefault} (`))
      || (prevBaseDefault && typed.startsWith(`${prevBaseDefault} (`))
      || (prevBaseVendorDefault && typed.startsWith(`${prevBaseVendorDefault} (`))
      || (prevTierOnly && typed.startsWith(`${prevTierOnly} (`))
    ),
  );
  const label = (stale.has(typed) || isParentheticalPrevious)
    ? defaultPlanName(provider, preset, toolName)
    : typed;
  const annual = cur.cadence === "annual" && preset?.priceYr != null;
  const cycle = annual
    ? { cadence: "annual", priceYr: preset.priceYr, price: null }
    : { cadence: "monthly", price: preset?.price ?? null, priceYr: null };
  return { planId: preset.id, planIdx: null, metered: preset.metered, label, ...cycle };
}

// What the catalog Add form still needs before it can submit, in the words the
// form shows. An empty Last billed is not an answer: WebKit paints today's date
// into an empty date field, so the form looked filled while it saved no billing
// anchor and the new row read "renewal not set". The date is asked for the way
// "billed through" is: a real date, or "don't know" ticked on purpose. A
// prepaid tool has no billing date to ask for.
export function onboardDraftMissing(draft) {
  const d = draft || {};
  const missing = [];
  if (!String(d.planLabel ?? "").trim()) missing.push("a plan name");
  if (!d.managedVia) missing.push("who bills you");
  if (d.cadence !== "none" && !d.dontKnow && !d.lastBilled) missing.push("when it last charged you, or don't know");
  return missing;
}

// Whether the drawer shows a NAME field (Sean 2026-09-19: "the plan is the
// name"). A row on a catalog plan never shows one: the plan cell beside it
// already names the charge, for a single tool or a shared charge alike. Only a
// row with no catalog preset (a custom row, or a plan the catalog does not
// know) shows it, because nothing else on the band names that charge.
export function nameFieldMode(editConf, editPlan) {
  return editPlan ? "hidden" : "shown";
}

// Ultra's cost read (TT-058). Ultra never learns the `subscriptions` table
// exists as an editor; it reads the local mirror the Settings tab writes on
// every edit. That mirror is keyed by subscriptionStorageKey (the re-key
// effect deletes the display key after moving it), so reading `subCosts[s.key]`
// found nothing on any server-backed row and fell to tool_settings.monthly_cost.
// Resolution order: the stable key, then the row's current and legacy text keys
// (a mirror written before the effect ran), then the server row itself, then
// the per-tool seed.
//
// windowCost (subscription id -> dollars, from tokenburn_subscription_cost_in_window)
// is what a server-backed charge actually cost over the last 30 days. When it
// is there it replaces the conf's price, exactly as Settings' confFor does, so
// Ultra's True Cost divides the same dollars Settings does (TT-096). Before,
// Ultra divided today's flat price and read $8 / active day where Settings read
// $7.98.
export function ultraCostConf(clientSub, subCosts, index, tools = [], seedFor = null, windowCost = null) {
  const store = subCosts && typeof subCosts === "object" ? subCosts : {};
  const server = clientSub?.subId != null ? index?.byId?.get(clientSub.subId) ?? null : null;
  const stableKey = subscriptionStorageKey(clientSub, server, tools);
  let conf;
  const storedKey = [stableKey, clientSub?.key, ...(clientSub?.legacyKeys || [])]
    .find((key) => key && Object.prototype.hasOwnProperty.call(store, key));
  if (storedKey) conf = store[storedKey];
  else if (server) conf = confFromSubscription(server);
  else return seedFor ? seedFor(clientSub?.tools || []) : null;
  return withWindowCost(conf, server, windowCost);
}

// The 30-day swap Settings and Ultra share: a server-backed conf object takes
// the window's dollars as its price, and loses priceYr so subscriptionsOf's
// annual/12 branch cannot put the flat rate back.
export function withWindowCost(conf, server, windowCost) {
  const win = server && windowCost ? windowCost[server.id] : null;
  if (win == null || !isFinite(win) || !conf || typeof conf !== "object") return conf;
  const out = { ...conf, price: win };
  delete out.priceYr;
  return out;
}

// What a plan costs per month as billed: a monthly charge's price, an annual
// one's price over twelve. Credit plans show this as Plan Cost (TT-096), since
// for them the plan price is the number that matters; it is never a 30-day
// accrual. null when the charge has no price recorded.
export function planMonthlyPrice(server) {
  const price = server?.price;
  if (price == null || price === "" || !isFinite(+price)) return null;
  return server.cadence === "annual" ? +price / 12 : +price;
}

// Where the number in the price field came from.
//
// `subscriptions.is_override` answers a narrower question than its name suggests.
// update_subscription_plan derives it as `p_catalog_plan_id is null` (migration
// 34:50) and onboard_subscription as `p_plan_catalog_id is null` (migration
// 33:79), so it records "was a catalog plan picked", NOT "is this number yours".
// A row can carry a hand-typed price and still report is_override false — verified
// against the schema: editing price while keeping catalog_plan_id leaves the flag
// at false, and the only way to raise it is to null the catalog id, which also
// severs the provenance this display exists to show.
//
// So the flag alone cannot be rendered as "yours vs the catalog's" without
// sometimes stating the opposite of the truth. Comparing the stored charge with
// what the catalog actually publishes for that plan is what makes the badge
// honest, and it needs no schema change:
//
//   'catalog'  — the charge equals the catalog's published price for this plan
//   'yours'    — no catalog plan backs it (is_override), or the catalog
//                publishes no price for it, so the number can only be yours
//   'diverged' — a catalog plan IS linked and its published price differs from
//                what is being paid. The honest reading is "yours", and the
//                catalog's figure is worth showing next to it rather than hiding.
//
// A `priceUnpublished` plan (migration 40) never claims a price: its label may
// embed a figure ("Pro — $8/mo billed yearly") but that is prose, not an
// assertion, so it resolves to 'yours' rather than fabricating a comparison.
export function priceProvenance({ server, plan, meta, cadence } = {}) {
  if (!server) return null;
  const period = cadence === "annual" ? "annual" : cadence === "none" ? "none" : "monthly";
  const paid = numOrNull(server.price);

  // The catalog only claims a price when it published one for THIS billing
  // period. A monthly-only plan says nothing about what a year costs.
  const published = plan == null || plan.priceUnpublished
    ? null
    : numOrNull(period === "annual" ? plan.priceYr : plan.price);

  const verifiedOn = meta?.verifiedOn ?? server.catalog_as_of ?? null;
  const base = { paid, catalogPrice: published, verifiedOn, planLabel: plan?.label ?? null };

  if (server.is_override === true) return { ...base, source: "yours", catalogPrice: null, verifiedOn: null };
  if (published == null) return { ...base, source: "yours", verifiedOn: null };
  if (paid == null) return { ...base, source: "catalog" };
  // Money compares to the cent, not by float identity.
  const same = Math.round(paid * 100) === Math.round(published * 100);
  return { ...base, source: same ? "catalog" : "diverged" };
}

// Which `edit_intent` an edit should declare.
//
// The database trigger and the client disagreed about what a material edit is.
// tokenburn_subscription_period_sync (migration 32:149-155) lists `label`
// alongside price, catalog_plan_id, cadence, seats and seat_price; app.js's
// materialDiff never did, and its comment says so outright — "a start date or a
// note cannot [fork a period]". So a rename fell through as a non-material edit,
// went to the server as the default intent 'change', and the trigger closed the
// open period and opened a new one stamped 'price_change' at an unchanged price.
// Verified against the schema: renaming "Pro — $200/mo · 20× Plus" to "ChatGPT
// Pro" writes a $200 -> $200 'price_change' period dated today.
//
// The chain stays structurally sound either way — no gap, no overlap, one open
// period — so this is not an invariant break. It is a false statement about the
// past, in the one table True Cost integrates over, and the plan timeline
// renders it as a price event that never happened.
//
// A rename does not change what was billed, so it amends the open period rather
// than forking: 'correction' is exactly that branch (migration 32:198-211).
// Historical periods keep the name they carried at the time, which is the honest
// record. Anything touching money still returns null so the caller asks.
export function planEditIntent(server, conf) {
  if (!server || !conf) return null;
  const num = (v) => (v == null || v === "" ? null : Number(v));
  const patch = subscriptionPatchFromConf(conf);
  const label = String(conf.label ?? "").trim();

  const priceMoved   = num(patch.price) !== num(server.price);
  const cadenceMoved = (patch.cadence || null) !== (server.cadence || null);
  const planMoved    = patch.catalog_plan_id != null && patch.catalog_plan_id !== server.catalog_plan_id;
  const labelMoved   = !!label && label !== String(server.label ?? "").trim();

  if (labelMoved && !priceMoved && !cadenceMoved && !planMoved) return "correction";
  return null;
}

// The period chain, laid out left-to-right (TT-060 drawer v4).
//
// subscription_periods IS a horizontal object — a contiguous run of dated
// segments that tokenburn_subscription_cost_in_window integrates over — so the
// drawer draws it as one. Segment width is proportional to the days each period
// actually covers, which makes the three invariants visible rather than
// asserted: a gap opens a hole in the ribbon, an overlap doubles a segment, and
// "exactly one open period" is the single segment with no right edge.
//
// The 'initial' period is unbounded to the LEFT for costing purposes (migration
// 32) but has to start somewhere to be drawn; its own started_on is used, and
// `unbounded` marks it so the caller can render that edge as open rather than
// claiming a start date it does not know.
export function periodRibbon(periods = [], today = localDateISO()) {
  const rows = (periods || [])
    .filter((p) => p && p.started_on)
    .slice()
    .sort((a, b) => String(a.started_on).localeCompare(String(b.started_on)));
  if (!rows.length) return [];

  const day = (iso) => Math.floor(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000);
  const end = day(today);

  const segs = rows.map((p) => {
    const from = day(p.started_on);
    const to = p.ended_on ? day(p.ended_on) : end;
    return {
      key: p.id ?? `${p.subscription_id}:${p.started_on}`,
      label: p.label ?? null,
      price: p.price == null ? null : Number(p.price),
      cadence: p.cadence ?? "monthly",
      startedOn: String(p.started_on).slice(0, 10),
      endedOn: p.ended_on ? String(p.ended_on).slice(0, 10) : null,
      reason: p.reason ?? "initial",
      open: !p.ended_on,
      unbounded: (p.reason ?? "initial") === "initial",
      // A period that started today covers one day, not zero — otherwise a
      // same-day plan change renders as a zero-width segment nobody can see.
      days: Math.max(1, to - from + 1),
    };
  });

  const total = segs.reduce((n, s) => n + s.days, 0);
  // No segment below 8% or a long history makes today's period unreadable —
  // and today's period is the one being edited.
  const MIN = 8;
  const raw = segs.map((s) => (s.days / total) * 100);
  const lifted = raw.map((p) => Math.max(MIN, p));
  const scale = 100 / lifted.reduce((a, b) => a + b, 0);
  return segs.map((s, i) => ({ ...s, weight: +(lifted[i] * scale).toFixed(3) }));
}

// Where the chain is broken, in the caller's words. Empty array = sound.
//
// `status` matters: "exactly one open period" is the rule for a plan that is
// still billing. A CANCELED subscription has had its open period deliberately
// closed (migration 43) so that windows after the cancellation cost 0 — zero
// open periods is the correct, finished state there, and reporting it as a
// fault would cry wolf on every plan the user ever cancelled.
export function periodChainFaults(segs = [], status = "active") {
  const faults = [];
  const open = segs.filter((s) => s.open).length;
  if (open === 0 && status !== "canceled") faults.push("no open period");
  if (open > 0 && status === "canceled") faults.push("canceled but still open");
  if (open > 1) faults.push(`${open} open periods`);
  for (let i = 0; i < segs.length - 1; i++) {
    const a = segs[i], b = segs[i + 1];
    if (!a.endedOn) continue;
    const nextDay = new Date(`${a.endedOn}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const expected = nextDay.toISOString().slice(0, 10);
    // TT-069: a gap BEFORE a reactivation period is lawful history — the plan was
    // genuinely cancelled and not billing across it (True Cost reads 0 there, and
    // reactivate_subscription bounds the new period to the left so nothing is
    // re-billed). Every other gap is still a broken chain. An overlap never is.
    if (b.startedOn > expected && b.reason !== "reactivation") faults.push(`gap ${expected} → ${b.startedOn}`);
    if (b.startedOn < expected) faults.push(`overlap at ${b.startedOn}`);
  }
  return faults;
}

// One credit pool, drawn the way the Plan tab draws a period chain: a labelled
// horizontal track with the live figure in it.
//
// `allotment` is what the plan grants per cycle, and it is genuinely absent on a
// prepaid or rollover pool — HeyGen's rollover bucket carries a balance with no
// grant at all. Migration 41 fixed exactly this class of bug by refusing to
// invent a denominator, and the same rule holds here: with no allotment there is
// no percentage to draw, so the track renders as one full segment carrying the
// balance rather than a bar implying a ceiling nobody set.
export function creditCycleModel(bucket) {
  if (!bucket) return null;
  const remaining = numOrNull(bucket.remaining);
  const allotment = numOrNull(bucket.allotment);
  const unit = bucket.unit === "usd" ? "usd" : "credits";
  const base = { remaining, allotment, unit, label: bucket.label ?? null, rollover: !!bucket.rollover };
  if (allotment == null || allotment <= 0 || remaining == null) {
    return { ...base, pct: null, over: false };
  }
  // A pool can exceed its grant — rollover stacks on top of the monthly refill —
  // and that is not an error, so the bar caps at full and says so rather than
  // drawing a segment wider than its own track.
  const ratio = remaining / allotment;
  return { ...base, pct: Math.max(0, Math.min(100, +(ratio * 100).toFixed(2))), over: ratio > 1 };
}

// How a pool's amount is written down. Credits are whole things — a numeric
// column hands back "1119.0000", and seeding an editor with that puts four
// meaningless zeros in front of the user and makes them delete characters to
// correct their own balance. Dollars keep their cents, because there a
// fractional amount is real money.
export function formatPoolAmount(value, unit) {
  const n = numOrNull(value);
  if (n == null) return "";
  return unit === "usd" ? n.toFixed(2) : String(Math.round(n));
}

// =============================================================================
// TT-071 — the Add-anything card: seven answers, one derived row.
// =============================================================================
// Seven since TT-076 split the charge axis (how often the money repeats) out of
// the refill axis (does the balance reset). The two were fused: a no-reset pool
// was forced to charge cadence 'none' and reported as free even when billed
// monthly. The charge is now its own answer.
// Everything below mirrors public.onboard_custom_subscription
// (db/migrations/20260701000044_custom_onboarding.sql) so the card can
// show the row Sean is about to get BEFORE it is written. The SQL is the
// authority — it is reachable from psql and the helper, and its NOT NULL enum
// columns cannot be left to a caller that might not exist. This half exists
// only so the derivation is visible at the moment the choice is made, and
// dashboard/test/settings-workspace.test.mjs pins the two together field by
// field rather than trusting them to stay in step.
//
// Why derive the rest: the seven questions are what a receipt actually tells you.
// kind / reset_kind / intent / feed_style / rollover_periods / reset_interval
// are ten NOT NULL enum columns that no one can answer from a receipt, and
// asking would produce guesses rather than facts. Charge cadence is NOT one of
// those — it is on the receipt, so it is asked, not guessed.

// The usage_unit enum, in the order a person is likely to want it. All SEVEN
// values: 'minutes' was added by 20260701000022_credit_grants.sql:48 and four
// live catalog templates use it (Descript, Midjourney, OpusClip), so leaving it
// out would make the card unable to express shapes the catalog already ships.
// A select rather than free text — a typed word has nowhere to land in an enum.
export const CUSTOM_UNITS = [
  ["credits", "credits"], ["tokens", "tokens"], ["requests", "requests"],
  ["messages", "messages"], ["minutes", "minutes"], ["usd", "dollars"], ["percent", "percent"],
];

// The seventh answer, chargeCadence, is the charge axis (TT-076): does the money
// repeat, asked on its own control independent of the refill date. Empty = not yet
// answered; validateCustomDraft requires it once a price is on the card, so the
// blank is never what a priced row is written with.
export function emptyCustomDraft() {
  return { name: "", provider: "", amount: "", unit: "credits", resetDate: "", rollover: false, price: "", chargeCadence: "" };
}

// The charge cadence, resolved to a valid billing_cadence enum value. An
// unanswered (or junk) value reads as 'none' for the PREVIEW only — a draft with
// no charge stated has no recurring cost to draw. It is never the value a priced
// submit lands with, because validateCustomDraft blocks that (see below).
const CHARGE_CADENCES = ["none", "monthly", "annual"];
export function customChargeCadence(draft) {
  return CHARGE_CADENCES.includes(draft?.chargeCadence) ? draft.chargeCadence : "none";
}

// Thousands separators without Intl: the preview has to read the same in a test
// runner, a browser and the Tauri shell, and toLocaleString's grouping depends
// on the host locale.
function groupDigits(text) {
  const [whole, fraction] = String(text).split(".");
  const sign = whole.startsWith("-") ? "-" : "";
  const digits = sign ? whole.slice(1) : whole;
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? `.${fraction}` : "");
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// dateOrNull() accepts "2026-02-31" — Date.parse rolls it forward to 3 March
// rather than rejecting it, so the shared helper hands back a string Postgres'
// `date` type will refuse ("date/time field value out of range"). The date input
// cannot produce one, but a pasted or hand-edited value can, and the failure
// would arrive as a raw Postgres error after the round trip this card exists to
// avoid. So the refill date is checked by round-trip here rather than widening a
// helper five other call sites depend on.
export function customResetDate(value) {
  const iso = dateOrNull(value);
  if (!iso) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

// "2026-09-15" -> "15 Sep". Parsed off the string rather than through Date, so
// the day never shifts by a timezone the user did not type.
export function customResetLabel(value) {
  const iso = customResetDate(value);
  if (!iso) return null;
  const [, month, day] = iso.split("-");
  return `${Number(day)} ${MONTH_ABBR[Number(month) - 1]}`;
}

// How the amount reads back in the preview. Dollars are money and percent is
// already a proportion; everything else is a count of things. A blank amount
// keeps its shape ("— credits") so the sentence stays readable while it is
// being typed rather than collapsing into a different sentence.
export function formatCustomAmount(amount, unit) {
  const n = numOrNull(amount);
  const word = CUSTOM_UNITS.find(([value]) => value === unit)?.[1] ?? unit;
  if (n == null) return `— ${word}`;
  const body = groupDigits(String(n));
  if (unit === "usd") return `$${body}`;
  if (unit === "percent") return `${body}%`;
  return `${body} ${word}`;
}

// The derivation, field for field with migration 44. The REFILL shape (kind,
// reset_kind, intent, rollover, anchor, label) is decided by two inputs: does it
// refill on a date, and does what you did not spend carry over. The CHARGE shape
// (cadence) is a THIRD, independent input — asked on its own control, because
// whether the money repeats is not something the refill date can answer (TT-076):
// a pool billed monthly that never resets is a real shape the old code could not
// express, and reported as free.
export function deriveCustomShape(draft) {
  const unit = CUSTOM_UNITS.some(([value]) => value === draft?.unit) ? draft.unit : "credits";
  const resetDate = customResetDate(draft?.resetDate);
  // Carry-over is meaningless without a cycle to carry across, and the SQL
  // forces it false on that branch — so the preview says so too.
  const rollover = resetDate != null && !!draft?.rollover;
  // The charge axis, from its own answer — never derived from the refill date.
  const cadence = customChargeCadence(draft);
  if (resetDate == null) {
    // A wallet with no clock. The only branch that gets an opening reading:
    // with no cycle, the number typed IS the balance right now. Its charge can
    // still repeat (cadence 'monthly'/'annual') — a top-up you pay for on a
    // schedule though the balance itself never resets.
    return { kind: "prepaid_balance", reset_kind: "none", intent: "conserve", feed_style: "snapshot",
             unit, reset_interval: null, anchor_at: null, rollover: false, rollover_periods: null,
             cadence, label: `prepaid ${unit}`, opening_reading: true };
  }
  if (rollover) {
    // The Agent Opus shape: refills on a date AND accumulates, so nothing is
    // stranded by the clock and 'maximize' would nag about credits never at risk.
    return { kind: "prepaid_balance", reset_kind: "fixed", intent: "conserve", feed_style: "snapshot",
             unit, reset_interval: "1 mon", anchor_at: resetDate, rollover: true, rollover_periods: 1,
             cadence, label: `recurring ${unit}`, opening_reading: false };
  }
  // Use it or lose it. The dial the whole product exists for.
  return { kind: "renewing_allotment", reset_kind: "fixed", intent: "maximize", feed_style: "snapshot",
           unit, reset_interval: "1 mon", anchor_at: resetDate, rollover: false, rollover_periods: 0,
           cadence, label: `monthly ${unit}`, opening_reading: false };
}

// One line, in plain English, of the row about to be written. Sean should never
// be surprised by what he gets, and the rule teaches itself as the date is typed.
export function describeCustomShape(draft) {
  const shape = deriveCustomShape(draft);
  const amount = formatCustomAmount(draft?.amount, shape.unit);
  const on = customResetLabel(draft?.resetDate);
  // Parse the price exactly as validateCustomDraft does, so "$40" or "1,000" read
  // the same in the preview as in the row that gets written — the preview must
  // never understate a price the card is about to persist.
  const price = numOrNull(String(draft?.price ?? "").replace(/[$,]/g, ""));
  const money = price == null || price < 0 ? null
    : `$${groupDigits(price.toFixed(2).replace(/\.00$/, ""))}`;
  // The charge clause is shown ONLY once the charge question has actually been
  // answered: a price with the cadence still untouched is not yet a fact to state
  // (validateCustomDraft blocks that submit), so the preview asks rather than
  // guesses "once". Once answered it is ALWAYS shown, on every branch — a recurring
  // charge reads "at $X a month/a year", a one-time buy "$X paid once". Charge is
  // independent of refill, so a dated grant billed once must surface its price too.
  const answered = CHARGE_CADENCES.includes(draft?.chargeCadence);
  const per = shape.cadence === "annual" ? "a year" : shape.cadence === "monthly" ? "a month" : null;
  const rate = money && answered ? (per ? ` at ${money} ${per}` : `, ${money} paid once`) : "";
  if (shape.reset_kind === "none") {
    const charge = money && answered ? (per ? `, ${money} ${per}` : `, ${money} recorded as what it cost`) : "";
    return `a prepaid balance of ${amount} that never resets${charge}.`;
  }
  if (shape.rollover) {
    return `a balance of ${amount} topped up monthly from ${on}${rate}. What you don't spend carries forward.`;
  }
  return `a renewing allotment of ${amount}, resetting monthly from ${on}${rate}. What you don't spend is gone.`;
}

// Validation runs BEFORE the RPC so a reasonable answer gets a sentence in the
// form rather than a round trip and a raw Postgres error. The messages mirror
// migration 44's guards, which stay in place as the real backstop — this half is
// only about where the message lands.
export function validateCustomDraft(draft, { catalogNames = [], toolNames = [] } = {}) {
  const errors = {};
  const name = String(draft?.name ?? "").trim();
  const provider = String(draft?.provider ?? "").trim();
  const amountText = String(draft?.amount ?? "").replace(/,/g, "").trim();
  const priceText = String(draft?.price ?? "").replace(/[$,]/g, "").trim();
  const resetText = String(draft?.resetDate ?? "").trim();
  const unit = CUSTOM_UNITS.some(([value]) => value === draft?.unit) ? draft.unit : "credits";

  const sameName = (a, b) => String(a).trim().toLowerCase() === b.toLowerCase();
  if (!name) errors.name = "A name is required. It is the only thing identifying a custom tool.";
  else {
    // Both of these are refused by the RPC too. Catching them here is what turns
    // a raise into a sentence beside the field that caused it.
    const clash = catalogNames.find((c) => sameName(c, name));
    const mine = toolNames.find((t) => sameName(t, name));
    if (clash) errors.name = `${clash} is already in the catalog. Add it from the list above so its dial can be fed automatically.`;
    else if (mine) errors.name = `You already track ${mine}. Rename this one, or edit the one you have.`;
  }
  // subscriptions.provider is `text not null` (migration 21). A blank one comes
  // back as a null-value-in-column error from an insert three statements away.
  if (!provider) errors.provider = "Who bills you for this? A provider is what the charge is filed under.";

  // A tool with no bucket produces no bucket_status row, no rollup, and is
  // therefore invisible on every surface. The number is what makes the row exist.
  const amount = amountText === "" ? null : Number(amountText);
  if (amountText === "") errors.amount = "Without a number there is no dial. This is what gets drawn.";
  else if (!isFinite(amount)) errors.amount = "That is not a number.";
  else if (amount <= 0) errors.amount = "The amount has to be more than zero.";
  else if (amount >= 1e12) errors.amount = "That is too large to store (12 digits before the decimal).";

  const price = priceText === "" ? null : Number(priceText);
  if (priceText !== "" && !isFinite(price)) errors.price = "That is not a number.";
  else if (price != null && price < 0) errors.price = "A price cannot be negative.";
  else if (price != null && price >= 1e10) errors.price = "That is too large to store (10 digits before the decimal).";

  const resetDate = resetText === "" ? null : customResetDate(resetText);
  if (resetText !== "" && resetDate == null) errors.resetDate = "Use the date picker. A partial date has nowhere to land.";

  // The charge axis is asked outright (TT-076): once a real price is on the card,
  // how often it charges is a fact to state, not one to guess. A blank would land
  // as cadence 'none' — $0 across every cost window — and read as free, which is
  // the exact True Cost lie this card is here to close. A blank or zero price has
  // no charge to classify, so the control stays optional there.
  const chargeCadence = CHARGE_CADENCES.includes(draft?.chargeCadence) ? draft.chargeCadence : "";
  if (price != null && price > 0 && !chargeCadence) {
    errors.chargeCadence = "Say how often this charges (once, monthly, or yearly) so its real cost is counted.";
  }

  if (Object.keys(errors).length) return { valid: false, errors, value: null };
  return {
    valid: true,
    errors: {},
    value: { name, provider, amount, unit, resetDate, rollover: resetDate != null && !!draft?.rollover, price, chargeCadence: chargeCadence || "none" },
  };
}

// The RPC arguments, and ONLY the ones actually answered. local/src/postgrest.mjs
// binds exactly the keys present and lets the rest fall to their SQL defaults —
// sending an explicit null instead would override them, which is how p_unit
// would arrive null on a NOT NULL column and p_managed_via would lose
// 'provider_direct'. p_cadence IS sent now (TT-076): the card asks the charge
// question outright, so the client is the authority on the cadence and the RPC's
// reset-derived default must not override it — a no-reset monthly pool would fall
// back to 'none' and report free. It is always a valid enum here (validate
// resolves an unanswered charge to 'none'), so the preview and the written row
// carry the same cadence. p_plan_label stays absent: the card never asked, and
// the function defaults it to the tool name.
export function customOnboardArgs(value) {
  const args = {
    p_name: value.name,
    p_provider: value.provider,
    p_amount: value.amount,
    p_unit: value.unit,
    p_cadence: value.chargeCadence,
  };
  if (value.resetDate) args.p_reset_date = value.resetDate;
  if (value.rollover) args.p_rollover = true;
  if (value.price != null) args.p_price = value.price;
  return args;
}

// -----------------------------------------------------------------------------
// Restating a plan after a renewal decision (TT-084)
// -----------------------------------------------------------------------------
// Owner ruling (Sean 2026-09-13): a Downgrade or Upgrade decision is a note to
// self until the plan is restated; the ledger keeps charging the old price and
// True Cost drifts. So after either decision the app asks for the plan, cycle,
// price and effective date and applies them through restate_subscription_plan
// (migration 52). The app records; it never contacts a provider.
//
// A review needs restating when it was decided as downgrade/upgrade and nothing
// has stamped restated_at yet. Migration 52 stamps every acknowledged
// downgrade/upgrade review of the subscription on restate, so a second review
// of the same charge cannot re-prompt for a change already applied.
export function needsRestatement(review) {
  return review?.status === "acknowledged"
    && ["downgrade", "upgrade"].includes(review.decision)
    && review.restated_at == null;
}

// The always-on plan actions (Sean 2026-09-19): Renew, Downgrade and Cancel
// sit on every active row's Plan band, not only inside the t-7 window. They
// need no new record: generate_renewal_reviews raises the next cycle's reviews
// as soon as the cycle is known, with due_at in the future, and
// decide_renewal_review takes a decision on them at any time. This picks the
// rows for the renewal the row is actually heading for. Matching on the
// computed date is what keeps a restarted charge honest: moving a billing
// anchor leaves the old anchor's pending reviews behind, and the soonest
// pending row would be one of those.
export function planActionState({ subscriptionId, renewalOn, renewals } = {}) {
  if (subscriptionId == null || !renewalOn) return { renewalOn: null, reviews: [], decision: null };
  const reviews = (renewals || []).filter((r) =>
    r && r.subscription_id === subscriptionId && String(r.renewal_on).slice(0, 10) === renewalOn);
  const decided = reviews.filter((r) => r.decision != null)
    .sort((a, b) => String(b.decided_at ?? "").localeCompare(String(a.decided_at ?? "")));
  return { renewalOn, reviews, decision: decided[0]?.decision ?? null };
}

const isPresetChoice = (p) => p && p.id !== "custom";
const monthlyOf = (price, cadence) => {
  const n = numOrNull(price);
  if (n == null) return null;
  return cadence === "annual" ? n / 12 : n;
};

// What the restate step opens with. The default plan is the adjacent tier in
// the direction of the decision, relative to the plan the row is on now: one
// cheaper for a downgrade, one dearer for an upgrade. When the current id is not
// a catalog plan (a hand-typed row) the neighbour is found by price instead.
// Nothing adjacent, or nothing in the catalog at all, falls back to "custom"
// carrying the current label and price, so a save with nothing changed writes
// the plan Sean already has rather than a guess.
export function restateDraft({ review, server = null, plans = [], decision, today, nameFor } = {}) {
  const presets = plans
    .filter((p) => p && p.id && (p.availability ?? "open") === "open" && !p.metered && numOrNull(p.price) != null)
    .slice()
    .sort((a, b) => numOrNull(a.price) - numOrNull(b.price));
  const choices = [...presets, { id: "custom", label: "custom" }];
  const currentId = server?.catalog_plan_id ?? review?.catalog_plan_id ?? null;
  const currentCadence = (server?.cadence ?? review?.cadence) === "annual" ? "annual" : "monthly";
  const currentPrice = numOrNull(server?.price ?? review?.price);
  const currentLabel = server?.label ?? review?.label ?? "";
  const dir = decision === "upgrade" ? 1 : -1;

  let pick = null;
  const idx = presets.findIndex((p) => p.id === currentId);
  if (idx !== -1) {
    pick = presets[idx + dir] ?? null;
  } else if (currentPrice != null) {
    const nowMonthly = monthlyOf(currentPrice, currentCadence);
    const side = presets.filter((p) => dir < 0 ? numOrNull(p.price) < nowMonthly : numOrNull(p.price) > nowMonthly);
    pick = dir < 0 ? side[side.length - 1] ?? null : side[0] ?? null;
  }

  if (pick) {
    const cadence = currentCadence === "annual" && pick.priceYr != null ? "annual" : "monthly";
    return {
      planId: pick.id,
      label: typeof nameFor === "function" ? nameFor(pick) : planTier(pick.label),
      cadence,
      price: cadence === "annual" ? null : numOrNull(pick.price),
      priceYr: cadence === "annual" ? numOrNull(pick.priceYr) : null,
      effectiveOn: today,
      choices,
    };
  }
  return {
    planId: null,
    label: currentLabel,
    cadence: currentCadence,
    price: currentCadence === "annual" ? null : currentPrice,
    priceYr: currentCadence === "annual" ? currentPrice : null,
    effectiveOn: today,
    choices,
  };
}

// restate_subscription_plan's args, shaped by the same helper the drawer's
// save uses so the yearly figure rides in p_price for an annual row exactly as
// update_subscription_plan expects. The RPC finds the subscription through the
// review, decides the intent itself, and leaves billing_anchor alone (the dated
// plan change is not a renewal), so those three arguments are dropped rather
// than sent as nulls that could read as a request to clear them.
export function restatePlanArgs(reviewId, conf, effectiveOn, catalogDate = null) {
  const args = subscriptionPlanChangeArgs(null, conf, "change", catalogDate);
  delete args.p_subscription_id;
  delete args.p_billing_anchor;
  delete args.p_edit_intent;
  args.p_review_id = reviewId;
  args.p_effective_on = effectiveOn;
  return args;
}

// Today or earlier applies through the period chain at once; a later date is
// scheduled in subscriptions.pending_* and settles on that day. ISO dates
// compare as strings.
export function restateOutcome({ effectiveOn, today } = {}) {
  return String(effectiveOn ?? "") > String(today ?? "") ? "scheduled" : "applied";
}

// Partition Settings ledger rows into active subscriptions (top list, draggable)
// and canceled subscriptions (grayed-out Archive at the bottom, history intact).
export function partitionSubscriptions(rows = [], isCanceled = () => false) {
  const active = [];
  const archived = [];
  for (const row of rows || []) {
    if (isCanceled(row)) archived.push(row);
    else active.push(row);
  }
  return { active, archived };
}

// Synthesize Settings Archive rows for canceled server subscriptions whose
// tools/buckets are deactivated (so they no longer appear in active rollups or
// on Ultra, yet keep their Timeline, Notes, Plan drawer, and Reactivate button
// in the Settings Archive).
export function archivedSubscriptionRows({
  subscriptions = [],
  subscriptionTools = [],
  tools = [],
  existingSubIds = new Set(),
} = {}) {
  const toolById = new Map((tools || []).map((t) => [t.id, t]));
  const linksBySub = new Map();
  for (const link of subscriptionTools || []) {
    if (!link?.subscription_id) continue;
    const list = linksBySub.get(link.subscription_id) || [];
    list.push(link);
    linksBySub.set(link.subscription_id, list);
  }
  const rows = [];
  for (const sub of subscriptions || []) {
    if (!sub || sub.status !== "canceled") continue;
    if (existingSubIds && existingSubIds.has(sub.id)) continue;
    const links = (linksBySub.get(sub.id) || []).slice()
      .sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary));
    const toolNames = links.map((l) => toolById.get(l.tool_id)?.name).filter(Boolean);
    const primaryTool = toolNames[0] || sub.label || sub.provider || "Archived";
    rows.push({
      key: `subscription:${sub.id}`,
      subId: sub.id,
      label: sub.label ?? null,
      provider: sub.provider ?? null,
      plan: sub.label ?? null,
      legacyKeys: [],
      tools: toolNames.length ? toolNames : [primaryTool],
      rollups: [],
      cost: null,
      verdict: "archived",
      activeDays: 0,
      days30: 0,
      hours: null,
      convos: null,
      projects: null,
      perDay: null,
      perHr: null,
      bars: null,
      act: null,
      tokenUsage: null,
    });
  }
  return rows.sort((a, b) => String(b.subId || "").localeCompare(String(a.subId || "")));
}

// Monthly recurring dollar commitment for the Settings summary bar.
export function monthlyCommitmentForSub(server, conf) {
  const cadence = server?.cadence ?? conf?.cadence ?? "monthly";
  if (cadence === "none") return 0;
  if (server?.price != null && isFinite(Number(server.price))) {
    const p = Number(server.price);
    return cadence === "annual" ? p / 12 : p;
  }
  if (conf?.priceYr != null && isFinite(Number(conf.priceYr))) return Number(conf.priceYr) / 12;
  if (conf?.price != null && isFinite(Number(conf.price))) return Number(conf.price);
  return 0;
}

// Build a 30-day heatmap grid (0..4 intensity levels) from daily activity bars.
export function heatmapDays30(bars = [], endDay = localDateISO()) {
  const byDay = new Map((bars || []).map((b) => [String(b?.day || "").slice(0, 10), b]));
  const endMs = endDay ? Date.parse(`${endDay}T00:00:00Z`) : Date.now();
  const base = isFinite(endMs) ? endMs : Date.now();
  const days = [];
  let maxMin = 0;
  let maxSessions = 0;
  for (let i = 29; i >= 0; i--) {
    const day = new Date(base - i * 86400000).toISOString().slice(0, 10);
    const entry = byDay.get(day);
    const minutes = Number(entry?.minutes || 0);
    const sessions = Number(entry?.sessions || 0);
    if (minutes > maxMin) maxMin = minutes;
    if (sessions > maxSessions) maxSessions = sessions;
    days.push({ day, minutes, sessions });
  }
  return days.map((d) => {
    let level = 0;
    if (maxMin > 0 && d.minutes > 0) {
      const ratio = d.minutes / maxMin;
      level = ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
    } else if (maxMin === 0 && maxSessions > 0 && d.sessions > 0) {
      const ratio = d.sessions / maxSessions;
      level = ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
    }
    return { ...d, level };
  });
}

const CLI_FED_SLUGS = new Set(["claude-code", "claude-enterprise", "chatgpt", "antigravity"]);

// Honest per-catalog feed badge and post-onboard message so Add a Tool never
// claims a manual tool will auto-fill from the helper or extension.
export function catalogFeedInfo(catalogRow = {}) {
  const slug = String(catalogRow?.slug || "").toLowerCase();
  const name = catalogRow?.name || "this tool";
  const method = String(catalogRow?.default_method || "manual").toLowerCase();
  if (slug === "antigravity") {
    return {
      kind: "cli",
      badge: "CLI",
      addMessage: `added ${name}: reads from the agy CLI when installed on PATH, or update balances in Settings → Credits`,
    };
  }
  if (CLI_FED_SLUGS.has(slug) || method === "local_file") {
    return {
      kind: "cli",
      badge: "CLI",
      addMessage: `added ${name}: the local helper feeds its dial automatically every 5 minutes`,
    };
  }
  // tool_catalog.default_method is the store's ingest_method enum, whose value
  // for a page the extension reads is browser_extension.
  if (method === "browser_extension") {
    return {
      kind: "extension",
      badge: "Extension",
      addMessage: `added ${name}: the Chrome extension feeds its dial when you visit its usage page`,
    };
  }
  if (method === "api_endpoint") {
    return {
      kind: "api",
      badge: "API Key",
      addMessage: `added ${name}: configure its API key in the helper to poll automatically, or update balances in Settings → Credits`,
    };
  }
  return {
    kind: "manual",
    badge: "Manual",
    addMessage: `added ${name}: manual balance tracking; enter its balance in Settings → Credits whenever it changes`,
  };
}

// The pool a bought top-up is recorded against: the one the catalog marks as
// purchasable, never a balance a reader measures (ChatGPT's codex credits, its
// reset credits). bucket_status has no order of its own, so the choice cannot
// depend on which pool happens to be listed first; with more than one
// purchasable pool the label decides. Null when there is none, and the caller
// then creates the pool.
export function poolForPurchase(pools) {
  const buyable = (pools || []).filter((b) => b && b.purchasable)
    .sort((a, b) => String(a.label ?? "").localeCompare(String(b.label ?? "")));
  return buyable[0] ?? null;
}
