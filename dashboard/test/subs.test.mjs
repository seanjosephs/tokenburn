import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeConf, numOrNull, dateOrNull, subscriptionPatchFromConf, confFromSubscription,
         indexSubscriptions, resolveSubscription, planImport, describePlan,
         toolIdsForClientSub, attachSubscriptionArgs, planEditorSeed, priceProvenance, planEditIntent, periodRibbon, periodChainFaults, creditCycleModel, formatPoolAmount,
         needsRestatement, restateDraft, restatePlanArgs, restateOutcome,
         nameFieldMode, planActionState, legacySubscriptionKey, onboardDraftMissing,
         NON_SUBSCRIPTION_FIELDS, partitionSubscriptions, archivedSubscriptionRows, catalogFeedInfo,
         monthlyCommitmentForSub, heatmapDays30 } from "../src/subs.js";
import { planOptions, defaultPlanName } from "../src/catalog.js";

// Sean's live server state after migration 23 (read from the linked project
// 2026-08-11): five subscriptions over six tools, with Gemini and Google Flow
// sharing the one Google charge.
const TOOLS = [
  { id: "t-opus",   name: "Agent Opus" },
  { id: "t-gpt",    name: "ChatGPT" },
  { id: "t-claude", name: "Claude Code" },
  { id: "t-gem",    name: "Gemini" },
  { id: "t-flow",   name: "Google Flow" },
  { id: "t-hey",    name: "HeyGen" },
  // CLI-instantiated (instantiate_tool ran, e.g. the helper CLI's
  // --instantiate) but never onboarded a charge — no SUB_TOOLS row below.
  // Models the exact TT-0xx bug: `tools` row exists, `subscriptions` does not.
  { id: "t-runway", name: "Runway" },
];
const DB_SUBS = [
  { id: "s-anthropic", label: "Max",                    provider: "Anthropic", cadence: "monthly", price: 200, catalog_plan_id: null,   billing_anchor: null },
  { id: "s-google",    label: "Google AI Pro (5TB)",    provider: "Google",    cadence: "monthly", price: 20,  catalog_plan_id: null,   billing_anchor: null },
  { id: "s-heygen",    label: "HeyGen",                 provider: "HeyGen",    cadence: "monthly", price: null, catalog_plan_id: null,  billing_anchor: null },
  { id: "s-openai",    label: "ChatGPT Pro (5× Plus)",  provider: "OpenAI",    cadence: "monthly", price: 100, catalog_plan_id: "pro5", billing_anchor: null },
  { id: "s-opus",      label: "Max plan",               provider: "Opus",      cadence: "monthly", price: null, catalog_plan_id: null,  billing_anchor: null },
];
const SUB_TOOLS = [
  { subscription_id: "s-anthropic", tool_id: "t-claude", is_primary: true },
  { subscription_id: "s-google",    tool_id: "t-gem",    is_primary: true },
  { subscription_id: "s-google",    tool_id: "t-flow",   is_primary: false },
  { subscription_id: "s-heygen",    tool_id: "t-hey",    is_primary: true },
  { subscription_id: "s-openai",    tool_id: "t-gpt",    is_primary: true },
  { subscription_id: "s-opus",      tool_id: "t-opus",   is_primary: true },
];

// The five rows subscriptionsOf() produces from those tools since TT-058
// (Sean 2026-09-15): one per server subscription, keyed on its id, with the
// Google charge listing Gemini (primary) and Google Flow together. `plan` is
// the informational tools.plan text; `label` is subscriptions.label.
const CLIENT_SUBS = [
  { key: "subscription:s-anthropic", subId: "s-anthropic", label: "Max",                   provider: "Anthropic", plan: "Max",                 tools: ["Claude Code"],           legacyKeys: ["Anthropic·Max"] },
  { key: "subscription:s-openai",    subId: "s-openai",    label: "ChatGPT Pro (5× Plus)", provider: "OpenAI",    plan: "ChatGPT",             tools: ["ChatGPT"],               legacyKeys: ["OpenAI·ChatGPT"] },
  { key: "subscription:s-google",    subId: "s-google",    label: "Google AI Pro (5TB)",   provider: "Google",    plan: "Google AI Pro (5TB)", tools: ["Gemini", "Google Flow"], legacyKeys: ["Google·Google AI Pro (5TB)", "Google·Google Flow credits"] },
  { key: "subscription:s-opus",      subId: "s-opus",      label: "Max plan",              provider: "Opus",      plan: "Max plan",            tools: ["Agent Opus"],            legacyKeys: ["Opus·Max plan"] },
  { key: "subscription:s-heygen",    subId: "s-heygen",    label: "HeyGen",                provider: "HeyGen",    plan: "HeyGen",              tools: ["HeyGen"],                legacyKeys: ["HeyGen·HeyGen"] },
];
// A tool the server never onboarded keeps the provider·plan text key: no subId.
const FALLBACK_SUB = { key: legacySubscriptionKey("Runway", "Standard"), subId: null, label: "Standard", provider: "Runway", plan: "Standard", tools: ["Runway"], legacyKeys: ["Runway·Standard"] };

const index = () => indexSubscriptions(DB_SUBS, SUB_TOOLS, TOOLS);

test("normalizeConf accepts the legacy bare-number shape", () => {
  assert.deepEqual(normalizeConf(20), { price: 20 });
  assert.deepEqual(normalizeConf({ price: 20 }), { price: 20 });
  assert.deepEqual(normalizeConf(null), {});
  assert.deepEqual(normalizeConf(""), {});
});

test("numOrNull: a blank field is cleared, NOT zero", () => {
  // Number("") === 0 would assert that a paid plan is free.
  assert.equal(numOrNull(""), null);
  assert.equal(numOrNull("   "), null);
  assert.equal(numOrNull(null), null);
  assert.equal(numOrNull("100"), 100);
  assert.equal(numOrNull(0), 0);
  assert.equal(numOrNull("abc"), null);
});

test("dateOrNull only accepts a real YYYY-MM-DD", () => {
  assert.equal(dateOrNull("2026-08-11"), "2026-08-11");
  assert.equal(dateOrNull("08/11/2026"), null);
  assert.equal(dateOrNull(""), null);
  assert.equal(dateOrNull(null), null);
});

test("monthly conf -> price; annual conf -> the yearly figure in price", () => {
  assert.deepEqual(subscriptionPatchFromConf({ price: 100, cadence: "monthly" }),
    { cadence: "monthly", price: 100 });
  // cadence 'annual' means the period IS a year, so price holds the yearly charge.
  assert.deepEqual(subscriptionPatchFromConf({ priceYr: 348, cadence: "annual" }),
    { cadence: "annual", price: 348 });
});

test("the editor's 'starting' date becomes billing_anchor", () => {
  const patch = subscriptionPatchFromConf({ price: 200, startDate: "2026-03-14" });
  assert.equal(patch.billing_anchor, "2026-03-14");
  // A junk date is dropped rather than written — never invent an anchor.
  assert.equal(subscriptionPatchFromConf({ price: 200, startDate: "soon" }).billing_anchor, undefined);
});

