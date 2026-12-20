import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planOptions, CATALOG_AS_OF, CATALOG, planMeta, purchasablePlans, resolvePlan,
  planTier, defaultPlanName, catalogAsOf,
} from "../src/catalog.js";

// The catalog is the accurate per-tool plan list (TT-036 requirement #1).
// These tests lock in the corrections the pricing research found against the
// old hardcoded PROVIDER_PLANS, so a regression can't silently reintroduce a
// wrong price. Each planOptions() row stays shape-compatible with the Settings
// dropdown: { label, price?, metered? }.

const find = (provider, re) => planOptions(provider).find((p) => re.test(p.label));

test("catalog is stamped with an as_of date", () => {
  assert.equal(typeof CATALOG_AS_OF, "string");
  assert.match(CATALOG_AS_OF, /^\d{4}-\d{2}-\d{2}$/);
});

test("Anthropic dropdown now carries Max 5x and Max 20x (were missing)", () => {
  const max5 = find("Anthropic", /Max 5x/i);
  const max20 = find("Anthropic", /Max 20x/i);
  assert.ok(max5, "Max 5x must be a plan option");
  assert.ok(max20, "Max 20x must be a plan option");
  assert.equal(max5.price, 100);
  assert.equal(max20.price, 200);
});

test("Anthropic Team is $25, not the old $30", () => {
  const team = find("Anthropic", /Team/i);
  assert.ok(team);
  assert.equal(team.price, 25);
});

test("Anthropic Pro carries the annual price ($200/yr)", () => {
  const pro = find("Anthropic", /^Pro/i);
  assert.equal(pro.price, 20);
  assert.equal(pro.priceYr, 200);
});

test("Agent Opus carries Max at $129 (old catalog only had Pro $19)", () => {
  const max = find("Opus", /Max/i);
  assert.ok(max);
  assert.equal(max.price, 129);
  const pro = find("Opus", /Pro/i);
  assert.equal(pro.price, 29); // corrected from $19
});

test("Google AI Pro is $19.99 and AI Plus $4.99 (old catalog said 'AI Premium $20')", () => {
  const pro = find("Google", /AI Pro/i);
  const plus = find("Google", /AI Plus/i);
  assert.equal(pro.price, 19.99);
  assert.equal(plus.price, 4.99);
});

test("OpenAI dropdown includes Go at $8 and both Pro tiers", () => {
  assert.equal(find("OpenAI", /Go/i).price, 8);
  assert.ok(find("OpenAI", /Pro.*100|100.*Pro/i) || planOptions("OpenAI").some((p) => p.price === 100));
  assert.ok(planOptions("OpenAI").some((p) => p.price === 200));
});

test("HeyGen Creator is $29/mo with a $288/yr annual", () => {
  const creator = find("HeyGen", /Creator/i);
  assert.equal(creator.price, 29);
  assert.equal(creator.priceYr, 288);
});

test("planOptions returns [] for an unknown provider (caller falls back to DEFAULT_PLANS)", () => {
  assert.deepEqual(planOptions("NoSuchVendor"), []);
});

test("every plan option is dropdown-shaped: a label plus a price, metered, or an explicit unpublished marker", () => {
  // Three shapes are legitimate, and the third is not a loophole:
  //   price          — a number read off the vendor's page
  //   metered:true   — usage-billed, so there is no fixed monthly figure
  //   priceUnpublished:true — the vendor publishes NO usable monthly price.
  //     Suno prints only its annual-billing monthly equivalent and never the
  //     month-to-month rate; Descript Enterprise is quoted per team. Recording a
  //     derived number would break this file's no-guessed-numbers rule, and
  //     silently dropping the tier would misrepresent what you can buy. The row
  //     ships with its label carrying the billing basis and the user enters what
  //     they actually pay.
  for (const provider of Object.keys(CATALOG)) {
    for (const p of planOptions(provider)) {
      assert.equal(typeof p.label, "string");
      assert.ok(p.label.length > 0);
      assert.ok(p.metered === true || typeof p.price === "number" || p.priceUnpublished === true,
        `${provider} · ${p.label} needs a numeric price, metered:true, or priceUnpublished:true`);
    }
  }
});

test("a priceUnpublished plan never also carries a price — the marker must not mask a real figure", () => {
  for (const provider of Object.keys(CATALOG)) {
    for (const p of planOptions(provider)) {
      if (p.priceUnpublished) {
        assert.equal(p.price, undefined, `${provider} · ${p.label} claims no published price but has one`);
        assert.equal(p.priceYr, undefined, `${provider} · ${p.label} claims no published price but has an annual one`);
      }
    }
  }
});