test("no planId means catalog_plan_id is left alone, not nulled", () => {
  const patch = subscriptionPatchFromConf({ price: 20 }, { catalogAsOf: "2026-08-10" });
  assert.equal("catalog_plan_id" in patch, false);
  assert.equal("catalog_as_of" in patch, false);
  const withPlan = subscriptionPatchFromConf({ price: 100, planId: "pro5" }, { catalogAsOf: "2026-08-10" });
  assert.equal(withPlan.catalog_plan_id, "pro5");
  assert.equal(withPlan.catalog_as_of, "2026-08-10");
});

test("confFromSubscription round-trips cadence and anchor", () => {
  assert.deepEqual(confFromSubscription(DB_SUBS[3]),
    { cadence: "monthly", price: 100, planId: "pro5", label: "ChatGPT Pro (5× Plus)" });
  assert.deepEqual(confFromSubscription({ cadence: "annual", price: 348, billing_anchor: "2026-01-09" }),
    { cadence: "annual", priceYr: 348, startDate: "2026-01-09" });
});

test("Gemini and Google Flow resolve to the SAME server subscription", () => {
  const i = index();
  // One client row now, and both of its tools agree on the server row.
  const google = resolveSubscription(CLIENT_SUBS[2], i);
  assert.equal(google.status, "matched");
  assert.equal(google.sub.id, "s-google");
  assert.equal(resolveSubscription({ tools: ["Google Flow"] }, i).sub.id, "s-google");
  assert.equal(i.primaryToolById.get("s-google"), "Gemini");
  assert.equal(i.byToolName.get("Google Flow").id, "s-google");
});

test("mapping survives a plan rename — it goes through tool names, not key text", () => {
  // Migration 23 renamed 'ChatGPT Plus'. The client key is normalised to
  // 'OpenAI·ChatGPT' and the server label moved; the tool did not.
  const r = resolveSubscription({ key: "OpenAI·ChatGPT", tools: ["ChatGPT"] }, index());
  assert.equal(r.status, "matched");
  assert.equal(r.sub.id, "s-openai");
});

test("a tool the server does not cover is unmatched, never guessed", () => {
  const r = resolveSubscription({ key: "Runway·Max", tools: ["Runway"] }, index());
  assert.equal(r.status, "unmatched");
  assert.equal(r.sub, null);
});

test("a client row spanning two server subscriptions reports 'split'", () => {
  const r = resolveSubscription({ key: "x", tools: ["Claude Code", "ChatGPT"] }, index());
  assert.equal(r.status, "split");
  assert.equal(r.sub, null);
  assert.equal(r.candidates.length, 2);
});

test("indexSubscriptions.toolIdByName is the id-side complement of nameById", () => {
  const i = index();
  assert.equal(i.toolIdByName.get("Claude Code"), "t-claude");
  assert.equal(i.toolIdByName.get("Gemini"), "t-gem");
  assert.equal(i.toolIdByName.get("Google Flow"), "t-flow");
  assert.equal(i.toolIdByName.get("Runway"), "t-runway");
  assert.equal(i.toolIdByName.get("Nonexistent Tool"), undefined);
});

test("toolIdsForClientSub resolves a matched multi-tool row's names to ids, in order", () => {
  const i = index();
  // Gemini + Google Flow share one charge — the same shared-cost row that
  // resolveSubscription already collapses onto s-google.
  const ids = toolIdsForClientSub({ tools: ["Gemini", "Google Flow"] }, i);
  assert.deepEqual(ids, ["t-gem", "t-flow"]);
});

test("toolIdsForClientSub does not throw on a name absent from the index — it drops it", () => {
  const i = index();
  assert.deepEqual(toolIdsForClientSub({ tools: ["Nonexistent Tool"] }, i), []);
  assert.deepEqual(toolIdsForClientSub({ tools: [] }, i), []);
  assert.deepEqual(toolIdsForClientSub(null, i), []);
});

test("resolveSubscription reports 'unmatched' for a CLI-instantiated tool with no subscription row — the bug this fix closes", () => {
  const i = index();
  const r = resolveSubscription({ key: "·Runway", tools: ["Runway"] }, i);
  assert.equal(r.status, "unmatched");
  assert.equal(r.sub, null);
  // The id-side resolution that drives the new attach call still works even
  // though there is no server row yet — that's the whole point.
  assert.deepEqual(toolIdsForClientSub({ tools: ["Runway"] }, i), ["t-runway"]);
});

test("attachSubscriptionArgs: monthly conf shapes the RPC args attach_subscription_to_tools expects", () => {
  const args = attachSubscriptionArgs(["t-runway"], {
    label: "Runway Standard", price: 12, cadence: "monthly",
    planId: "runway-std", startDate: "2026-08-15",
  }, "2026-08-20");
  assert.deepEqual(args, {
    p_tool_ids: ["t-runway"],
    p_plan_label: "Runway Standard",
    p_cadence: "monthly",
    p_price: 12,
    p_plan_catalog_id: "runway-std",
    p_catalog_as_of: "2026-08-20",
    p_billing_anchor: "2026-08-15",
  });
});

test("attachSubscriptionArgs: annual conf puts the yearly figure in p_price, mirroring subscriptionPatchFromConf", () => {
  const args = attachSubscriptionArgs(["t-runway"], { label: "Runway Annual", priceYr: 348, cadence: "annual" });
  assert.equal(args.p_cadence, "annual");
  assert.equal(args.p_price, 348);
  assert.equal(args.p_plan_label, "Runway Annual");
  assert.equal(args.p_catalog_as_of, null);
  assert.equal(args.p_billing_anchor, null);
});

test("attachSubscriptionArgs: no label fallback — an absent label trims to '', never invents one from provider/plan", () => {
  // This mirrors subscriptionPlanChangeArgs' own behavior; the caller (app.js
  // pushToServer) is responsible for deciding an empty label means "don't call".
  const args = attachSubscriptionArgs(["t-runway"], { price: 12, cadence: "monthly" });
  assert.equal(args.p_plan_label, "");
  const padded = attachSubscriptionArgs(["t-runway"], { label: "  Runway Standard  ", cadence: "monthly" });
  assert.equal(padded.p_plan_label, "Runway Standard");
});

test("attachSubscriptionArgs supports multiple tool_ids for a shared charge, same shape as a single-tool attach", () => {
  const args = attachSubscriptionArgs(["t-gem", "t-flow"], { label: "Google AI Pro (5TB)", price: 20, cadence: "monthly" });
  assert.deepEqual(args.p_tool_ids, ["t-gem", "t-flow"]);
  assert.equal(args.p_plan_label, "Google AI Pro (5TB)");
});

test("the 'matched' path (existing update_subscription_plan flow) is unaffected by the new attach helpers", () => {
  // Same assertions as the pre-existing "mapping survives a plan rename" test
  // above — re-asserted here to pin that adding toolIdByName / attach helpers
  // did not perturb resolveSubscription's matched branch.
  const r = resolveSubscription({ key: "OpenAI·ChatGPT", tools: ["ChatGPT"] }, index());
  assert.equal(r.status, "matched");
  assert.equal(r.sub.id, "s-openai");
});

test("the 'split' path is unaffected by the new attach helpers", () => {
  const r = resolveSubscription({ key: "x", tools: ["Claude Code", "ChatGPT"] }, index());
  assert.equal(r.status, "split");
  assert.equal(r.sub, null);
  assert.equal(r.candidates.length, 2);
});

test("import: a row with no subId is a fallback row, and is skipped rather than guessed onto a server charge", () => {
  const plan = planImport({ [FALLBACK_SUB.key]: { price: 12 } }, [...CLIENT_SUBS, FALLBACK_SUB], index());
  assert.equal(plan.writes.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].key, "Runway·Standard");
  assert.equal(plan.skipped[0].status, "unmatched");
  assert.match(plan.skipped[0].reason, /no server subscription/);
});

test("import: a changed price is a write, and the overwrite is reported", () => {
  const plan = planImport({ "subscription:s-anthropic": { price: 250, cadence: "monthly" } }, CLIENT_SUBS, index());
  assert.equal(plan.writes.length, 1);
  assert.deepEqual(plan.writes[0].changes, { price: 250 });
  assert.equal(plan.writes[0].subscriptionId, "s-anthropic");
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(
    { server: plan.conflicts[0].server, local: plan.conflicts[0].local },
    { server: 200, local: 250 });
});

test("import is idempotent: matching values produce no write at all", () => {
  const plan = planImport({ "subscription:s-anthropic": { price: 200, cadence: "monthly" } }, CLIENT_SUBS, index());
  assert.deepEqual(plan.writes, []);
  assert.deepEqual(plan.conflicts, []);
});

test("import: a local anchor fills the null the server has been missing", () => {
  const plan = planImport({ "subscription:s-anthropic": { price: 200, startDate: "2026-03-14" } }, CLIENT_SUBS, index());
  assert.deepEqual(plan.writes[0].changes, { billing_anchor: "2026-03-14" });
  // Filling a null is not an overwrite — nothing was destroyed.
  assert.deepEqual(plan.conflicts, []);
});

test("import: credit fields are carried, never silently dropped", () => {
  const plan = planImport({ "subscription:s-opus": { price: 129, credits: "18000", creditCost: "129" } },
    CLIENT_SUBS, index());
  assert.equal(plan.carried.length, 1);
  assert.deepEqual(plan.carried[0].fields, { credits: "18000", creditCost: "129" });
  // The price still lands; only the unmappable fields defer.
  assert.deepEqual(plan.writes[0].changes, { price: 129 });
  assert.equal(NON_SUBSCRIPTION_FIELDS.includes("credits"), true);
});

test("import: a blank price clears rather than writing zero", () => {
  const plan = planImport({ "subscription:s-anthropic": { price: "", cadence: "monthly" } }, CLIENT_SUBS, index());
  assert.deepEqual(plan.writes[0].changes, { price: null });
});

test("import ignores keys with nothing stored", () => {
  const plan = planImport({}, CLIENT_SUBS, index());
  assert.deepEqual(plan, { writes: [], skipped: [], conflicts: [], carried: [] });
  assert.equal(describePlan(plan), "0 to write");
});

test("describePlan names every category that is non-empty", () => {
  const plan = planImport({
    "subscription:s-anthropic": { price: 250 },
    [FALLBACK_SUB.key]: { price: 12 },
    "subscription:s-opus": { price: 129, credits: "18000", creditCost: "129" },
  }, [...CLIENT_SUBS, FALLBACK_SUB], index());
  const line = describePlan(plan);
  assert.match(line, /2 to write/);
  assert.match(line, /1 overwriting a server value/);
  assert.match(line, /1 skipped/);
  assert.match(line, /1 field set deferred/);
});

// -----------------------------------------------------------------------------
// Inline plan editing (TT-060)
// -----------------------------------------------------------------------------
// Sean's real HeyGen row, read from the local store 2026-08-24. Annual, because
// the annual case is the one that was broken and the one that motivated the lane.
const HEYGEN = {
  id: "28228a05-28a2-49da-872b-484fdcd69565", label: "HeyGen Creator", cadence: "annual",
  price: "288.00", catalog_plan_id: "creator", catalog_as_of: "2026-08-10",
  is_override: false, billing_anchor: "2026-01-08", managed_via: "provider_direct",
};
const CREATOR = { id: "creator", label: "Creator — $29/mo · $288/yr", price: 29, priceYr: 288 };

test("the plan editor seeds from the server when the local draft is empty — the post-cutover state", () => {
  // tokentool.subCost is absent on any profile that never edited a plan here,
  // which after the cutover is a fresh profile. Every field below rendered
  // blank while the drawer one line above read "$288.00/yr" off the server.
  const seed = planEditorSeed(HEYGEN, {});
  assert.equal(seed.cadence, "annual");        // was "monthly", with Yearly disabled
  assert.equal(seed.priceYr, "288.00");        // was ""
  assert.equal(seed.planId, "creator");        // was "pick a plan…"
  assert.equal(seed.startDate, "2026-01-08");  // was ""
  assert.equal(seed.label, "HeyGen Creator");
});

test("a local draft still wins over the server — the editor shows what you typed", () => {
  const seed = planEditorSeed(HEYGEN, { priceYr: "249", cadence: "annual" });
  assert.equal(seed.priceYr, "249");
  assert.equal(seed.planId, "creator", "untouched fields keep the server's value");
});

test("a prepaid wallet stays prepaid across confFromSubscription, planEditorSeed, and subscriptionPatchFromConf", () => {
  const wallet = { ...HEYGEN, cadence: "none", billing_anchor: null };
  assert.equal(confFromSubscription(wallet).cadence, "none", "read helper preserves prepaid cadence");
  assert.equal(planEditorSeed(wallet, {}).cadence, "none", "editor preserves prepaid cadence");
  assert.deepEqual(
    subscriptionPatchFromConf({ cadence: "none", price: 50, startDate: "2026-01-01" }),
    { cadence: "none", price: null },
    "write helper keeps prepaid price and billing_anchor cleared",
  );
});

test("planEditorSeed on a row with no server subscription is just the draft", () => {
  assert.deepEqual(planEditorSeed(null, { price: "20", cadence: "monthly" }),
    { price: "20", cadence: "monthly" });
});

test("price provenance: a charge matching the catalog reads as the catalog's, with its verified date", () => {
  const p = priceProvenance({ server: HEYGEN, plan: CREATOR, meta: { verifiedOn: "2026-08-10" }, cadence: "annual" });
  assert.equal(p.source, "catalog");
  assert.equal(p.catalogPrice, 288);
  assert.equal(p.verifiedOn, "2026-08-10");
});