// --- TT-041 (2026-08-10) -----------------------------------------------------
// The corrections below were wrong in shipped code before this sweep. Each test
// names the specific error so a regression can't quietly reintroduce it.

test("every plan has a unique id — ids are the key a saved selection resolves by", () => {
  for (const provider of Object.keys(CATALOG)) {
    const ids = planOptions(provider).map((p) => p.id);
    assert.ok(ids.every((id) => typeof id === "string" && id.length > 0),
      `${provider} has a plan with no id`);
    assert.equal(new Set(ids).size, ids.length, `${provider} has duplicate plan ids`);
  }
});

test("xAI carries the SuperGrok tiers — the old catalog only had X Premium", () => {
  const labels = planOptions("xAI").map((p) => p.label);
  assert.ok(labels.some((l) => /SuperGrok: \$30/.test(l)), "SuperGrok $30 must exist");
  assert.ok(labels.some((l) => /SuperGrok Plus: \$100/.test(l)), "SuperGrok Plus $100 must exist");
  // X Premium rows stay (they're real, and bundle Grok) but must say so.
  assert.ok(labels.every((l) => !/^Premium/.test(l)), "X Premium rows must be labelled as X Premium");
  // Heavy's price is unknown — a guessed number is worse than a missing row.
  assert.ok(!labels.some((l) => /Heavy/i.test(l)), "SuperGrok Heavy must stay out until its price is known");
});

test("Cloudflare monthly is $25/$250 — the old catalog shipped the annual rates as monthly", () => {
  const pro = find("Cloudflare", /^Pro/i);
  const biz = find("Cloudflare", /^Business/i);
  assert.equal(pro.price, 25);
  assert.equal(pro.priceYr, 240);
  assert.equal(biz.price, 250);
  assert.equal(biz.priceYr, 2400);
});

test("GitHub Copilot carries Pro+ and Max with dollar-denominated credits", () => {
  assert.equal(find("GitHub", /Pro\+/).price, 39);
  assert.equal(find("GitHub", /Max/).price, 100);
  assert.match(find("GitHub", /Copilot Pro:/).quota, /\$15/);
});

test("Cursor carries Pro+ and Ultra (were missing entirely)", () => {
  assert.equal(find("Cursor", /Pro\+/).price, 60);
  assert.equal(find("Cursor", /Ultra/).price, 200);
});

test("Runway has Max, and Unlimited survives as retired with its migration date", () => {
  const max = find("Runway", /^Max/);
  assert.equal(max.price, 95);
  const unl = find("Runway", /Unlimited/);
  assert.equal(unl.availability, "retired");
  assert.equal(unl.migratesTo, "max");
  assert.equal(unl.migratesOn, "2026-09-01");
  // A retired plan must not be offered to someone picking a plan today.
  assert.ok(!purchasablePlans("Runway").some((p) => p.id === "unlimited"));
  assert.ok(purchasablePlans("Runway").some((p) => p.id === "max"));
});

test("Agent Opus and OpusClip are separate products, not one conflated entry", () => {
  // Agent Opus cites the /agent pricing page; OpusClip cites the bare one. The
  // old entry cited both as a single source, which is what conflated them.
  assert.match(CATALOG["Opus"].source, /opus\.pro\/agent/);
  assert.match(CATALOG["OpusClip"].source, /^opus\.pro\/pricing$/);
  assert.equal(find("OpusClip", /Starter/).price, 15); // minutes, not Agent credits
});