test("price provenance: is_override false does NOT mean the number is the catalog's", () => {
  // The flag is derived as `catalog_plan_id is null` (migrations 33/34), so it
  // records "was a plan picked", not "is this number yours". Editing the price
  // while keeping the catalog plan leaves it false — rendering that as "the
  // catalog's price" would state the opposite of the truth.
  const edited = { ...HEYGEN, price: "249.00" };          // is_override still false
  const p = priceProvenance({ server: edited, plan: CREATOR, meta: { verifiedOn: "2026-08-10" }, cadence: "annual" });
  assert.equal(p.source, "diverged", "not 'catalog' — the number no longer matches what the catalog publishes");
  assert.equal(p.paid, 249);
  assert.equal(p.catalogPrice, 288, "the catalog's figure stays visible next to yours");
});

test("price provenance: a real override reads as yours and claims no catalog date", () => {
  const p = priceProvenance({ server: { ...HEYGEN, is_override: true, catalog_plan_id: null }, plan: null, cadence: "annual" });
  assert.equal(p.source, "yours");
  assert.equal(p.catalogPrice, null);
  assert.equal(p.verifiedOn, null, "no catalog plan backs it, so there is no verified date to show");
});

test("price provenance: a price-less catalog plan never fabricates a comparison", () => {
  // Migration 40 added priceUnpublished for plans whose vendor publishes no
  // usable monthly figure. The label may still read "Pro — $8/mo billed
  // yearly"; that is prose, not an assertion.
  const suno = { id: "pro", label: "Pro — $8/mo billed yearly", priceUnpublished: true };
  const p = priceProvenance({ server: HEYGEN, plan: suno, meta: { verifiedOn: "2026-08-24" }, cadence: "annual" });
  assert.equal(p.source, "yours");
  assert.equal(p.catalogPrice, null);
});

test("price provenance compares the figure for the row's OWN billing period", () => {
  // Creator is $29/mo or $288/yr. An annual row paying 288 matches; a monthly
  // row paying 288 does not, and must not be told it matches.
  assert.equal(priceProvenance({ server: HEYGEN, plan: CREATOR, cadence: "annual" }).source, "catalog");
  assert.equal(priceProvenance({ server: { ...HEYGEN, cadence: "monthly" }, plan: CREATOR, cadence: "monthly" }).source, "diverged");
});

test("price provenance compares to the cent, not by float identity", () => {
  const google = { id: "pro", label: "AI Pro", price: 19.99 };
  const row = { label: "Google AI Pro", cadence: "monthly", price: "19.99", catalog_plan_id: "pro", is_override: false };
  assert.equal(priceProvenance({ server: row, plan: google, cadence: "monthly" }).source, "catalog");
});

test("price provenance on a row with no server subscription is null, not a guess", () => {
  assert.equal(priceProvenance({ server: null, plan: CREATOR, cadence: "monthly" }), null);
});

test("renaming a plan declares a correction, so it amends the open period instead of forking it", () => {
  // The DB trigger counts `label` as material (migration 32:149-155); the
  // client's materialDiff never did. Left alone, a rename forks the chain and
  // stamps the new period 'price_change' at an unchanged price.
  const conf = { ...confFromSubscription(HEYGEN), label: "HeyGen Creator (annual)" };
  assert.equal(planEditIntent(HEYGEN, conf), "correction");
});

test("a price change is never silently downgraded to a correction — the caller still gets asked", () => {
  const conf = { ...confFromSubscription(HEYGEN), priceYr: 249 };
  assert.equal(planEditIntent(HEYGEN, conf), null);
  // and neither is a rename that ALSO moves the money
  const both = { ...confFromSubscription(HEYGEN), priceYr: 249, label: "HeyGen Creator (annual)" };
  assert.equal(planEditIntent(HEYGEN, both), null);
});

test("an edit that changes nothing material asks for nothing", () => {
  assert.equal(planEditIntent(HEYGEN, confFromSubscription(HEYGEN)), null);
});

test("a cadence or plan move is a real change, not a rename", () => {
  assert.equal(planEditIntent(HEYGEN, { ...confFromSubscription(HEYGEN), cadence: "monthly", price: 29, label: "x" }), null);
  assert.equal(planEditIntent(HEYGEN, { ...confFromSubscription(HEYGEN), planId: "pro", label: "x" }), null);
});

test("a blank label is not a rename — it never reaches the RPC's empty-label guard as an intent", () => {
  assert.equal(planEditIntent(HEYGEN, { ...confFromSubscription(HEYGEN), label: "   " }), null);
});

// -----------------------------------------------------------------------------
// Drawer v4 — the period chain drawn left-to-right
// -----------------------------------------------------------------------------
const CHAIN = [
  { id: "p1", subscription_id: "s", label: "HeyGen Creator", price: "288.00", cadence: "annual",
    started_on: "2026-01-08", ended_on: "2026-08-24", reason: "initial" },
  { id: "p2", subscription_id: "s", label: "HeyGen Creator", price: "249.00", cadence: "annual",
    started_on: "2026-08-25", ended_on: null, reason: "price_change" },
];

test("the ribbon orders periods oldest-first and marks the one still running", () => {
  const segs = periodRibbon([CHAIN[1], CHAIN[0]], "2026-09-01");
  assert.deepEqual(segs.map(s => s.startedOn), ["2026-01-08", "2026-08-25"]);
  assert.deepEqual(segs.map(s => s.open), [false, true]);
  assert.equal(segs[0].unbounded, true, "the initial period is unbounded to the left (migration 32)");
  assert.equal(segs[1].unbounded, false);
});

test("ribbon widths are proportional to the days each period actually covers", () => {
  const segs = periodRibbon(CHAIN, "2026-09-01");
  assert.equal(segs[0].days, 229);
  assert.equal(segs[1].days, 8);
  assert.ok(segs[0].weight > segs[1].weight, "the long initial period is the wider segment");
  assert.ok(Math.abs(segs.reduce((n, s) => n + s.weight, 0) - 100) < 0.01, "widths total 100%");
});

test("a period that started today is one day wide, never zero", () => {
  const sameDay = [{ id: "p", subscription_id: "s", price: "20", started_on: "2026-09-01", ended_on: null, reason: "initial" }];
  const segs = periodRibbon(sameDay, "2026-09-01");
  assert.equal(segs[0].days, 1);
  assert.equal(segs[0].weight, 100);
});

test("a short current period still gets a readable share of the ribbon", () => {
  // 229 days against 8 would render today's period at 3% — unreadable, and it
  // is the one being edited.
  const segs = periodRibbon(CHAIN, "2026-09-01");
  assert.ok(segs[1].weight >= 7.5, `current period got ${segs[1].weight}% — too thin to read`);
});

test("an empty chain draws nothing rather than inventing a segment", () => {
  assert.deepEqual(periodRibbon([], "2026-09-01"), []);
  assert.deepEqual(periodRibbon(null, "2026-09-01"), []);
});

test("a sound chain reports no faults", () => {
  assert.deepEqual(periodChainFaults(periodRibbon(CHAIN, "2026-09-01")), []);
});

test("the ribbon names a gap, an overlap, and a missing open period", () => {
  const gapped = periodRibbon([CHAIN[0], { ...CHAIN[1], started_on: "2026-09-01" }], "2026-09-10");
  assert.deepEqual(periodChainFaults(gapped), ["gap 2026-08-25 → 2026-09-01"]);

  const overlapped = periodRibbon([CHAIN[0], { ...CHAIN[1], started_on: "2026-08-01" }], "2026-09-10");
  assert.ok(periodChainFaults(overlapped).some(f => f.startsWith("overlap")));

  const closed = periodRibbon([CHAIN[0], { ...CHAIN[1], ended_on: "2026-08-31" }], "2026-09-10");
  assert.deepEqual(periodChainFaults(closed), ["no open period"]);
});

test("a credit balance renders as a whole number, never a raw numeric string", () => {
  // Postgres numeric arrives as text: "579.0000". +"579.0000" IS an integer, so
  // an isInteger branch hands the raw text through and the dial reads 579.0000.
  const shown = (v) => (v != null && isFinite(+v) ? Math.round(+v) : null);
  assert.equal(shown("579.0000"), 579);
  assert.equal(shown("587.0000"), 587);
  assert.equal(shown(412.6), 413);
  assert.equal(shown(null), null);
  assert.equal(shown("not a number"), null);
});

test("a credit pool with a grant draws a proportional cycle bar", () => {
  const m = creditCycleModel({ remaining: "412.0000", allotment: "587.0000", unit: "credits", label: "monthly credits" });
  assert.equal(m.remaining, 412);
  assert.equal(m.allotment, 587);
  assert.equal(m.pct, 70.19);
  assert.equal(m.over, false);
  assert.equal(m.unit, "credits");
});

test("a pool with no grant draws no percentage — the denominator is not invented", () => {
  // HeyGen's rollover bucket is a real balance with no allotment. Migration 41
  // exists because a previous version made a denominator up.
  const m = creditCycleModel({ remaining: "1119.0000", allotment: null, unit: "credits", label: "rollover credits" });
  assert.equal(m.remaining, 1119);
  assert.equal(m.allotment, null);
  assert.equal(m.pct, null);
});

test("a pool above its grant caps the bar instead of overflowing the track", () => {
  const m = creditCycleModel({ remaining: 1579, allotment: 1500, unit: "credits" });
  assert.equal(m.pct, 100);
  assert.equal(m.over, true, "over-grant is a real state — rollover stacks on the refill");
});

test("a pool with no reading yet draws nothing rather than zero", () => {
  const m = creditCycleModel({ remaining: null, allotment: 500, unit: "credits" });
  assert.equal(m.pct, null);
  assert.equal(m.remaining, null);
});

test("credit cycle model reports the unit it was measured in", () => {
  assert.equal(creditCycleModel({ remaining: 39.42, allotment: null, unit: "usd" }).unit, "usd");
  assert.equal(creditCycleModel({ remaining: 1, allotment: 2, unit: "credits" }).unit, "credits");
  assert.equal(creditCycleModel(null), null);
});

test("credit amounts are whole numbers; dollar amounts keep their cents", () => {
  assert.equal(formatPoolAmount("1119.0000", "credits"), "1119");
  assert.equal(formatPoolAmount("587.0000", "credits"), "587");
  assert.equal(formatPoolAmount(412.6, "credits"), "413");
  assert.equal(formatPoolAmount("39.4200", "usd"), "39.42");
  assert.equal(formatPoolAmount(40, "usd"), "40.00");
});

test("a pool amount that is not a number formats to empty, never to zero", () => {
  assert.equal(formatPoolAmount(null, "credits"), "");
  assert.equal(formatPoolAmount("", "credits"), "");
  assert.equal(formatPoolAmount("  ", "usd"), "");
  assert.equal(formatPoolAmount("abc", "credits"), "");
  assert.equal(formatPoolAmount(0, "credits"), "0", "a genuine zero balance is still a reading");
});

test("a canceled subscription has zero open periods, and that is not a fault", () => {
  // migration 43 closes the open period on cancel so windows after it cost 0.
  // Reporting "no open period" there would flag every plan the user ever ended.
  const closed = periodRibbon([{ ...CHAIN[0], ended_on: "2026-06-15" }], "2026-09-01");
  assert.deepEqual(periodChainFaults(closed, "canceled"), []);
  assert.deepEqual(periodChainFaults(closed, "active"), ["no open period"]);
  assert.deepEqual(periodChainFaults(closed), ["no open period"], "active is the default");
});

test("a canceled subscription that still has an open period IS a fault", () => {
  // The inverse: cancel is supposed to close the chain. An open period on a
  // canceled row means the cancel half-applied and it is still accruing cost.
  const stillOpen = periodRibbon(CHAIN, "2026-09-01");
  assert.deepEqual(periodChainFaults(stillOpen, "canceled"), ["canceled but still open"]);
  assert.deepEqual(periodChainFaults(stillOpen, "active"), []);
});

test("a reactivation gap is lawful history, not a broken chain (TT-069)", () => {
  // Cancelled then reactivated: a closed initial period, a real gap, then a new
  // open period tagged 'reactivation'. The gap cost 0 and nothing before it was
  // re-billed (reactivate_subscription bounds the new period to the left), so it
  // must NOT read as a broken chain.
  const reactivated = periodRibbon([
    { id: "p1", subscription_id: "s", label: "X", price: "30.00", cadence: "monthly", started_on: "2026-06-01", ended_on: "2026-06-30", reason: "initial" },
    { id: "p2", subscription_id: "s", label: "X", price: "30.00", cadence: "monthly", started_on: "2026-08-01", ended_on: null, reason: "reactivation" },
  ], "2026-09-01");
  assert.deepEqual(periodChainFaults(reactivated, "active"), []);
  // The SAME gap before a non-reactivation period is still a broken chain — the
  // tolerance is scoped to reactivation, it does not blanket-forgive gaps.
  const brokenGap = periodRibbon([
    { id: "p1", subscription_id: "s", label: "X", price: "30.00", cadence: "monthly", started_on: "2026-06-01", ended_on: "2026-06-30", reason: "initial" },
    { id: "p2", subscription_id: "s", label: "X", price: "30.00", cadence: "monthly", started_on: "2026-08-01", ended_on: null, reason: "price_change" },
  ], "2026-09-01");
  assert.deepEqual(periodChainFaults(brokenGap, "active"), ["gap 2026-07-01 → 2026-08-01"]);
});