test("planMeta resolves provider defaults and per-plan overrides", () => {
  const official = planMeta("Anthropic", find("Anthropic", /^Pro/i));
  assert.equal(official.provenance, "official");
  // The provider's own stamp, whatever date it carries today.
  assert.equal(official.verifiedOn, CATALOG.Anthropic.verifiedOn);
  assert.match(official.verifiedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(official.availability, "open");
  // A plan's own date wins over its provider's (Business was re-read on docs.github.com on 2026-12-19).
  const business = planMeta("GitHub", find("GitHub", /Business/));
  assert.equal(business.verifiedOn, "2026-12-19");
  assert.notEqual(business.verifiedOn, CATALOG.GitHub.verifiedOn);

  // HeyGen's upper Pro tiers could not be reconfirmed — they must say so even
  // though the provider's own sweep was official.
  const stale = planMeta("HeyGen", find("HeyGen", /Pro 2,000/));
  assert.equal(stale.provenance, "unverified");
});

test("resolvePlan prefers id, then label, and only then the legacy index", () => {
  const plans = planOptions("Cursor");
  const ultra = plans.find((p) => p.id === "ultra");

  assert.equal(resolvePlan(plans, { planId: "ultra" }), ultra);
  assert.equal(resolvePlan(plans, { label: ultra.label }), ultra);
  // A stale index still resolves rather than returning nothing.
  assert.equal(resolvePlan(plans, { planIdx: 0 }), plans[0]);
  // The id wins even when a stale index disagrees — this is the bug the
  // 2026-08-10 catalog edits would otherwise have caused.
  assert.equal(resolvePlan(plans, { planId: "ultra", planIdx: 0 }), ultra);
  assert.equal(resolvePlan(plans, {}), null);
  assert.equal(resolvePlan([], { planId: "ultra" }), null);
});

// --- TT-051: the onboarding form's two name fields ---------------------------
// planTier/defaultPlanName exist because the form has a "Plan" picker and a
// free-text "Plan name" and they feed ONE string, not two columns: tools.plan
// is the ledger's grouping key (derive.js subscriptionKey), so it gets the same
// name subscriptions.label does. These lock the derivation the field defaults to.

test("planTier strips the price half of a catalog label (both current ': ' and legacy ' — ')", () => {
  assert.equal(planTier("Pro: $20/mo · $192/yr"), "Pro");
  assert.equal(planTier("Pro — $20/mo · $192/yr"), "Pro");
  assert.equal(planTier("Max 20x: $200/mo"), "Max 20x");
  assert.equal(planTier("AI Pro: $19.99/mo · 5 TB"), "AI Pro");
  assert.equal(planTier("Pro 1,000 cr: $49/mo · $488/yr"), "Pro 1,000 cr");
});

test("resolvePlan matches legacy em-dash labels saved before 0.2.0", () => {
  const plans = planOptions("Cursor");
  const resolved = resolvePlan(plans, { label: "Pro — $20/mo · $192/yr" });
  assert.equal(resolved?.id, "pro");
});

test("planTier leaves a label that carries no price alone", () => {
  assert.equal(planTier("API / prepaid"), "API / prepaid");
  assert.equal(planTier("API / prepaid — never expires"), "API / prepaid");
});

test("planTier is empty for nothing, never the string 'undefined'", () => {
  assert.equal(planTier(null), "");
  assert.equal(planTier(undefined), "");
  assert.equal(planTier("   "), "");
});

test("defaultPlanName is brand + tier — the shape the live rows hold", () => {
  assert.equal(defaultPlanName("Cursor", "Pro — $20/mo · $192/yr"), "Cursor Pro");
  assert.equal(defaultPlanName("Perplexity", "Max — $200/mo · $2,000/yr"), "Perplexity Max");
  assert.equal(defaultPlanName("Runway", "Standard — $15/mo · $144/yr"), "Runway Standard");
});

test("defaultPlanName reaches the vendor's real product name", () => {
  // Both of these are what the vendor actually sells the plan as — the tier
  // alone ("Copilot Pro", "AI Pro") is not the name anyone would recognise.
  assert.equal(defaultPlanName("GitHub", "Copilot Pro — $10/mo"), "GitHub Copilot Pro");
  assert.equal(defaultPlanName("Google", "AI Pro — $19.99/mo · 5 TB"), "Google AI Pro");
});

test("defaultPlanName does not repeat a brand the tier already carries", () => {
  // Defensive: no catalog row exercises this today, but a vendor that puts its
  // own name in a tier would otherwise stutter ("Cursor Cursor Pro").
  assert.equal(defaultPlanName("Cursor", "Cursor Pro — $20/mo"), "Cursor Pro");
  assert.equal(defaultPlanName("Mistral", "Mistral Large — $9/mo"), "Mistral Large");
});

test("defaultPlanName resolves the provider alias, so Cursor is not Anysphere", () => {
  assert.equal(defaultPlanName("Anysphere", "Pro — $20/mo · $192/yr"), "Cursor Pro");
});

test("defaultPlanName accepts a catalog plan object, not just its label", () => {
  const pro = planOptions("Cursor").find((p) => p.id === "pro");
  assert.ok(pro, "Cursor Pro must be a catalog plan");
  assert.equal(defaultPlanName("Cursor", pro), "Cursor Pro");
});

test("defaultPlanName degrades to whichever half it has", () => {
  assert.equal(defaultPlanName("Mistral", null), "Mistral");
  assert.equal(defaultPlanName("", "Pro — $14.99/mo"), "Pro");
});

// The 8 catalog tools with no subscription yet — the ones the onboarding form
// exists to add. (provider, name) are the real tool_catalog values; the plan is
// a tier a user would plausibly pick. This is the table both the form and the
// helper are judged against, so a regression in either shows up as a bad name.
const ONBOARDABLE = [
  { slug: "cursor",         name: "Cursor",             provider: "Anysphere",  plan: "Pro — $20/mo · $192/yr",     expect: "Cursor Pro" },
  { slug: "deepseek",       name: "DeepSeek API",       provider: "DeepSeek",   plan: "API / prepaid — never expires", expect: "DeepSeek API / prepaid" },
  { slug: "github-copilot", name: "GitHub Copilot",     provider: "GitHub",     plan: "Copilot Pro — $10/mo",       expect: "GitHub Copilot Pro" },
  { slug: "grok",           name: "Grok / xAI API",     provider: "xAI",        plan: "SuperGrok — $30/mo",         expect: "xAI SuperGrok" },
  { slug: "kling-fal",      name: "Kling (via fal.ai)", provider: "fal.ai",     plan: "API / prepaid",              expect: "Kling API / prepaid" },
  { slug: "mistral",        name: "Mistral",            provider: "Mistral",    plan: "Pro — $14.99/mo",            expect: "Mistral Pro" },
  { slug: "perplexity-api", name: "Perplexity API",     provider: "Perplexity", plan: "Pro — $20/mo · $200/yr",     expect: "Perplexity Pro" },
  { slug: "runway",         name: "Runway",             provider: "Runway",     plan: "Standard — $15/mo · $144/yr", expect: "Runway Standard" },
];

for (const t of ONBOARDABLE) {
  test(`defaultPlanName names ${t.slug} "${t.expect}"`, () => {
    assert.equal(defaultPlanName(t.provider, t.plan, t.name), t.expect);
  });
}

test("no onboardable tool stutters a word", () => {
  for (const t of ONBOARDABLE) {
    const words = defaultPlanName(t.provider, t.plan, t.name).toLowerCase().split(/\s+/);
    assert.equal(new Set(words).size, words.length, `${t.slug} repeats a word: ${words.join(" ")}`);
  }
});

test("a hosted tool keeps its own name, not the platform that bills it", () => {
  // fal.ai bills for Kling, so the provider is the host — the product name
  // survives only in tool_catalog.name. This is the case the provider-only
  // rule got wrong.
  assert.equal(defaultPlanName("fal.ai", "API / prepaid", "Kling (via fal.ai)"), "Kling API / prepaid");
  assert.equal(defaultPlanName("fal.ai", "API / prepaid"), "fal.ai API / prepaid");
});

test("defaultPlanName without a tool name still behaves as before", () => {
  // The third argument is optional; the provider is assumed to be the brand.
  assert.equal(defaultPlanName("Cursor", "Pro — $20/mo · $192/yr"), "Cursor Pro");
  assert.equal(defaultPlanName("Anysphere", "Pro — $20/mo · $192/yr"), "Cursor Pro");
});

test("catalogAsOf gives a plan's own verified date when it has one, else its provider's", () => {
  for (const [key, entry] of Object.entries(CATALOG)) {
    for (const plan of entry.plans) {
      assert.equal(catalogAsOf(key, plan.id), planMeta(key, plan).verifiedOn, `${key}/${plan.id}`);
    }
    assert.equal(catalogAsOf(key), entry.verifiedOn ?? CATALOG_AS_OF, key);
    assert.equal(catalogAsOf(key, "no-such-plan"), entry.verifiedOn ?? CATALOG_AS_OF, key);
  }
  const own = Object.entries(CATALOG).flatMap(([k, e]) => e.plans.filter((p) => p.verifiedOn && p.verifiedOn !== e.verifiedOn).map((p) => `${k}/${p.id}`));
  assert.ok(own.length > 0, "the catalog has at least one plan verified on its own day");
});

test("defaultPlanName preserves distinct plan.name suffixes like AI Ultra 20× and Pro 200", () => {
  const ultra20 = planOptions("Google").find((p) => p.id === "ultra20");
  const ultra5 = planOptions("Google").find((p) => p.id === "ultra5");
  const pro20 = planOptions("OpenAI").find((p) => p.id === "pro20");
  assert.equal(defaultPlanName("Google", ultra20, "Antigravity"), "Google AI Ultra 20×");
  assert.equal(defaultPlanName("Google", ultra5, "Antigravity"), "Google AI Ultra 5×");
  assert.equal(defaultPlanName("OpenAI", pro20, "ChatGPT"), "ChatGPT Pro 200");
});