// ---- presetDraft (TT-082): the PLAN picker names the plan, keeps the cycle ----
import { presetDraft } from "../src/subs.js";
const OPUS_PRO  = { id: "pro",  label: "Pro — $29/mo · $348/yr",     price: 29,  priceYr: 348 };
const OPUS_MAX  = { id: "max",  label: "Max — $129/mo · $1,548/yr",  price: 129, priceYr: 1548 };
const OPUS_FREE = { id: "free", label: "Free — $0",                  price: 0 };

test("presetDraft: a stale menu label in NAME is replaced by brand + tier", () => {
  const d = presetDraft({ label: OPUS_PRO.label, cadence: "monthly" }, OPUS_MAX, "Opus", "Agent Opus", OPUS_PRO);
  assert.equal(d.label, "Opus Max");
  assert.equal(d.planId, "max");
  assert.equal(d.planIdx, null);
});

test("presetDraft: the name it generated last time is replaced too", () => {
  const d = presetDraft({ label: "Opus Pro", cadence: "monthly" }, OPUS_MAX, "Opus", "Agent Opus", OPUS_PRO);
  assert.equal(d.label, "Opus Max");
});

test("presetDraft: an empty NAME is filled", () => {
  assert.equal(presetDraft({ cadence: "monthly" }, OPUS_PRO, "Opus", "Agent Opus").label, "Opus Pro");
});

test("presetDraft: a typed name is kept", () => {
  const d = presetDraft({ label: "My Opus seat", cadence: "monthly" }, OPUS_MAX, "Opus", "Agent Opus", OPUS_PRO);
  assert.equal(d.label, "My Opus seat");
  assert.equal(d.planId, "max");
});

test("presetDraft: the new preset's own menu label counts as stale", () => {
  const d = presetDraft({ label: OPUS_MAX.label, cadence: "monthly" }, OPUS_MAX, "Opus", "Agent Opus", null);
  assert.equal(d.label, "Opus Max");
});

test("presetDraft: an annual row stays annual when the preset has a yearly price", () => {
  const d = presetDraft({ ...confFromSubscription({ ...HEYGEN }), label: "HeyGen" }, CREATOR, "HeyGen", "HeyGen");
  assert.equal(d.cadence, "annual");
  assert.equal(d.priceYr, 288);
  assert.equal(d.price, null);
});

test("presetDraft: an annual row falls back to monthly when the preset has no yearly price", () => {
  const d = presetDraft({ cadence: "annual", priceYr: 348, label: "Opus Pro" }, OPUS_FREE, "Opus", "Agent Opus", OPUS_PRO);
  assert.equal(d.cadence, "monthly");
  assert.equal(d.price, 0);
  assert.equal(d.priceYr, null);
});

test("presetDraft: a monthly row gets the monthly price", () => {
  const d = presetDraft({ cadence: "monthly", label: "" }, OPUS_PRO, "Opus", "Agent Opus");
  assert.deepEqual({ cadence: d.cadence, price: d.price, priceYr: d.priceYr }, { cadence: "monthly", price: 29, priceYr: null });
});

test("presetDraft: seeded parenthetical plan labels update when switching tiers", () => {
  const googlePro = planOptions("Google").find((p) => p.id === "pro");
  const googleUltra20 = planOptions("Google").find((p) => p.id === "ultra20");
  const d = presetDraft({ label: "Google AI Pro (5TB)", cadence: "monthly" }, googleUltra20, "Google", "Antigravity", googlePro);
  assert.equal(d.label, "Google AI Ultra 20×");
  assert.equal(d.planId, "ultra20");
  assert.equal(d.price, 199.99);

  const pro5 = planOptions("OpenAI").find((p) => p.id === "pro5");
  const pro20 = planOptions("OpenAI").find((p) => p.id === "pro20");
  const d2 = presetDraft({ label: "ChatGPT Pro (5× Plus)", cadence: "monthly" }, pro20, "OpenAI", "ChatGPT", pro5);
  assert.equal(d2.label, "ChatGPT Pro 200");
});

// ---- nameFieldMode (Sean 2026-09-19): the plan is the name; NAME shows only with no catalog plan ----
const MAX20 = planOptions("Anthropic").find((p) => p.id === "max20");
const GOOGLE_PRO = planOptions("Google").find((p) => p.id === "pro");

test("nameFieldMode: hidden on any catalog plan, whatever the stored label says", () => {
  assert.equal(nameFieldMode({ label: defaultPlanName("Anthropic", MAX20, "Claude Code") }, MAX20), "hidden");
  assert.equal(nameFieldMode({ label: "Claude Max 20x" }, MAX20), "hidden");
  assert.equal(nameFieldMode({ label: "" }, MAX20), "hidden");
});

test("nameFieldMode: hidden for a shared charge on a catalog plan", () => {
  assert.equal(nameFieldMode({ label: "Google AI Pro" }, GOOGLE_PRO), "hidden");
});

test("nameFieldMode: shown for a custom row, which picks no catalog preset", () => {
  assert.equal(nameFieldMode({ label: "Runway Standard" }, null), "shown");
  assert.equal(nameFieldMode({}, undefined), "shown");
});

// -----------------------------------------------------------------------------
// Restating a plan after a renewal decision (TT-084)
// -----------------------------------------------------------------------------
// Owner ruling (Sean 2026-09-13): Downgrade and Upgrade have a follow-through.
// Opus-shaped fixtures: two tiers with monthly and yearly prices.
const OPUS_API = { id: "api", label: "API / prepaid", metered: true };
const OPUS_PLANS = [OPUS_MAX, OPUS_PRO, OPUS_API];
const REVIEW = (over) => ({
  review_id: "r-1", subscription_id: "s-opus", label: "Opus Max", provider: "Opus", primary_tool: "Agent Opus",
  status: "acknowledged", decision: "downgrade", restated_at: null, decided_at: "2026-09-13T10:00:00Z",
  cadence: "monthly", price: "129.00", catalog_plan_id: "max", ...over,
});
const nameFor = (p) => `Opus ${p.label.split(" — ")[0]}`;

test("needsRestatement: only an acknowledged downgrade/upgrade with no restated_at stamp", () => {
  assert.equal(needsRestatement(REVIEW()), true);
  assert.equal(needsRestatement(REVIEW({ decision: "upgrade" })), true);
  assert.equal(needsRestatement(REVIEW({ status: "pending", decision: null })), false, "undecided");
  assert.equal(needsRestatement(REVIEW({ decision: "keep" })), false, "keep records and stops");
  assert.equal(needsRestatement(REVIEW({ decision: "cancel" })), false, "cancel records and stops");
  assert.equal(needsRestatement(REVIEW({ restated_at: "2026-09-13T11:00:00Z" })), false, "already restated");
  assert.equal(needsRestatement(null), false);
});

test("restateDraft picks the adjacent tier in the direction of the decision", () => {
  const down = restateDraft({ review: REVIEW(), plans: OPUS_PLANS, decision: "downgrade", today: "2026-09-13", nameFor });
  assert.equal(down.planId, "pro", "one tier cheaper than max");
  assert.equal(down.label, "Opus Pro");
  assert.equal(down.cadence, "monthly");
  assert.equal(down.price, 29);
  assert.equal(down.priceYr, null);
  assert.equal(down.effectiveOn, "2026-09-13", "effective date defaults to today");
  assert.deepEqual(down.choices.map((c) => c.id), ["pro", "max", "custom"], "purchasable non-metered plans by price, then custom");

  const up = restateDraft({ review: REVIEW({ decision: "upgrade", catalog_plan_id: "pro", price: "29.00" }),
    plans: OPUS_PLANS, decision: "upgrade", today: "2026-09-13", nameFor });
  assert.equal(up.planId, "max", "one tier dearer than pro");
  assert.equal(up.price, 129);
});

test("restateDraft keeps an annual row annual when the preset has a yearly price, and prefills that figure", () => {
  const server = { id: "s-opus", label: "Opus Max", cadence: "annual", price: "1548.00", catalog_plan_id: "max" };
  const d = restateDraft({ review: REVIEW(), server, plans: OPUS_PLANS, decision: "downgrade", today: "2026-09-13", nameFor });
  assert.equal(d.planId, "pro");
  assert.equal(d.cadence, "annual");
  assert.equal(d.priceYr, 348);
  assert.equal(d.price, null);
});

test("restateDraft falls back to custom carrying the current label and price when the id is unknown and nothing is adjacent", () => {
  // A hand-typed row below every catalog tier: nothing cheaper exists to downgrade to.
  const review = REVIEW({ catalog_plan_id: null, price: "10.00", label: "Opus (my deal)" });
  const d = restateDraft({ review, plans: OPUS_PLANS, decision: "downgrade", today: "2026-09-13", nameFor });
  assert.equal(d.planId, null);
  assert.equal(d.label, "Opus (my deal)");
  assert.equal(d.price, 10);
  assert.equal(d.cadence, "monthly");
  assert.equal(d.effectiveOn, "2026-09-13");
  // An unknown id with a price BETWEEN tiers still finds its neighbour by price.
  const mid = restateDraft({ review: REVIEW({ catalog_plan_id: null, price: "60.00" }), plans: OPUS_PLANS, decision: "upgrade", today: "2026-09-13", nameFor });
  assert.equal(mid.planId, "max");
  // No catalog at all: custom is the only choice.
  const bare = restateDraft({ review: REVIEW({ catalog_plan_id: null }), plans: [], decision: "upgrade", today: "2026-09-13", nameFor });
  assert.deepEqual(bare.choices.map((c) => c.id), ["custom"]);
  assert.equal(bare.price, 129);
});

test("restatePlanArgs names the review and the effective date, and drops what the RPC does not take", () => {
  const args = restatePlanArgs("r-1", { planId: "pro", label: "Opus Pro", cadence: "monthly", price: 29 }, "2026-09-13", "2026-08-10");
  assert.equal(args.p_review_id, "r-1");
  assert.equal(args.p_effective_on, "2026-09-13");
  assert.equal(args.p_label, "Opus Pro");
  assert.equal(args.p_catalog_plan_id, "pro");
  assert.equal(args.p_catalog_as_of, "2026-08-10");
  assert.equal(args.p_cadence, "monthly");
  assert.equal(args.p_price, 29);
  assert.ok(!("p_subscription_id" in args), "the RPC finds the subscription through the review");
  assert.ok(!("p_billing_anchor" in args), "a dated plan change is not a renewal; the anchor stays put");
  assert.ok(!("p_edit_intent" in args), "the RPC decides the intent itself");
  assert.deepEqual(Object.keys(args).sort(),
    ["p_cadence", "p_catalog_as_of", "p_catalog_plan_id", "p_effective_on", "p_label", "p_price", "p_review_id"]);
});

test("restatePlanArgs carries the yearly figure in p_price for an annual row", () => {
  const args = restatePlanArgs("r-1", { planId: "pro", label: "Opus Pro", cadence: "annual", price: null, priceYr: 348 }, "2026-10-01", "2026-08-10");
  assert.equal(args.p_cadence, "annual");
  assert.equal(args.p_price, 348);
  // A custom plan sends no catalog id and no catalog date.
  const custom = restatePlanArgs("r-1", { planId: null, label: "My deal", cadence: "monthly", price: "10" }, "2026-09-13", "2026-08-10");
  assert.equal(custom.p_catalog_plan_id, null);
  assert.equal(custom.p_catalog_as_of, null);
  assert.equal(custom.p_price, 10);
});

test("restateOutcome: today or earlier applies, later schedules", () => {
  assert.equal(restateOutcome({ effectiveOn: "2026-09-13", today: "2026-09-13" }), "applied");
  assert.equal(restateOutcome({ effectiveOn: "2026-09-12", today: "2026-09-13" }), "applied");
  assert.equal(restateOutcome({ effectiveOn: "2026-09-14", today: "2026-09-13" }), "scheduled");
  assert.equal(restateOutcome({ effectiveOn: "2027-01-01", today: "2026-12-31" }), "scheduled");
});

// ---- planActionState (Sean 2026-09-19): Renew / Downgrade / Cancel on every active row ----
test("planActionState: picks the reviews for the row's computed next renewal, not the soonest pending", () => {
  const renewals = [
    { review_id: "old-1", subscription_id: "gpt", renewal_on: "2026-09-30", status: "pending", decision: null },
    { review_id: "new-7", subscription_id: "gpt", renewal_on: "2026-10-19", status: "pending", decision: null },
    { review_id: "new-1", subscription_id: "gpt", renewal_on: "2026-10-19", status: "pending", decision: null },
    { review_id: "other", subscription_id: "claude", renewal_on: "2026-10-19", status: "pending", decision: null },
  ];
  const st = planActionState({ subscriptionId: "gpt", renewalOn: "2026-10-19", renewals });
  assert.deepEqual(st.reviews.map((r) => r.review_id), ["new-7", "new-1"]);
  assert.equal(st.decision, null);
});

test("planActionState: reports a decision already recorded for that renewal, the latest one winning", () => {
  const renewals = [
    { review_id: "a", subscription_id: "claude", renewal_on: "2026-10-10", status: "acknowledged", decision: "keep", decided_at: "2026-09-12T10:00:00Z" },
    { review_id: "b", subscription_id: "claude", renewal_on: "2026-10-10", status: "acknowledged", decision: "downgrade", decided_at: "2026-09-19T10:00:00Z" },
  ];
  assert.equal(planActionState({ subscriptionId: "claude", renewalOn: "2026-10-10", renewals }).decision, "downgrade");
});

test("planActionState: no server row or no renewal date yields nothing to decide", () => {
  assert.deepEqual(planActionState({ subscriptionId: null, renewalOn: "2026-10-10", renewals: [] }), { renewalOn: null, reviews: [], decision: null });
  assert.deepEqual(planActionState({ subscriptionId: "x", renewalOn: null, renewals: [] }), { renewalOn: null, reviews: [], decision: null });
});

test("onboardDraftMissing: an empty Last billed blocks Add until a date or don't know", () => {
  const draft = { planLabel: "ChatGPT Go", cadence: "monthly", lastBilled: "", dontKnow: false, managedVia: "provider_direct" };
  assert.deepEqual(onboardDraftMissing(draft), ["when it last charged you, or don't know"]);
  assert.deepEqual(onboardDraftMissing({ ...draft, lastBilled: "2026-09-01" }), []);
  assert.deepEqual(onboardDraftMissing({ ...draft, dontKnow: true }), []);
});

test("onboardDraftMissing: a prepaid tool has no billing date to ask for", () => {
  assert.deepEqual(onboardDraftMissing({ planLabel: "Credits", cadence: "none", lastBilled: "", managedVia: "other" }), []);
});

test("onboardDraftMissing: names every gap, in the order the form shows them", () => {
  assert.deepEqual(onboardDraftMissing({ planLabel: "  ", cadence: "annual", lastBilled: "", managedVia: "" }),
    ["a plan name", "who bills you", "when it last charged you, or don't know"]);
  assert.deepEqual(onboardDraftMissing(undefined),
    ["a plan name", "who bills you", "when it last charged you, or don't know"]);
});

test("partitionSubscriptions splits active and canceled rows without losing order", () => {
  const rows = [
    { key: "a", status: "active" },
    { key: "b", status: "canceled" },
    { key: "c", status: "active" },
    { key: "d", status: "canceled" },
  ];
  const { active, archived } = partitionSubscriptions(rows, (r) => r.status === "canceled");
  assert.deepEqual(active.map((r) => r.key), ["a", "c"]);
  assert.deepEqual(archived.map((r) => r.key), ["b", "d"]);
});

test("archivedSubscriptionRows synthesizes canceled subscriptions whose buckets are inactive", () => {
  const rows = archivedSubscriptionRows({
    subscriptions: [
      { id: "s-active", label: "Claude Max", provider: "Anthropic", status: "active" },
      { id: "s-opus", label: "Opus Pro", provider: "Opus", status: "canceled" },
    ],
    subscriptionTools: [
      { subscription_id: "s-opus", tool_id: "t-opus", is_primary: true },
    ],
    tools: [
      { id: "t-opus", name: "Agent Opus", is_active: false },
    ],
    existingSubIds: new Set(["s-active"]),
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, "subscription:s-opus");
  assert.deepEqual(rows[0].tools, ["Agent Opus"]);
  assert.equal(rows[0].verdict, "archived");
});

test("catalogFeedInfo classifies CLI, Extension, API Key, and Manual feeds honestly", () => {
  assert.equal(catalogFeedInfo({ slug: "claude-code", name: "Claude Code", default_method: "api_endpoint" }).badge, "CLI");
  assert.equal(catalogFeedInfo({ slug: "antigravity", name: "Antigravity", default_method: "api_endpoint" }).badge, "CLI");
  // The store's ingest_method enum says browser_extension. These four presets
  // carry that value in tool_catalog (db/seed.sql); an earlier version of this
  // test fed a value the database never holds, so the badge was wrong in the app
  // while the test passed.
  for (const [slug, name] of [["gemini-app", "Gemini"], ["google-flow", "Google Flow"], ["heygen", "HeyGen"], ["agent-opus", "Agent Opus"]]) {
    const info = catalogFeedInfo({ slug, name, default_method: "browser_extension" });
    assert.equal(info.badge, "Extension", slug);
    assert.equal(info.kind, "extension", slug);
  }
  // ChatGPT's catalog row still says browser_extension, but the helper feeds it.
  assert.equal(catalogFeedInfo({ slug: "chatgpt", name: "ChatGPT", default_method: "browser_extension" }).badge, "CLI");
  assert.equal(catalogFeedInfo({ slug: "github-copilot", name: "GitHub Copilot", default_method: "api_endpoint" }).badge, "API Key");
  assert.equal(catalogFeedInfo({ slug: "suno", name: "Suno", default_method: "manual" }).badge, "Manual");
  assert.match(catalogFeedInfo({ slug: "suno", name: "Suno", default_method: "manual" }).addMessage, /manual/i);
});

test("monthlyCommitmentForSub normalizes monthly, annual, and prepaid subscriptions", () => {
  assert.equal(monthlyCommitmentForSub({ cadence: "monthly", price: 200 }, {}), 200);
  assert.equal(monthlyCommitmentForSub({ cadence: "annual", price: 240 }, {}), 20);
  assert.equal(monthlyCommitmentForSub({ cadence: "none", price: 50 }, {}), 0);
  assert.equal(monthlyCommitmentForSub(null, { cadence: "annual", priceYr: 120 }), 10);
  assert.equal(monthlyCommitmentForSub(null, { price: 25 }), 25);
});

test("heatmapDays30 produces 30 cells ending at endDay with normalized 0-4 levels", () => {
  const days = heatmapDays30([
    { day: "2026-08-01", minutes: 0, sessions: 0 },
    { day: "2026-08-15", minutes: 50, sessions: 2 },
    { day: "2026-08-30", minutes: 100, sessions: 5 },
  ], "2026-08-30");
  assert.equal(days.length, 30);
  assert.equal(days[0].day, "2026-08-01");
  assert.equal(days[29].day, "2026-08-30");
  assert.equal(days[0].level, 0);
  assert.equal(days[14].level, 3);
  assert.equal(days[29].level, 4);
});

test("heatmapDays30 falls back to sessions when minutes are all zero (rise-derived tools)", () => {
  const days = heatmapDays30([
    { day: "2026-08-10", minutes: 0, sessions: 1 },
    { day: "2026-08-20", minutes: 0, sessions: 3 },
    { day: "2026-08-30", minutes: 0, sessions: 6 },
  ], "2026-08-30");
  assert.equal(days[9].level, 1);
  assert.equal(days[19].level, 3);
  assert.equal(days[29].level, 4);
  assert.equal(days[0].level, 0);
});

test("poolForPurchase picks the purchasable pool whatever order the pools arrive in", async () => {
  const { poolForPurchase } = await import("../src/subs.js");
  const codex = { label: "codex credits", purchasable: false };
  const resets = { label: "reset credits", purchasable: false };
  const usage = { label: "usage credits", purchasable: true };
  for (const order of [[codex, resets, usage], [usage, codex, resets], [resets, usage, codex]]) {
    assert.equal(poolForPurchase(order), usage);
  }
  // More than one purchasable pool: the label decides, not the order.
  const topUp = { label: "top-up credits", purchasable: true };
  assert.equal(poolForPurchase([usage, topUp]), topUp);
  assert.equal(poolForPurchase([topUp, usage]), topUp);
  // None to buy into: the caller creates the pool.
  assert.equal(poolForPurchase([codex, resets]), null);
  assert.equal(poolForPurchase([]), null);
  assert.equal(poolForPurchase(null), null);
});
