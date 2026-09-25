import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import * as derive from "../src/derive.js";
import * as subs from "../src/subs.js";

const appSource = () => readFileSync(resolve("dashboard/src/app.js"), "utf8");
const htmlSource = () => readFileSync(resolve("dashboard/index.html"), "utf8");
const desktopShellSource = () => readFileSync(resolve("desktop/src-tauri/src/lib.rs"), "utf8");

function matchingDivClose(source, openAt) {
  const tags = [...source.matchAll(/<\/?div\b[^>]*>/g)];
  let depth = 0;
  for (const tag of tags) {
    if (tag.index < openAt) continue;
    if (tag[0].startsWith("</")) depth--;
    else depth++;
    if (depth === 0) return tag.index + tag[0].length;
  }
  return -1;
}

function drawerDivStructure(source, trackedStarts) {
  const depthAt = new Map();
  let depth = 0;
  let negativeDepth = false;
  for (const tag of source.matchAll(/<\/?div\b[^>]*>/g)) {
    if (Object.values(trackedStarts).includes(tag.index)) depthAt.set(tag.index, depth);
    if (tag[0].startsWith("</")) depth--;
    else depth++;
    if (depth < 0) negativeDepth = true;
  }
  return { depth, negativeDepth, depthAt };
}

function directDivClasses(source, openAt) {
  const end = matchingDivClose(source, openAt);
  const tags = [...source.slice(openAt, end).matchAll(/<\/?div\b[^>]*>/g)];
  const classes = [];
  let depth = 0;
  for (const tag of tags) {
    if (tag[0].startsWith("</")) {
      depth--;
      continue;
    }
    if (depth === 1) classes.push(tag[0].match(/class="([^"]+)"/)?.[1] ?? "");
    depth++;
  }
  return classes;
}

test("activity ring always produces 30 chronological segments", () => {
  assert.equal(typeof derive.settingsActivityRingModel, "function");
  const model = derive.settingsActivityRingModel([
    { day: "2026-08-17", minutes: 0 },
    { day: "2026-08-18", minutes: 45 },
    { day: "2026-08-19", minutes: 120 },
  ], "2026-08-19");
  assert.equal(model.segments.length, 30);
  assert.equal(model.activeDays, 2);
  assert.deepEqual(model.segments.slice(-3).map((d) => [d.day, d.active]), [
    ["2026-08-17", false],
    ["2026-08-18", true],
    ["2026-08-19", true],
  ]);
});

test("workspace layout releases Credits for services without a credit pool", () => {
  assert.equal(typeof subs.settingsWorkspaceLayout, "function");
  assert.deepEqual(subs.settingsWorkspaceLayout({ hasCredits: true, creditOnly: false }), {
    variant: "plan-credits-timeline-notes",
    columns: ["plan-credits", "timeline", "notes"],
    activityMetric: "days-used",
  });
  assert.deepEqual(subs.settingsWorkspaceLayout({ hasCredits: false, creditOnly: false }), {
    variant: "plan-timeline-notes",
    columns: ["plan", "timeline", "notes"],
    activityMetric: "days-used",
  });
  assert.equal(subs.settingsWorkspaceLayout({ hasCredits: true, creditOnly: true }).activityMetric, "balance-runway");
});

test("Adjust toggles only the selected plan editor", () => {
  assert.equal(typeof subs.toggleSettingsAdjustment, "function");
  assert.equal(subs.toggleSettingsAdjustment(null, "subscription:claude"), "subscription:claude");
  assert.equal(subs.toggleSettingsAdjustment("subscription:claude", "subscription:claude"), null);
  assert.equal(subs.toggleSettingsAdjustment("subscription:chatgpt", "subscription:claude"), "subscription:claude");
});

test("localDateISO uses the requested local calendar day, not UTC slicing", () => {
  assert.equal(typeof subs.localDateISO, "function");
  const instant = new Date("2026-08-20T00:30:00Z");
  assert.equal(subs.localDateISO(instant, "America/Chicago"), "2026-08-19");
  assert.equal(subs.localDateISO(instant, "Asia/Tokyo"), "2026-08-20");
});

test("Settings notes migrate a legacy string into one dated row", () => {
  assert.equal(typeof subs.normalizeSettingsNotes, "function");
  assert.deepEqual(
    subs.normalizeSettingsNotes("  keep this context  ", "2026-08-21"),
    [{ date: "2026-08-21", text: "keep this context" }],
  );
});

test("Settings notes accumulate as separate rows", () => {
  assert.equal(typeof subs.appendSettingsNote, "function");
  const first = subs.appendSettingsNote([], "first note", "2026-08-20");
  const second = subs.appendSettingsNote(first, "second note", "2026-08-21");
  assert.deepEqual(second, [
    { date: "2026-08-21", text: "second note" },
    { date: "2026-08-20", text: "first note" },
  ]);
});

test("Settings notes stay newest-first when a retained date is older", () => {
  const existing = [
    { date: "2026-08-21", text: "newest" },
    { date: "2026-08-19", text: "oldest" },
  ];
  assert.deepEqual(subs.appendSettingsNote(existing, "middle", "2026-08-20"), [
    { date: "2026-08-21", text: "newest" },
    { date: "2026-08-20", text: "middle" },
    { date: "2026-08-19", text: "oldest" },
  ]);
});

test("blank Settings notes are a no-op", () => {
  const existing = [{ date: "2026-08-20", text: "existing" }];
  assert.equal(subs.appendSettingsNote(existing, "   ", "2026-08-21"), existing);
});

test("Settings note normalization retains stored dates", () => {
  assert.deepEqual(subs.normalizeSettingsNotes([
    { date: "2026-07-03", text: "original date" },
  ], "2026-08-21"), [
    { date: "2026-07-03", text: "original date" },
  ]);
});

test("Settings note histories merge a prior tool key into the resolved subscription key", () => {
  assert.equal(typeof subs.migrateSettingsNoteHistories, "function");
  const priorKey = "tools:tool-claude";
  const stableKey = "subscription:sub-anthropic:tools:tool-claude";
  const migrated = subs.migrateSettingsNoteHistories({
    [priorKey]: [{ date: "2026-08-19", text: "before subscription resolution" }],
    [stableKey]: [{ date: "2026-08-21", text: "after subscription resolution" }],
    unrelated: [{ date: "2026-08-20", text: "another row" }],
  }, [priorKey], stableKey, "2026-08-21");
  assert.deepEqual(migrated, {
    [stableKey]: [
      { date: "2026-08-21", text: "after subscription resolution" },
      { date: "2026-08-19", text: "before subscription resolution" },
    ],
    unrelated: [{ date: "2026-08-20", text: "another row" }],
  });
});

test("Settings note history migration keeps legacy text when the new key already has history", () => {
  const priorKey = "tools:tool-claude";
  const stableKey = "subscription:sub-anthropic:tools:tool-claude";
  assert.deepEqual(subs.migrateSettingsNoteHistories({
    [priorKey]: "legacy note",
    [stableKey]: [{ date: "2026-08-20", text: "stable note" }],
  }, [priorKey], stableKey, "2026-08-21"), {
    [stableKey]: [
      { date: "2026-08-21", text: "legacy note" },
      { date: "2026-08-20", text: "stable note" },
    ],
  });
});

test("Settings note drafts merge both keys without dropping either draft", () => {
  assert.equal(typeof subs.migrateSettingsNoteDrafts, "function");
  const priorKey = "tools:tool-claude";
  const stableKey = "subscription:sub-anthropic:tools:tool-claude";
  assert.deepEqual(subs.migrateSettingsNoteDrafts({
    [priorKey]: "prior draft",
    [stableKey]: "current draft",
    unrelated: "leave me",
  }, [priorKey], stableKey), {
    [stableKey]: "current draft\nprior draft",
    unrelated: "leave me",
  });
});

test("credit entry requires Cost and permits blank Value", () => {
  assert.equal(typeof subs.validateCreditEntry, "function");
  assert.deepEqual(subs.validateCreditEntry({ cost: "", value: "250", date: "2026-08-19" }), {
    valid: false,
    errors: { cost: "Cost is required." },
  });
  assert.deepEqual(subs.validateCreditEntry({ cost: "80", value: "", date: "2026-08-19" }), {
    valid: true,
    value: { cost: 80, creditValue: null, date: "2026-08-19" },
    errors: {},
  });
  assert.deepEqual(subs.validateCreditEntry({ cost: "80", value: "100", date: "2026-09-01" }), {
    valid: true,
    value: { cost: 80, creditValue: 100, date: "2026-09-01" },
    errors: {},
  });
});

test("unified timeline orders PLAN, CREDIT, and MONEY rows together", () => {
  assert.equal(typeof subs.unifiedSubscriptionTimeline, "function");
  const rows = subs.unifiedSubscriptionTimeline({
    periods: [{ id: "p1", label: "Pro 5x", started_on: "2026-07-01", ended_on: "2026-08-18", price: 100, cadence: "monthly" }],
    grants: [{ id: "g1", granted_on: "2026-08-19", amount: 100, unit: "credits", cost: 80, origin: "purchase" }],
    money: [{ id: "m1", date: "2026-08-20", paidUSD: 40 }],
  });
  assert.deepEqual(rows.map((row) => row.tag), ["MONEY", "CREDIT", "PLAN"]);
  assert.deepEqual(rows.map((row) => row.date), ["2026-08-20", "2026-08-19", "2026-07-01"]);
});

test("plan-change RPC arguments carry the canonical Pro 20x identity", () => {
  assert.equal(typeof subs.subscriptionPlanChangeArgs, "function");
  assert.deepEqual(subs.subscriptionPlanChangeArgs("sub-openai", {
    label: "ChatGPT Pro (20× Plus)", planId: "pro20", cadence: "monthly",
    price: 200, startDate: "2026-08-19",
  }, "change", "2026-08-10"), {
    p_subscription_id: "sub-openai",
    p_label: "ChatGPT Pro (20× Plus)",
    p_catalog_plan_id: "pro20",
    p_catalog_as_of: "2026-08-10",
    p_cadence: "monthly",
    p_price: 200,
    p_billing_anchor: "2026-08-19",
    p_edit_intent: "change",
  });
});

test("locked Settings and expanded-view labels use the approved semantics", () => {
  assert.equal(derive.COLORS.conserve, "#C084FC");
  const model = derive.ultraFocusDetailModel({
    five: { label: "5-hour window", used_percent: 10 },
    week: { label: "weekly cap", used_percent: 20 },
  }, null);
  assert.deepEqual(model.windows.map((window) => window.name), ["5-hour", "week"]);
});

test("a staged plan draft stays visible while the server still has the old plan", () => {
  assert.equal(typeof subs.subscriptionDisplayConf, "function");
  const server = { label: "ChatGPT Pro (5× Plus)", planId: "pro5", price: 100, cadence: "monthly" };
  const draft = { label: "ChatGPT Pro (20× Plus)", planId: "pro20", price: 200, cadence: "monthly" };
  assert.deepEqual(subs.subscriptionDisplayConf(server, draft, { staged: true }), draft);
  assert.deepEqual(subs.subscriptionDisplayConf(server, { credits: 500 }, {
    staged: false, extraFields: ["credits"],
  }), { ...server, credits: 500 });
});

test("partial plan drafts preserve every untouched canonical server field", () => {
  assert.equal(typeof subs.completeSubscriptionDraft, "function");
  assert.deepEqual(subs.completeSubscriptionDraft({
    label: "Max 20×",
    catalog_plan_id: "max20",
    catalog_as_of: "2026-08-01",
    cadence: "monthly",
    price: 200,
    billing_anchor: "2026-07-05",
  }, { price: 250 }), {
    label: "Max 20×",
    planId: "max20",
    catalogAsOf: "2026-08-01",
    cadence: "monthly",
    price: 250,
    startDate: "2026-07-05",
  });
});

test("migrated purchases suppress exactly one matching local ledger row", () => {
  assert.equal(typeof subs.ledgerEntriesNotBackedByGrants, "function");
  const local = [
    { id: "a", add: "money", paidUSD: "213.20", date: "2026-07-05", rollover: true },
    { id: "b", add: "money", paidUSD: "213.20", date: "2026-07-05", rollover: true },
    { id: "c", add: "money", paidUSD: "40.00", date: "2026-08-20", rollover: false },
  ];
  const grants = [{
    id: "g1", origin: "purchase", granted_on: "2026-07-05", amount: 250,
    unit: "usd", cost: 213.20,
    notes: "Imported from tokentool.ledger by migration 27.",
  }];
  assert.deepEqual(
    subs.ledgerEntriesNotBackedByGrants(local, grants).map((entry) => entry.id),
    ["b", "c"],
  );
});

test("ordinary server grants never erase an unrelated legacy ledger row", () => {
  const local = [{ id: "a", add: "money", paidUSD: "80", date: "2026-08-20" }];
  const grants = [{
    id: "g1", origin: "purchase", granted_on: "2026-08-20", amount: 100,
    unit: "credits", cost: 80, notes: "discounted credit purchase",
  }];
  assert.deepEqual(subs.ledgerEntriesNotBackedByGrants(local, grants), local);
});

test("cost-only credit purchases produce a durable server grant payload", () => {
  assert.equal(typeof subs.creditGrantInsertPayload, "function");
  assert.deepEqual(subs.creditGrantInsertPayload({
    bucketId: "bucket-1", subscriptionId: "sub-1", cost: 80,
    creditValue: null, unit: "credits", date: "2026-08-20",
  }), {
    bucket_id: "bucket-1",
    subscription_id: "sub-1",
    origin: "purchase",
    granted_on: "2026-08-20",
    amount: 80,
    unit: "usd",
    cost: 80,
    notes: "credit value not recorded",
  });
});

test("local Settings identity uses immutable subscription and tool ids", () => {
  assert.equal(typeof subs.subscriptionStorageKey, "function");
  const tools = [{ id: "tool-claude", name: "Claude Code" }];
  assert.equal(subs.subscriptionStorageKey(
    { key: "Anthropic·Max", tools: ["Claude Code"] }, { id: "sub-anthropic" }, tools,
  ), "subscription:sub-anthropic:tools:tool-claude");
  assert.equal(subs.subscriptionStorageKey(
    { key: "Anthropic·Renamed Max", tools: ["Claude Code"] }, { id: "sub-anthropic" }, tools,
  ), "subscription:sub-anthropic:tools:tool-claude");
});

test("in-flight Settings note drafts follow row-key migration", () => {
  const app = appSource();
  const migrationStart = app.indexOf("const rowKeySignature");
  const migrationEnd = app.indexOf("// Tool/pool management", migrationStart);
  const migration = app.slice(migrationStart, migrationEnd);
  assert.ok(migrationStart >= 0 && migrationEnd > migrationStart);
  // TT-058: the sources are the row's key plus every prior key its tools and
  // rollups wrote under (alias, tools:<id>, and each rollup's legacy text key).
  assert.match(migration, /const priorSources = priorSourcesFor\(s, aliases\);/);
  assert.match(migration, /const sourceKeys = \[s\.key, \.\.\.priorKeys\];/);
  assert.match(migration, /noteMigrations\.push\(\{ sourceKeys, stableKey \}\);/);
  assert.match(migration, /migrateSettingsNoteHistories\(nextNotes, sourceKeys, stableKey, localDateISO\(now\)\)/);
  assert.match(migration, /setNoteDrafts\(\(current\) => noteMigrations\.reduce\([\s\S]*?migrateSettingsNoteDrafts/s);
  const helper = app.slice(app.indexOf("const priorSourcesFor = (s, aliases) =>"), migrationStart);
  assert.match(helper, /if \(aliases\[toolName\]\) out\.push\(\{ key: aliases\[toolName\], tool: toolName \}\);/);
  assert.match(helper, /out\.push\(\{ key: `tools:\$\{id\}`, tool: toolName \}\);/);
  assert.match(helper, /for \(const r of s\.rollups \|\| \[\]\) out\.push\(\{ key: subscriptionMetaForRollup\(r\)\.key, tool: r\.tool \}\);/);
});

// ---- TT-058 (Sean 2026-09-15): the re-key effect merges every prior key into the id key ----
const GOOGLE_STABLE = "subscription:s-google:tools:t-flow+t-gem";

test("re-key: a subCost written against the legacy provider·plan key moves to the Google id key", () => {
  const sourceKeys = ["subscription:s-google", "subscription:s-google:tools:t-gem", "tools:t-flow", "Google·Google AI Pro (5TB)", "Google·Google Flow credits"];
  let record = { "Google·Google AI Pro (5TB)": { price: 20, cadence: "monthly" }, other: { price: 1 } };
  for (const key of sourceKeys) record = subs.rekeyLocalRecord(record, key, GOOGLE_STABLE);
  assert.deepEqual(record, { [GOOGLE_STABLE]: { price: 20, cadence: "monthly" }, other: { price: 1 } });
  // The newest stable key is listed first, so it wins over a stale text key.
  let both = { "subscription:s-google:tools:t-gem": { price: 22 }, "Google·Google AI Pro (5TB)": { price: 20 } };
  for (const key of sourceKeys) both = subs.rekeyLocalRecord(both, key, GOOGLE_STABLE);
  assert.deepEqual(both, { [GOOGLE_STABLE]: { price: 22 } });
});

test("re-key: Flow's old ledger keys merge into the Google row, each entry stamped with Flow", () => {
  assert.equal(typeof subs.mergeLocalLedger, "function");
  const ledger = {
    "subscription:s-google:tools:t-gem": [{ id: "g1", add: "money", paidUSD: 20, rollover: false }],
    "Google·Google Flow credits": [{ id: "f1", add: "credits", qty: 100, rollover: true }],
    "tools:t-flow": [{ id: "f2", add: "tokens", qty: 2000, rollover: true }, { id: "f1", add: "credits", qty: 100, rollover: true }],
    unrelated: [{ id: "u1" }],
  };
  const merged = subs.mergeLocalLedger(ledger, [
    { key: "subscription:s-google", tool: "Gemini" },
    { key: "subscription:s-google:tools:t-gem", tool: "Gemini" },
    { key: "tools:t-flow", tool: "Google Flow" },
    { key: "Google·Google AI Pro (5TB)", tool: "Gemini" },
    { key: "Google·Google Flow credits", tool: "Google Flow" },
  ], GOOGLE_STABLE);
  assert.deepEqual(Object.keys(merged).sort(), [GOOGLE_STABLE, "unrelated"]);
  assert.deepEqual(merged[GOOGLE_STABLE], [
    { id: "g1", add: "money", paidUSD: 20, rollover: false, tool: "Gemini" },
    { id: "f2", add: "tokens", qty: 2000, rollover: true, tool: "Google Flow" },
    { id: "f1", add: "credits", qty: 100, rollover: true, tool: "Google Flow" },
  ]);
  // Nothing to merge: the same object comes back, so the effect writes nothing.
  assert.equal(subs.mergeLocalLedger(merged, [{ key: "Google·Google Flow credits", tool: "Google Flow" }], GOOGLE_STABLE), merged);
  // An entry that already names its tool keeps it.
  const kept = subs.mergeLocalLedger({ "tools:t-flow": [{ id: "x", tool: "Google Flow" }] }, [{ key: "tools:t-flow", tool: "Gemini" }], GOOGLE_STABLE);
  assert.equal(kept[GOOGLE_STABLE][0].tool, "Google Flow");
});

test("re-key: notes from Gemini's old key and Flow's old key both land in the Google row", () => {
  const merged = subs.migrateSettingsNoteHistories({
    "subscription:s-google:tools:t-gem": [{ date: "2026-08-20", text: "gemini note" }],
    "Google·Google Flow credits": [{ date: "2026-08-19", text: "flow note" }],
  }, ["subscription:s-google", "subscription:s-google:tools:t-gem", "Google·Google Flow credits"], GOOGLE_STABLE, "2026-09-15");
  assert.deepEqual(merged, { [GOOGLE_STABLE]: [
    { date: "2026-08-20", text: "gemini note" },
    { date: "2026-08-19", text: "flow note" },
  ] });
});

test("ledger credits attribute per entry's tool, so Flow's credits inside the Google row are not Gemini's", () => {
  const rows = [{ key: GOOGLE_STABLE, tools: ["Gemini", "Google Flow"], plan: "Google AI Pro (5TB)", provider: "Google" }];
  const ledger = { [GOOGLE_STABLE]: [
    { id: "f1", add: "credits", qty: 100, rollover: true, tool: "Google Flow" },
    { id: "g1", add: "credits", qty: 7, rollover: true },                         // no tool: the primary's
  ] };
  const pools = derive.ledgerCreditsAtRisk(ledger, rows, []);
  assert.deepEqual(pools.map((p) => [p.tool, p.remaining]).sort(), [["Gemini", 7], ["Google Flow", 100]]);
  // A tool covered by a live DB pool is skipped per entry, not per row.
  assert.deepEqual(derive.ledgerCreditsAtRisk(ledger, rows, ["Google Flow"]).map((p) => p.tool), ["Gemini"]);
});

test("the Value tab and its roll-ups all key on subIndex (TT-058)", () => {
  const app = appSource();
  assert.equal((app.match(/subscriptionsOf\(rollups, \{[^}]*subIndex \}\)/g) || []).length, 4,
    "both ValueReport passes and both Ultra passes");
  assert.match(app, /activityBySubscription\(activity, rollups, now\.getTime\(\), \{ days:30, subIndex \}\)/);
  assert.match(app, /tokenUsageBySubscription\(tokenUsage, rollups, now\.getTime\(\), \{ days:30, subIndex \}\)/);
  assert.doesNotMatch(app, /subscriptionsOf\(rollups, \{[^}]*burn \}\)/, "no grouping pass is left on the text key");
});

// ---- TT-058 (Sean 2026-09-19): a row on a catalog plan shows no NAME at all,
// the plan names the charge; only a custom row keeps the field ----
test("the NAME cell is absent entirely on a catalog plan, and stays a field for a custom row", () => {
  const app = appSource();
  const bandStart = app.indexOf('<div class="settings-band">');
  const band = app.slice(bandStart, matchingDivClose(app, bandStart));
  assert.match(app, /const nameMode = nameFieldMode\(editConf, editPlan\);/);
  // No more manual override state or rename control — removed along with the
  // static-text branch they only existed to support.
  assert.doesNotMatch(app, /renameKeys/);
  assert.doesNotMatch(band, /settings-band-name-static/);
  assert.doesNotMatch(band, />rename<\/button>/);
  // The whole cell is gated on nameMode==="shown", not just its content.
  assert.match(band, /\$\{nameMode==="shown"\?html`<label class="settings-band-cell"/);
  assert.match(band, /<input class="settings-adjust-label" value=\$\{editConf\.label \?\? ""\}/);
  assert.match(app, /nameFieldMode, ultraCostConf,?[\s\S]{0,400}\} from "\.\/subs\.js"/);
});

// ---- TT-092: the identity tooltip names a charge by its stored name ----
test("the identity tooltip reads the stored name before the catalog's price-list label", () => {
  const app = appSource();
  // selPlan?.label is dropdown text ("Pro — $200/mo · 20× Plus"), so it only backs up the stored names.
  assert.match(app, /const planName = s\.label \?\? s\.plan \?\? conf\.label \?\? selPlan\?\.label \?\? s\.provider \?\? "—";/);
  assert.match(app, /class="settings-hero-zone settings-identity-zone" title=\$\{planName\}/);
});

test("rekeying local row data preserves the stable value and removes the display key", () => {
  assert.equal(typeof subs.rekeyLocalRecord, "function");
  assert.deepEqual(subs.rekeyLocalRecord({
    "Anthropic·Max": { note: "legacy" },
  }, "Anthropic·Max", "subscription:sub-anthropic:tools:tool-claude"), {
    "subscription:sub-anthropic:tools:tool-claude": { note: "legacy" },
  });
});

test("rekeying the saved row order preserves position across a plan rename", () => {
  assert.equal(typeof subs.rekeyLocalOrder, "function");
  assert.deepEqual(subs.rekeyLocalOrder(
    ["OpenAI·ChatGPT", "Anthropic·Max", "Google·Google AI Pro"],
    "Anthropic·Max", "subscription:sub-anthropic:tools:tool-claude",
  ), ["OpenAI·ChatGPT", "subscription:sub-anthropic:tools:tool-claude", "Google·Google AI Pro"]);
});

test("Settings money always renders two decimal places", () => {
  assert.equal(typeof subs.settingsMoney, "function");
  assert.equal(subs.settingsMoney(200), "$200.00");
  assert.equal(subs.settingsMoney(2.5), "$2.50");
  assert.equal(subs.settingsMoney(0), "$0.00");
  assert.equal(subs.settingsMoney(null), "—");
});

test("the next implied renewal omits the year even across New Year", () => {
  assert.equal(typeof subs.settingsRenewalLabel, "function");
  assert.equal(subs.settingsRenewalLabel(new Date("2027-01-05T00:00:00Z")), "renews Jan 5");
});

test("Settings renewal copy keeps its formatting while stacking into two visual lines", () => {
  assert.equal(typeof subs.settingsRenewalLines, "function");
  assert.deepEqual(subs.settingsRenewalLines("renews Sep 10"), ["renews", "Sep 10"]);
  assert.deepEqual(subs.settingsRenewalLines("renewal not set"), ["renewal", "not set"]);
});

test("credit runway is split into the approved two lines", () => {
  assert.equal(typeof subs.settingsRunwayLines, "function");
  assert.deepEqual(subs.settingsRunwayLines(7.2), ["≈ 7 days at", "your pace"]);
});

test("Settings rests as three exact 193px panels in the 596px viewport", () => {
  const app = appSource();
  const css = htmlSource();
  assert.doesNotMatch(app, /Is each subscription worth it\?/);
  assert.doesNotMatch(app, /paidTotal|paidCount|up to ≈/);
  assert.match(app, /class=\$\{openKey \? "settings-workspace-shell" : "settings-resting-scroll"\}/);
  assert.match(app, /class=\$\{openKey \? "settings-active-list" : "settings-resting-list"\}/);
  assert.match(app, /isOpen\?"settings-workspace":"settings-summary-row"/);
  assert.match(css, /\.settings-resting-scroll\s*\{[^}]*height:\s*100%[^}]*overflow-y:\s*auto[^}]*scrollbar-width:\s*none/s);
  assert.match(css, /\.settings-resting-scroll::-webkit-scrollbar\s*\{[^}]*display:\s*none/s);
  assert.doesNotMatch(css, /\.settings-resting-scroll>div:first-child\s*\{[^}]*height:\s*100%/s);
  assert.match(css, /\.settings-resting-list\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*gap:\s*8px/s);
  assert.doesNotMatch(css, /\.settings-resting-list\s*\{[^}]*height:/s);
  assert.match(css, /\.tokenburn-settings-page\s*\{(?=[^}]*--settings-row-height:\s*193px)(?=[^}]*--settings-resting-height:\s*595px)(?=[^}]*height:\s*calc\(100vh - 72px\))(?=[^}]*padding:\s*10px 20px)(?=[^}]*box-sizing:\s*border-box)[^}]*\}/s);
  assert.match(css, /\.settings-summary-row\s*\{[^}]*flex:\s*0 0 var\(--settings-row-height\)[^}]*min-height:\s*var\(--settings-row-height\)/s);

  const list = app.indexOf('class=${openKey ? "settings-active-list" : "settings-resting-list"}');
  const listEnd = app.indexOf(".map(ledgerRow)}\n      </div>", list);
  const activeSaveError = app.indexOf("${openKey ? saveErrorBanner : null}");
  const closedSaveError = app.indexOf("${!openKey ? saveErrorBanner : null}", list);
  const footnote = app.indexOf("Headroom is never waste", list);
  const addTool = app.indexOf("Add a tool", footnote);
  assert.ok(activeSaveError >= 0);
  assert.ok(list >= 0 && activeSaveError < list && list < listEnd);
  assert.ok(listEnd < closedSaveError && closedSaveError < footnote);
  // TT-087: nothing sits between the list and the picker; the renewal decision lives inside the row.
  assert.ok(footnote < addTool);
  assert.equal(app.indexOf("<${RenewalReview}"), -1);
});

test("Settings resting workspace and attached drawer skip native content-fit resizing", () => {
  const app = appSource();
  const effectStart = app.indexOf("// Content-fit the MAIN window");
  const effectEnd = app.indexOf("const load = async", effectStart);
  assert.ok(effectStart >= 0 && effectEnd > effectStart);
  const effect = app.slice(effectStart, effectEnd);
  const resizeCall = effect.indexOf('inv("set_main_window_size"');
  assert.ok(resizeCall >= 0);
  assert.match(effect, /if \(tab === "ultra" \|\| tab === "settings"\) return;/);
  assert.ok(effect.indexOf('tab === "settings"') < resizeCall);
});

test("expanded Settings uses the repeatable five-zone hero and no Local Overrides UI", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /settings-hero-grid/);
  assert.match(css, /\.settings-hero-grid\s*\{[^}]*grid-template-columns:\s*12fr 10fr 47\.25fr 10\.75fr 20fr/s);
  assert.doesNotMatch(app, /local overrides/i);
  assert.doesNotMatch(app, /scan this origin/i);
});

test("the right-side objects match the measured reference scale and centering", () => {
  const css = htmlSource();
  assert.match(css, /\.settings-activity-zone\s*\{(?=[^}]*gap:\s*0)(?=[^}]*text-align:\s*center)[^}]*\}/s);
  assert.match(css, /\.settings-activity-zone \.settings-zone-title\s*\{[^}]*font-size:\s*17px/s);
  assert.match(css, /\.settings-activity-ring\s*\{(?=[^}]*width:\s*112px)(?=[^}]*height:\s*112px)[^}]*\}/s);
  assert.match(css, /\.settings-activity-ring strong\s*\{[^}]*25px\/1/s);
  assert.match(css, /\.settings-cost-zone\s*\{(?=[^}]*align-items:\s*center)(?=[^}]*text-align:\s*center)[^}]*\}/s);
  assert.match(css, /\.settings-cost-zone \.settings-zone-title\s*\{[^}]*font-size:\s*22px/s);
  assert.match(css, /\.settings-cost-primary\s*\{(?=[^}]*justify-content:\s*center)(?=[^}]*font-size:\s*44px)[^}]*\}/s);
  assert.match(css, /\.settings-cost-primary small\s*\{[^}]*font-size:\s*19px/s);
  assert.match(css, /\.settings-cost-secondary\s*\{[^}]*font-size:\s*15px/s);
});

test("the panel Edit button becomes the only Close control while its drawer is active", () => {
  const app = appSource();
  assert.match(app, /class=\$\{`settings-hero-edit[^`]*`\}>\$\{isOpen\?"Close":"Edit"\}<\/button>/s);
  assert.doesNotMatch(app, /settings-workspace-close/);
  assert.doesNotMatch(app, /aria-label="Close Settings workspace"/);
});

test("the active panel keeps the compact hero and reveals its drawer below", () => {
  const app = appSource();
  const css = htmlSource();
  assert.doesNotMatch(app, /height:isOpen\?250:190/);
  assert.doesNotMatch(app, /size=\$\{isOpen\?132:96\}/);
  assert.doesNotMatch(app, /width=\$\{isOpen\?66:48\} height=\$\{isOpen\?78:57\}/);
  assert.match(app, /<\$\{ToolIcon\} tool=\$\{s\.tools\[0\]\} size=\$\{128\}\/>/);
  // a shared charge's other tools ride small in the corner, inside the box
  assert.match(app, /settings-identity-extra">\$\{s\.tools\.slice\(1\)\.map\(t=>html`<\$\{ToolIcon\} key=\$\{t\} tool=\$\{t\} size=\$\{40\}\/>`\)\}/);
  // Smaller marks (Sean 2026-09-19); keep and review are his thumbs, the rest stay drawn.
  assert.match(app, /class="settings-verdict-mark"[^>]*width=\$\{44\} height=\$\{52\}/s);
  assert.match(app, /class="settings-verdict-mark is-image" src=\$\{vImage\.src\}[^>]*width=\$\{44\} height=\$\{44\}/s);
  for (const f of ["verdict-keep.png", "verdict-review.png"]) assert.ok(existsSync(resolve("dashboard/vendor/brand", f)), f);
  assert.match(css, /\.settings-workspace-hero\s*\{[^}]*flex:\s*0 0 var\(--settings-row-height\)/s);
  assert.match(css, /@keyframes settings-drawer-reveal/);
  assert.match(css, /\.settings-workspace-shell \*::-webkit-scrollbar\s*\{[^}]*display:\s*none/s);
});

test("the active Settings row keeps the same exact 193px geometry", () => {
  const css = htmlSource();
  assert.match(css, /\.settings-workspace-hero\s*\{[^}]*flex:\s*0 0 var\(--settings-row-height\)/s);
  assert.match(css, /\.tokenburn-settings-page\s*\{[^}]*--settings-row-height:\s*193px/s);
});

test("the Settings drawer reveal stays visible when its animation timeline is paused", () => {
  const css = htmlSource();
  assert.match(css, /\.settings-workspace-lower\s*\{[^}]*animation:\s*settings-drawer-reveal \.24s ease-out/s);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)[\s\S]*?\.settings-workspace-hero,\.settings-workspace-lower\{animation:none\}/);
  const reveal = css.match(/@keyframes settings-drawer-reveal\{[\s\S]*?\}\}/);
  assert.ok(reveal);
  assert.match(reveal[0], /from\{[^}]*transform:translateY\(18px\)[^}]*\}to\{[^}]*transform:translateY\(0\)[^}]*\}/s);
  assert.doesNotMatch(reveal[0], /opacity:/);
});

test("the drawer is one tab at a time, not three columns", () => {
  // TT-060 drawer v4 supersedes the TT-052 three-column redline. A module now
  // gets the whole drawer width instead of a third of it, which is what freed
  // the height the old grid was hiding behind a scrollbar with no scrollbar.
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /class="settings-drawer-tabs" role="tablist"/);
  assert.match(app, /const \[drawerTab, setDrawerTab\] = useState\("plan"\);/);
  assert.doesNotMatch(app, /class="settings-module-grid/, "the three-column grid is gone");
  assert.doesNotMatch(app, /class="settings-left-module"/);
  for (const tab of ["plan", "credits", "timeline", "notes"])
    assert.ok(app.includes('${drawerTab==="' + tab + '"?html`'), `${tab} panel is tab-gated`);
  // Opening a different subscription starts on Plan — a tab is a view of THIS
  // row, not a sticky preference.
  assert.match(app, /setDrawerTab\("plan"\);\s*\n\s*openSettingsWorkspace\(\{/);
  assert.match(css, /\.settings-drawer-tab\.is-active::after\{[^}]*background:#00E5FF/s);
  assert.match(css, /\.settings-drawer-panel\{[^}]*overflow-y:auto/s);
});

test("the plan editor is one horizontal band, every field live", () => {
  const app = appSource();
  const css = htmlSource();
  const bandStart = app.indexOf('<div class="settings-band">');
  const band = app.slice(bandStart, matchingDivClose(app, bandStart));
  assert.ok(bandStart >= 0);
  // Abbreviated labels, left to right, one row.
  assert.deepEqual(
    [...band.matchAll(/<span class="settings-band-label">([a-z ]+)<\/span>/g)].map(m => m[1]),
    ["plan", "name", "price", "cycle", "via", "start", "plan"],
    "price sits beside the plan it belongs to, then the cycle (TT-093); the trailing 'plan' cell is End plan — soft removal, and the renewal decision heads the tab (TT-087)");
  assert.match(css, /\.settings-band\{[^}]*display:flex/s);
  // The fields are always live: v4 has no facts-vs-adjust duality, so the
  // Adjust toggle that used to gate them is gone.
  assert.doesNotMatch(app, /isAdjusting \? html`<div class="settings-plan-adjust">/);
  assert.doesNotMatch(app, /settings-adjust-button/);
  assert.equal((app.match(/\?"Close":"Edit"/g) || []).length, 1, "hero remains the sole Close control");
});

test("the plan band keeps its seeded bindings and its save discipline", () => {
  const app = appSource();
  const bandStart = app.indexOf('<div class="settings-band">');
  const band = app.slice(bandStart, matchingDivClose(app, bandStart));
  assert.match(band, /<select value=\$\{editPlan\?\.id \?\? ""\}/);
  assert.match(band, /value=\$\{editConf\.label \?\? ""\}/);
  assert.match(band, /value=\$\{\(cadence==="annual"\?editConf\.priceYr:editConf\.price\) \?\? ""\}/);
  assert.match(band, /<input type="date" value=\$\{editConf\.startDate \?\? ""\}/);
  assert.match(band, /value=\$\{server\?\.managed_via \?\? "provider_direct"\}/);
  // Typing stages, blur commits — bound to updateCost it would re-arm the
  // change-vs-correction prompt on every keystroke.
  assert.match(band, /onChange=\$\{e=>stageCost\(s\.key,\{label:e\.target\.value\}\)\}/);
  assert.match(band, /onChange=\$\{e=>stageCost\(s\.key,cadence==="annual"\?\{priceYr:e\.target\.value\}:\{price:e\.target\.value\}\)\}/);
  assert.equal((band.match(/onBlur=\$\{\(\)=>commitCost\(s\.key\)\}/g) || []).length, 2);
  assert.match(app, /sb\.from\("subscriptions"\)\.update\(\{ managed_via: value \}\)\.eq\("id", server\.id\)/);
  assert.match(app, /const intent = server \? planEditIntent\(server, completeSubscriptionDraft\(server, conf\)\) : null;/);
});

test("cycle is a two-state MO/YR control still driven by the seeded cadence", () => {
  const app = appSource();
  const start = app.indexOf('<div class="settings-adjust-cadence"');
  const cadence = app.slice(start, matchingDivClose(app, start));
  assert.ok(start >= 0);
  assert.match(cadence, /class=\$\{cadence==="monthly" \? "is-active" : ""\}\s+aria-pressed=\$\{cadence === "monthly"\}[\s\S]*?>MO<\/button>/);
  assert.match(cadence, /class=\$\{cadence==="annual" \? "is-active" : ""\}\s+aria-pressed=\$\{cadence === "annual"\}[\s\S]*?>YR<\/button>/);
});

test("price provenance rides with the money field, and only there", () => {
  const app = appSource();
  assert.match(app, /const provenance = priceProvenance\(\{/);
  assert.match(app, /server, plan: editPlan, meta: planMeta\(s\.provider, editPlan\), cadence,/);
  // The band is the only place it renders: under the field where the number is
  // actually edited. It was tried in the hero cost zone too and clipped there —
  // that zone is a big number and its unit, nowhere for a sentence to sit.
  assert.equal((app.match(/settings-plan-provenance is-\$\{provenance\.source\}/g) || []).length, 1);
  const costStart = app.indexOf('<div class="settings-hero-zone settings-cost-zone">');
  const costZone = app.slice(costStart, matchingDivClose(app, costStart));
  assert.doesNotMatch(costZone, /settings-plan-provenance/, "the hero cost zone stays the number alone");
  assert.match(app, /catalog says \$\{settingsMoney\(provenance\.catalogPrice\)\}/);
});

test("the period chain is drawn horizontally, and says so when it is broken", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /const ribbon = periodRibbon\(periods, localDateISO\(now\)\);/);
  // The chain rule depends on status: a canceled plan's closed chain is correct,
  // not broken (migration 43).
  assert.match(app, /const chainFaults = periodChainFaults\(ribbon, server\?\.status \?\? "active"\);/);
  assert.match(app, /flex:`0 0 \$\{seg\.weight\}%`/, "segment width is proportional to days covered");
  assert.match(app, /one open period · no gaps · no overlaps/);
  assert.match(app, /chain broken — \$\{chainFaults\.join\(" · "\)\}/);
  assert.match(css, /\.settings-ribbon-track\{[^}]*display:flex/s);
  assert.match(css, /\.settings-ribbon-seg\.is-open\{[^}]*border-color:#00E5FF/s);
  assert.match(css, /\.settings-ribbon-note\.is-broken\{color:#ef4444\}/);
});

test("the change-vs-correction prompt stays inside the Plan tab", () => {
  const app = appSource();
  const planStart = app.indexOf('${drawerTab==="plan"?html`');
  const creditsStart = app.indexOf('${drawerTab==="credits"?html`');
  const intent = app.indexOf('${pendingIntent && pendingIntent.key === localKey ? html`');
  assert.ok(planStart >= 0 && creditsStart > planStart);
  assert.ok(intent > planStart && intent < creditsStart, "the prompt belongs to the tab that raised it");
  assert.match(app, /<div class="settings-plan-intent /);
});

test("the drawer template stays structurally balanced", () => {
  const app = appSource();
  const lowerStart = app.indexOf('<div id=${drawerId} class="settings-workspace-lower');
  const drawerEnd = app.indexOf('\n      </div>`:null}', lowerStart);
  assert.ok(lowerStart >= 0 && drawerEnd > lowerStart);
  const drawer = app.slice(lowerStart, drawerEnd + '\n      </div>'.length);
  const structure = drawerDivStructure(drawer, {});
  assert.equal(structure.negativeDepth, false, "must not close a div before its opener");
  assert.equal(structure.depth, 0, "must end with balanced div depth");
});

test("drawer body type stays legible at the new band density", () => {
  const app = appSource();
  const css = htmlSource();
  for (const className of [
    "settings-credit-balance-input", "settings-credit-balance-status", "settings-credit-pool-name",
    "settings-credit-field-input", "settings-credit-add", "settings-credit-error",
    "settings-timeline-row", "settings-timeline-tag", "settings-timeline-value",
    "settings-timeline-date", "settings-timeline-status",
  ]) assert.match(app, new RegExp(`class="[^\"]*${className}`));
  // Credits speaks the Plan tab's language now, so the vertical layout's own
  // classes are gone from the markup — and their CSS went with them rather than
  // being left to style nothing.
  for (const dead of [
    "settings-credit-balance-label", "settings-credit-entry-label",
    "settings-credit-balances", "settings-credits-title",
  ]) {
    assert.doesNotMatch(app, new RegExp(`class="[^\"]*${dead}`), `${dead} is no longer rendered`);
    assert.doesNotMatch(css, new RegExp(`\\.${dead}(?![\\w-])`), `${dead} has no orphaned CSS`);
  }
  assert.match(css, /\.settings-notes-input\s*\{[^}]*font-size:\s*20px/s);
  // The band's own controls are deliberately denser than the 16px module body.
  assert.match(css, /\.settings-band select,\.settings-band input\{[^}]*font-size:13px/s);
  assert.match(css, /\.settings-band-label\{[^}]*font-size:10px/s);
});




test("the plan editor seeds from the server row, not from localStorage alone", () => {
  const app = appSource();
  assert.match(app, /const editConf = planEditorSeed\(server, conf\);/);
  assert.match(app, /const selPlan = resolvePlan\(plans, conf\);/);
  assert.match(app, /const editPlan = resolvePlan\(plans, editConf\);/);
  assert.match(app, /const cadence = editConf\.cadence \|\| "monthly";/);
});



test("a rename declares a correction rather than defaulting to a period fork", () => {
  const app = appSource();
  // migration 32 counts `label` as material; materialDiff never did, so a
  // rename went to the server as 'change' and stamped a 'price_change' period
  // at an unchanged price.
  assert.match(app, /const intent = server \? planEditIntent\(server, completeSubscriptionDraft\(server, conf\)\) : null;/);
  assert.match(app, /pushToServer\(s, conf, intent\);/);
});




test("drawer structural parser rejects premature and nested module placement", () => {
  const premature = drawerDivStructure('<div><div></div></div></div>', {});
  assert.equal(premature.negativeDepth, true);
  const nested = drawerDivStructure('<div><div><div></div></div></div>', { grid: 0, module: 10 });
  assert.equal(nested.depthAt.get(10) - nested.depthAt.get(0), 2);
});


test("timeline dates and statuses remain atomic at the locked center width", () => {
  const css = htmlSource();
  assert.match(css, /\.settings-timeline-date,\.settings-timeline-status\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(css, /\.settings-timeline-row,\.settings-timeline-tag,\.settings-timeline-value,\.settings-timeline-date,\.settings-timeline-status\s*\{[^}]*font-size:\s*16px!important/s);
});

test("Adjust fields and active state preserve module-local scrolling", () => {
  const css = htmlSource();
  assert.match(css, /\.settings-workspace-lower\s*\{(?=[^}]*flex:\s*1 1 auto)(?=[^}]*overflow:\s*hidden!important)[^}]*\}/s);
  assert.match(css, /\.settings-module-grid\s*\{(?=[^}]*height:\s*100%)(?=[^}]*flex:\s*1 1 auto)[^}]*\}/s);
  assert.match(css, /\.settings-plan-facts\s*\{(?=[^}]*gap:\s*22px)(?=[^}]*padding-top:\s*22px)(?=[^}]*min-height:\s*110px)[^}]*\}/s);
  assert.match(css, /\.settings-plan-adjust\s*\{[^}]*min-height:\s*166px/s);
  assert.match(css, /\.settings-plan-adjust-field\s*\{[^}]*font-size:\s*16px/s);
  assert.match(css, /\.settings-plan-adjust select,\.settings-plan-adjust input\s*\{[^}]*font-size:\s*16px/s);
  assert.match(css, /\.settings-adjust-cadence \.is-active,\.settings-adjust-button\[aria-pressed="true"\]\s*\{[^}]*border-color:\s*#00E5FF/s);
  assert.match(css, /\.settings-left-module\s*\{[^}]*overflow-y:\s*auto[^}]*scrollbar-width:\s*none/s);
  assert.match(css, /\.settings-timeline-list\s*\{[^}]*overflow-y:\s*auto[^}]*scrollbar-width:\s*none/s);
  assert.doesNotMatch(css, /\.settings-lower-plan-editor/);
});

test("pending balance intent body text remains at the drawer minimum", () => {
  const app = appSource();
  const css = htmlSource();
  const intentStart = app.indexOf('class="settings-balance-intent');
  const intentEnd = app.indexOf('</div>` : ""}', intentStart);
  const intent = app.slice(intentStart, intentEnd);
  assert.equal((intent.match(/settings-balance-intent-text/g) || []).length, 2);
  assert.match(intent, /settings-balance-intent-text[^>]*>\s*That balance went/);
  assert.match(intent, /settings-balance-intent-text[^>]*>\s*A refill costs nothing/);
  assert.match(css, /\.settings-balance-intent-text\s*\{[^}]*font-size:\s*16px!important/s);
});

test("Notes has a named label and a visible keyboard focus treatment", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /const notesHeadingId = `settings-notes-heading-\$\{slugId\(localKey\)\}`/);
  assert.match(app, /<span id=\$\{notesHeadingId\} class="settings-module-title">Notes<\/span>/);
  assert.match(app, /<textarea class="settings-notes-input"[\s\S]*?aria-labelledby=\$\{notesHeadingId\}/);
  assert.match(css, /\.settings-notes-input:focus-visible\s*\{(?=[^}]*border-color:\s*#00E5FF)(?=[^}]*box-shadow:)[^}]*\}/s);
});


test("a pool-less row explains itself instead of showing an empty panel", () => {
  const app = appSource();
  // Superseding the old contract, which omitted the module entirely: that is
  // what made the first top-up impossible to record. The copy states what is
  // true and what the next action does — no vague "unavailable", and nothing
  // that reads as the user's fault.
  assert.match(app, /No credit balance is tracked for \$\{s\.tools\?\.\[0\] \?\? "this tool"\}\./);
  assert.match(app, /Record a purchase below and it\s+is kept, dated, in this row's Timeline\./);
  assert.doesNotMatch(app, /credit balance unavailable|credits not available|you (?:should|forgot|failed)/i);
});

test("timeline scroller remains a named keyboard region", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /class="settings-timeline-list"\s+tabIndex=\$\{timelineRows\.length \? 0 : -1\}\s+role="region"\s+aria-labelledby=\$\{timelineHeadingId\}/s);
  assert.match(css, /\.settings-timeline-module\s*\{(?=[^}]*display:\s*flex)(?=[^}]*overflow:\s*hidden)[^}]*\}/s);
  assert.match(css, /\.settings-timeline-list\s*\{(?=[^}]*min-height:\s*0)(?=[^}]*overflow-y:\s*auto)[^}]*\}/s);
});

test("drawer Notes uses a one-line auto-expanding composer and dated saved rows", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(app, /const \[noteDrafts, setNoteDrafts\] = useState\(\(\) => \(\{\}\)\);/);
  assert.match(app, /const noteRows = normalizeSettingsNotes\(storedFor\(notes, s\), localDateISO\(now\)\);/);
  assert.match(app, /<textarea class="settings-notes-input"[\s\S]*?rows=\$\{1\}[\s\S]*?value=\$\{noteDrafts\[localKey\] \?\? ""\}[\s\S]*?onInput=\$\{autoSizeSettingsNote\}[\s\S]*?placeholder="your note — the subjective half of keep\/drop"><\/textarea>/);
  assert.match(app, /ref=\$\{sizeSettingsNoteInput\}/);
  assert.match(app, /function sizeSettingsNoteInput\(input\)\s*\{[\s\S]*?input\.style\.height = "auto";[\s\S]*?input\.scrollHeight/s);
  assert.match(app, /<button class="settings-notes-save"[\s\S]*?disabled=\$\{!noteDrafts\[localKey\]\?\.trim\(\)\}[\s\S]*?>Save<\/button>/);
  assert.match(app, /class="settings-note-history"[\s\S]*?tabIndex=\$\{noteRows\.length \? 0 : -1\}[\s\S]*?role="region"[\s\S]*?aria-label="Saved notes"[\s\S]*?noteRows\.map\(\(note,index\)=>html`<div class="settings-note-row[\s\S]*?\$\{note\.date\}[\s\S]*?\$\{note\.text\}/s);
  assert.match(css, /\.settings-notes-input\s*\{(?=[^}]*min-height:\s*48px)(?=[^}]*max-height:\s*160px)(?=[^}]*resize:\s*none)[^}]*\}/s);
  assert.match(css, /\.settings-note-row\s*\{[^}]*font-size:\s*16px/s);
  assert.match(css, /\.settings-note-date\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(css, /\.settings-note-text\s*\{[^}]*white-space:\s*pre-wrap/s);
});

test("module grid owns the drawer viewport without page-level lower scrolling", () => {
  const css = htmlSource();
  assert.doesNotMatch(css, /\.settings-workspace-lower\s*\{[^}]*grid-template-rows:/s);
  assert.match(css, /\.settings-workspace>div:nth-child\(2\)\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(css, /\.settings-workspace-lower\s*\{(?=[^}]*display:\s*flex\s*!important)(?=[^}]*flex-direction:\s*column)(?=[^}]*overflow:\s*hidden\s*!important)[^}]*\}/s);
  assert.match(css, /\.settings-module-grid\s*\{(?=[^}]*flex:\s*1 1 auto)(?=[^}]*min-height:\s*0)[^}]*\}/s);
});

test("Settings uses the compact reference spacing and keeps the activity metric inside each row", () => {
  const app = appSource();
  const css = htmlSource();
  assert.match(css, /\.settings-hero-grid\s*\{[^}]*grid-template-columns:\s*12fr 10fr 47\.25fr 10\.75fr 20fr[^}]*gap:\s*0[^}]*padding:\s*8px 12px 8px 56px/s);
  assert.match(css, /\.settings-hero-zone\+\.settings-hero-zone\s*\{[^}]*border-left:\s*1px solid #3f3f46/s);
  assert.match(css, /\.settings-renewal-date\s*\{[^}]*font-size:\s*30px[^}]*display:\s*flex[^}]*flex-direction:\s*column/s);
  assert.match(css, /\.settings-zone-title\s*\{[^}]*font-size:\s*22px/s);
  assert.match(css, /\.settings-cost-primary\s*\{[^}]*font-size:\s*44px/s);
  assert.match(css, /\.settings-cost-secondary\s*\{[^}]*font-size:\s*15px/s);
  assert.match(css, /\.settings-runway\s*\{[^}]*font-size:\s*12px/s);
  assert.match(css, /\.settings-output-title\s*\{[^}]*font-size:\s*22px/s);
  assert.match(css, /\.settings-output-summary\s*\{[^}]*font-size:\s*20px[^}]*white-space:\s*nowrap/s);
  assert.match(css, /\.settings-output-empty\s*\{[^}]*font-size:\s*20px/s);
  assert.match(css, /\.settings-output-box\s*\{[^}]*height:\s*164px[^}]*padding:\s*18px 4px 8px[^}]*gap:\s*8px/s);
  assert.match(css, /\.settings-output-box \.ultra-spark30\s*\{[^}]*height:\s*104px!important/s);
  assert.match(css, /\.settings-credit-meta\s*\{[^}]*font-size:\s*12px/s);
  assert.match(css, /\.settings-hero-edit\s*\{[^}]*font-size:\s*16px/s);
  assert.match(css, /\.settings-activity-ring\s*\{[^}]*width:\s*112px[^}]*height:\s*112px/s);
  assert.match(css, /\.settings-activity-ring>i\s*\{[^}]*left:\s*54px[^}]*width:\s*4px[^}]*transform-origin:\s*2px 56px/s);
  assert.match(css, /\.settings-activity-ring>div\s*\{[^}]*inset:\s*19px/s);

  assert.match(app, /const renewalLines = settingsRenewalLines\(renewText \?\? "renewal not set"\);/);
  assert.match(app, /<div class="mono settings-renewal-date">\s*<span>\$\{renewalLines\[0\]\}<\/span>\s*<span>\$\{renewalLines\[1\]\}<\/span>\s*<\/div>/s);
  assert.match(app, /<div class="settings-output-frame">\s*<span class="mono font-bold settings-output-title">30-day output<\/span>\s*<div class="settings-output-box">/s);
  assert.match(app, /\$\{creditOnly \? html`\s*<div class="mono text-faint text-center settings-output-empty"[^>]*>NO HANDS-ON HOURS COLLECTED — COST AND CREDIT BALANCE ONLY<\/div>/s);
  assert.match(app, /<\$\{Spark30\}[^>]*\/>\s*\$\{s\.hours!=null\|\|tokenText\?html`<div class="mono text-dim text-center settings-output-summary">/s);
  assert.match(app, /crWhen\?html`<div class=\$\{`settings-credit-meta \$\{cr\?\.stale\?"":"text-faint"\}`\}[^>]*>\$\{crWhen\}<\/div>`:null/s);
});

test("Settings gives Spark30 one 104px stage for its container and every bar", () => {
  const app = appSource();
  const sparkStart = app.indexOf("function Spark30");
  const sparkEnd = app.indexOf("function ActivityRing30", sparkStart);
  assert.ok(sparkStart >= 0 && sparkEnd > sparkStart);
  const spark = app.slice(sparkStart, sparkEnd);

  assert.match(app, /<\$\{Spark30\} bars=\$\{s\.bars\} color=\$\{vColor\} large=\$\{true\} height=\$\{104\}\/>/);
  assert.match(spark, /function Spark30\(\{ bars, color, large=false, height \}\)/);
  assert.match(spark, /const effectiveHeight = height \?\? \(large \? 82 : 30\);/);
  assert.match(spark, /style=\$\{\{height:effectiveHeight\}\}/);
  assert.match(spark, /const h = overflow \? effectiveHeight : Math\.max\(2, Math\.round\(d\.minutes\/cap\*effectiveHeight\)\);/);
});

test("Settings workspace transactions preserve scroll and state-call order", () => {
  assert.equal(typeof subs.openSettingsWorkspace, "function");
  assert.equal(typeof subs.closeSettingsWorkspace, "function");
  const listRef = { current: { scrollTop: 137 } };
  const scrollRef = { current: 0 };
  const stateCalls = [];
  const frames = [];
  const controls = {
    listRef,
    scrollRef,
    setPlanEditKey: (value) => stateCalls.push(["plan", value]),
    setOpenKey: (value) => stateCalls.push(["open", value]),
    requestFrame: (callback) => frames.push(callback),
  };

  subs.openSettingsWorkspace({ ...controls, localKey: "subscription:test" });
  assert.equal(scrollRef.current, 137);
  assert.deepEqual(stateCalls, [["plan", null], ["open", "subscription:test"]]);
  assert.equal(listRef.current.scrollTop, 137);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(listRef.current.scrollTop, 0);

  stateCalls.length = 0;
  subs.closeSettingsWorkspace(controls);
  assert.deepEqual(stateCalls, [["plan", null], ["open", null]]);
  assert.equal(listRef.current.scrollTop, 0);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(listRef.current.scrollTop, 137);
});

test("Settings production delegates workspace transactions to the tested helpers", () => {
  const app = appSource();
  const toggleClass = app.indexOf('class=${`settings-hero-edit');
  const closeStart = app.indexOf("const closeWorkspace = () =>");
  const closeEnd = app.indexOf("const [planEditKey", closeStart);
  assert.ok(closeStart >= 0 && closeEnd > closeStart && closeEnd < toggleClass);
  const closeWrapper = app.slice(closeStart, closeEnd);
  const closeCall = closeWrapper.match(/closeSettingsWorkspace\(\{([\s\S]*?)\}\)/);
  assert.ok(closeCall);
  const closeArgs = closeCall[1];
  assert.match(closeArgs, /listRef:\s*settingsListRef\s*,/);
  assert.match(closeArgs, /scrollRef:\s*settingsScrollRef\s*,/);
  assert.match(closeArgs, /\bsetPlanEditKey\s*,/);
  assert.match(closeArgs, /\bsetOpenKey\s*,/);
  assert.match(closeArgs, /requestFrame:\s*requestAnimationFrame\s*,/);

  const handlerStart = app.lastIndexOf("<button onClick=${()=>{", toggleClass);
  const handlerEnd = app.indexOf("}} aria-expanded=${isOpen}", handlerStart);
  assert.ok(toggleClass >= 0 && handlerStart >= 0 && handlerEnd > handlerStart);
  const handler = app.slice(handlerStart, handlerEnd);

  const closeBranch = handler.match(/if \(isOpen\) \{([\s\S]*?)\}/);
  assert.ok(closeBranch);
  assert.match(closeBranch[1], /closeWorkspace\(\);\s*return;/);

  // Since TT-083 the handler opens through openRow, the one open path Edit and
  // the renewal mark share; openRow is what delegates to the tested helper.
  assert.match(handler, /openRow\(localKey\);/);
  assert.ok(handler.indexOf("openRow(localKey);") > handler.indexOf(closeBranch[0]));
  const openRowStart = app.indexOf("const openRow = (localKey) =>");
  assert.ok(openRowStart > closeStart && openRowStart < toggleClass);
  const openCall = app.slice(openRowStart, toggleClass).match(/openSettingsWorkspace\(\{([\s\S]*?)\}\);/);
  assert.ok(openCall);
  const openArgs = openCall[1];
  assert.match(openArgs, /\blocalKey\s*,/);
  assert.match(openArgs, /listRef:\s*settingsListRef\s*,/);
  assert.match(openArgs, /scrollRef:\s*settingsScrollRef\s*,/);
  assert.match(openArgs, /\bsetPlanEditKey\s*,/);
  assert.match(openArgs, /\bsetOpenKey\s*,/);
  assert.match(openArgs, /requestFrame:\s*requestAnimationFrame\s*,/);
});

test("active Settings filters rows to the selected open key", () => {
  const app = appSource();
  assert.match(app, /openKey \? orderedRows\.filter\(\(row\) => localKeyFor\(row\) === openKey\) : orderedRows/);
});

test("Settings workspace animations respect reduced motion", () => {
  const css = htmlSource();
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)[\s\S]*?\.settings-workspace-hero,\.settings-workspace-lower\{animation:none\}/);
});

test("the Settings drawer toggle exposes stable disclosure semantics", () => {
  const app = appSource();
  assert.match(app, /const drawerId = `settings-workspace-drawer-\$\{slugId\(localKey\)\}`/);
  assert.match(app, /aria-expanded=\$\{isOpen\}\s+aria-controls=\$\{drawerId\}\s+class=\$\{`settings-hero-edit/);
  assert.match(app, /<div id=\$\{drawerId\} class="settings-workspace-lower/);
});

test("the Settings timeline scroller is a named keyboard region", () => {
  const app = appSource();
  assert.match(app, /const timelineHeadingId = `settings-timeline-heading-\$\{slugId\(localKey\)\}`/);
  assert.match(app, /<span id=\$\{timelineHeadingId\}[^>]*>Timeline<\/span>/s);
  assert.match(app, /<div[^>]*tabIndex=\$\{timelineRows\.length \? 0 : -1\}[^>]*role="region"[^>]*aria-labelledby=\$\{timelineHeadingId\}/s);
});

test("collecting uses the purple drawn caution path instead of a text glyph", () => {
  const app = appSource();
  assert.match(app, /collecting:\s*\{\s*path:[^}]+color:\s*"#C084FC"/s);
  assert.doesNotMatch(app, /collecting:\s*\{\s*glyph:/);
  assert.match(app, /verdict === "collecting"[^:]+DrawnVerdictMark/s);
});

test("the native shell refreshes embedded assets once without erasing local data", () => {
  const shell = desktopShellSource();
  assert.match(shell, /app_data\.join\("\.asset_cache_evicted_tt052_three_panel"\)/);
  assert.match(shell, /std::fs::write\(&cache_marker, b"tt052-three-panel\\n"\)/);
  assert.doesNotMatch(shell, /app_data\.join\("\.asset_cache_evicted_tt052"\)/);
  assert.match(shell, /reloadFromOrigin/);
  assert.match(shell, /WKWebsiteDataTypeDiskCache/);
  assert.match(shell, /WKWebsiteDataTypeMemoryCache/);
  assert.match(shell, /WKWebsiteDataTypeFetchCache/);
  assert.match(shell, /let cache_types = NSSet::from_slice\(&\[\s*WKWebsiteDataTypeDiskCache,\s*WKWebsiteDataTypeMemoryCache,\s*WKWebsiteDataTypeFetchCache,\s*\]\);/s);
  assert.doesNotMatch(shell, /WKWebsiteDataTypeCookies|WKWebsiteDataTypeSessionStorage|WKWebsiteDataTypeLocalStorage|WKWebsiteDataTypeIndexedDBDatabases/);
  assert.doesNotMatch(shell, /clear_all_browsing_data/);
});

test("opening a drawer does not resize the row", () => {
  const css = htmlSource();
  // The open state drops vertical padding to fill the viewport, but its
  // HORIZONTAL padding must match the resting page or every hero zone grows the
  // moment Edit is clicked. It used to read `0 12px` against a resting
  // `10px 20px`, so the row jumped 16px wider and back on Close.
  const resting = css.match(/\.tokenburn-settings-page\s*\{[^}]*padding:\s*([^;}]+)/s);
  const open = css.match(/\.tokenburn-settings-page:has\(\.settings-workspace-shell\)\s*\{[^}]*padding:\s*([^;}]+)/s);
  assert.ok(resting && open, "both page states declare padding");
  const sideOf = (decl) => decl.trim().split(/\s+/)[1];
  assert.equal(sideOf(open[1]), sideOf(resting[1]),
    `open state padding "${open[1].trim()}" must keep the resting horizontal value from "${resting[1].trim()}"`);
});

test("Credits is always a tab, because it is the only place a pool can be created", () => {
  const app = appSource();
  // Gating the tab on subBalanceBuckets.length made the one screen that can
  // create a pool unreachable until a pool existed: a tool metered only by
  // percentage windows (ChatGPT's 5-hour and weekly caps) could never have its
  // first top-up entered at all.
  assert.doesNotMatch(app, /\.\.\.\(subBalanceBuckets\.length \? \[\{ id:"credits"/);
  const tabsStart = app.indexOf("const drawerTabs = [");
  const tabs = app.slice(tabsStart, app.indexOf("];", tabsStart));
  for (const id of ["plan", "credits", "timeline", "notes"])
    assert.match(tabs, new RegExp(`id:"${id}"`), `${id} is always present`);
  assert.match(app, /class="settings-credit-empty mono"/, "a pool-less row says so rather than showing nothing");
});

test("adding the first top-up creates the pool it lands in", () => {
  const app = appSource();
  // credit_grants.bucket_id is NOT NULL (migration 22), so the grant needs a
  // bucket. The old handler bailed with `if (!bucket) return;` — silently.
  assert.doesNotMatch(app, /if \(!bucket\) return;/);
  assert.match(app, /sb\.from\("limit_buckets"\)\.insert\(\{/);
  assert.match(app, /kind: "prepaid_balance"/, "a purchased pool draws down; it does not reset on a cycle");
  assert.match(app, /reset_kind: "none"/);
  // Unit follows what was actually entered rather than being assumed.
  assert.match(app, /const unit = checked\.value\.creditValue == null \? "usd" : "credits";/);
  assert.match(app, /if \(!toolIds\.length\) throw new Error\("this row has no tool to attach a credit pool to"\)/);
});

test("Available Credits is the one required field on a manually-tracked pool", () => {
  const app = appSource();
  const css = htmlSource();
  // No feed writes these, so the balance IS the measurement; grant and reset are
  // refinements and are labelled as optional rather than looking mandatory.
  assert.match(app, /<span class="settings-band-label">available credits<\/span>/);
  assert.match(app, /class="settings-band-cell settings-band-primary"/);
  assert.match(app, /<span class="settings-band-label">grant <i>opt<\/i><\/span>/);
  assert.match(app, /\$\{b\.rollover\?"rolls to":"resets"\} <i>opt<\/i>/);
  assert.match(css, /\.settings-band-primary \.settings-adjust-money\{border-color:#FC8000\}/);
  // Saving a balance requires only the balance: allotment stays optional in the
  // write path too, and a blank one is never sent as a change.
  assert.match(app, /if \(remaining == null\) throw new Error\("Enter the credits or dollars left now\."\)/);
  assert.match(app, /if \(changed\("allotment"\) && allotment != null\) bucketUpdate\.allotment = allotment;/);
});

test("ending a plan is soft, armed by the band's Cancel and committed by End it", () => {
  const app = appSource();
  // Sean 2026-09-19: every active row offers Renew, Downgrade, Cancel. Cancel
  // on the band is the act that ends the charge, so it arms a second step that
  // says so ("End it"); the review block's Cancel still only records.
  assert.match(app, /sb\.rpc\("cancel_subscription", \{ p_subscription_id: server\.id \}\)/);
  assert.match(app, /onClick=\$\{\(\)=>setEndingPlan\(localKey\)\}>Cancel<\/button>/);
  assert.match(app, /"ending…":"End it"/);
  assert.doesNotMatch(app, />Delete<\/button>|\.delete\(\)/, "removal never deletes a charge");
  // Two-step: the first click arms it, the second commits.
  assert.match(app, /onClick=\$\{\(\)=>setEndingPlan\(localKey\)\}/);
  assert.match(app, /onClick=\$\{\(\)=>endPlan\(s\)\}/);
  assert.match(app, /onClick=\$\{\(\)=>setEndingPlan\(null\)\}/);
  // An already-ended plan shows its date instead of offering the control again.
  assert.match(app, /server\.status === "canceled"/);
  assert.match(app, /class="settings-plan-ended mono"/);
  // The copy states what survives — this is the whole reason removal is soft.
  assert.match(app, /Nothing is deleted — everything it has already cost stays in True Cost/);
});

// =============================================================================
// TT-071 — the Add-anything card, and TT-064 — the catalog picker beside it.
// =============================================================================
const customMigration = () =>
  readFileSync(resolve("db/migrations/20260701000044_custom_onboarding.sql"), "utf8");

const CUSTOM_BRANCHES = {
  prepaid:  { name: "Pika", provider: "Pika", amount: "250", unit: "usd", resetDate: "", rollover: false, price: "", chargeCadence: "" },
  renewing: { name: "Freepik", provider: "Freepik", amount: "5000", unit: "credits", resetDate: "2026-09-15", rollover: false, price: "20", chargeCadence: "monthly" },
  rollover: { name: "Sora Pool", provider: "OpenAI", amount: "1500", unit: "credits", resetDate: "2026-09-06", rollover: true, price: "99", chargeCadence: "monthly" },
};

test("the derivation has exactly three branches, and the reset date is the switch", () => {
  // kind / reset_kind / intent / feed_style / rollover_periods / reset_interval are
  // ten NOT NULL enum columns nobody can answer off a receipt. Two answers decide
  // all of them: does it refill on a date, and does what you did not spend carry over.
  const prepaid = subs.deriveCustomShape(CUSTOM_BRANCHES.prepaid);
  assert.deepEqual(prepaid, {
    kind: "prepaid_balance", reset_kind: "none", intent: "conserve", feed_style: "snapshot",
    unit: "usd", reset_interval: null, anchor_at: null, rollover: false, rollover_periods: null,
    cadence: "none", label: "prepaid usd", opening_reading: true,
  });
  const renewing = subs.deriveCustomShape(CUSTOM_BRANCHES.renewing);
  assert.deepEqual(renewing, {
    kind: "renewing_allotment", reset_kind: "fixed", intent: "maximize", feed_style: "snapshot",
    unit: "credits", reset_interval: "1 mon", anchor_at: "2026-09-15", rollover: false, rollover_periods: 0,
    cadence: "monthly", label: "monthly credits", opening_reading: false,
  });
  const rollover = subs.deriveCustomShape(CUSTOM_BRANCHES.rollover);
  assert.deepEqual(rollover, {
    kind: "prepaid_balance", reset_kind: "fixed", intent: "conserve", feed_style: "snapshot",
    unit: "credits", reset_interval: "1 mon", anchor_at: "2026-09-06", rollover: true, rollover_periods: 1,
    cadence: "monthly", label: "recurring credits", opening_reading: false,
  });
  // Carry-over is meaningless without a cycle to carry across, so the answer is
  // discarded rather than written — exactly as the SQL discards it.
  assert.equal(subs.deriveCustomShape({ ...CUSTOM_BRANCHES.prepaid, rollover: true }).rollover, false);
  // A half-typed date is no date: the preview must not claim a cycle that has no anchor.
  assert.equal(subs.deriveCustomShape({ ...CUSTOM_BRANCHES.renewing, resetDate: "2026-09" }).reset_kind, "none");
});

test("the preview and migration 44 derive the same row, field for field", () => {
  // Two derivations exist because the card must show the shape BEFORE anything is
  // written and the RPC must be correct on its own from psql. This pins them
  // together instead of trusting them to stay in step.
  const sql = customMigration();
  assert.match(sql, /if p_reset_date is null then/);
  assert.match(sql, /v_kind\s*:=\s*'prepaid_balance';\s*\n\s*v_reset_kind\s*:=\s*'none';\s*\n\s*v_intent\s*:=\s*'conserve';/);
  assert.match(sql, /elsif v_rollover then/);
  assert.match(sql, /v_periods\s*:=\s*1;/);
  assert.match(sql, /v_kind\s*:=\s*'renewing_allotment';\s*\n\s*v_reset_kind\s*:=\s*'fixed';\s*\n\s*v_intent\s*:=\s*'maximize';/);
  assert.match(sql, /v_periods\s*:=\s*0;/);
  assert.match(sql, /v_interval\s*:=\s*interval '1 mon';/);
  assert.match(sql, /'snapshot'/);
  // The bucket label vocabulary the preview echoes back.
  assert.match(sql, /when v_reset_kind = 'none' then 'prepaid '/);
  assert.match(sql, /when v_rollover\s+then 'recurring '/);
  assert.match(sql, /else\s+'monthly '/);
  // The opening reading is the one thing that differs across branches.
  assert.match(sql, /if p_reset_date is null and p_amount is not null then\s*\n\s*insert into public\.readings/);
  assert.equal(subs.deriveCustomShape(CUSTOM_BRANCHES.prepaid).opening_reading, true);
  assert.equal(subs.deriveCustomShape(CUSTOM_BRANCHES.renewing).opening_reading, false);
  assert.equal(subs.deriveCustomShape(CUSTOM_BRANCHES.rollover).opening_reading, false);
});

test("the derived row reads back as one plain-English sentence", () => {
  assert.equal(subs.describeCustomShape(CUSTOM_BRANCHES.renewing),
    "a renewing allotment of 5,000 credits, resetting monthly from 15 Sep at $20 a month — what you don't spend is gone.");
  assert.equal(subs.describeCustomShape(CUSTOM_BRANCHES.rollover),
    "a balance of 1,500 credits topped up monthly from 6 Sep at $99 a month — what you don't spend carries forward.");
  assert.equal(subs.describeCustomShape(CUSTOM_BRANCHES.prepaid),
    "a prepaid balance of $250 that never resets.");
  // The price is optional and never invented.
  assert.equal(subs.describeCustomShape({ ...CUSTOM_BRANCHES.renewing, price: "" }),
    "a renewing allotment of 5,000 credits, resetting monthly from 15 Sep — what you don't spend is gone.");
  // Dry and factual: no hype, no exclamation, no capitalised announcement.
  for (const draft of Object.values(CUSTOM_BRANCHES)) {
    const line = subs.describeCustomShape(draft);
    assert.doesNotMatch(line, /!/);
    assert.match(line, /^[a-z$]/);
  }
  // The date is read off the string, so the day never shifts by a timezone.
  assert.equal(subs.customResetLabel("2026-01-01"), "1 Jan");
  assert.equal(subs.customResetLabel("2026-12-31"), "31 Dec");
  // dateOrNull() lets "2026-02-31" through — Date.parse rolls it forward to
  // 3 March rather than rejecting it — and Postgres' `date` type refuses it.
  // That is exactly the round-trip error this card exists to prevent.
  assert.equal(subs.dateOrNull("2026-02-31"), "2026-02-31");
  assert.equal(subs.customResetDate("2026-02-31"), null);
  assert.equal(subs.customResetLabel("2026-02-31"), null);
  const impossible = subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, resetDate: "2026-02-31" });
  assert.equal(impossible.valid, false);
  assert.match(impossible.errors.resetDate, /date picker/);
});

// =============================================================================
// TT-076 — the charge axis is independent of the refill axis.
// =============================================================================
test("a pool that never resets can still charge monthly — the reopened quadrant", () => {
  // The bug: no reset date forced cadence 'none', and 'none' contributes 0 to
  // every cost window, so a monthly-billed wallet with no refill date read as
  // free. With the charge answered on its own, reset_kind 'none' and a recurring
  // cadence now coexist — exactly the shape the RPC has always been able to store.
  const monthlyWallet = subs.deriveCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "40", chargeCadence: "monthly" });
  assert.equal(monthlyWallet.reset_kind, "none");   // it never refills
  assert.equal(monthlyWallet.cadence, "monthly");   // yet the money repeats
  assert.equal(monthlyWallet.kind, "prepaid_balance");
  assert.equal(monthlyWallet.opening_reading, true);
  const annualWallet = subs.deriveCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "480", chargeCadence: "annual" });
  assert.equal(annualWallet.reset_kind, "none");
  assert.equal(annualWallet.cadence, "annual");
  // A no-reset one-time buy is still expressible and is the only free-in-window case.
  const oneTime = subs.deriveCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "40", chargeCadence: "none" });
  assert.equal(oneTime.cadence, "none");
  // And the customOnboardArgs for the reopened quadrant send the recurring cadence
  // WITHOUT a reset date, which is what makes the RPC store a counted charge.
  const args = subs.customOnboardArgs(subs.validateCustomDraft(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "40", chargeCadence: "monthly" }).value);
  assert.equal(args.p_cadence, "monthly");
  assert.equal("p_reset_date" in args, false);
  assert.equal(args.p_price, 40);
});

test("the charge cadence is asked, not guessed: a price with no cadence is refused", () => {
  const base = { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false };
  // Price on the card, cadence untouched -> blocked, with a message beside the control.
  const unanswered = subs.validateCustomDraft({ ...base, price: "40", chargeCadence: "" });
  assert.equal(unanswered.valid, false);
  assert.match(unanswered.errors.chargeCadence, /once, monthly, or yearly/);
  assert.equal(unanswered.value, null);
  // Answer it and it passes, carrying the enum through.
  const answered = subs.validateCustomDraft({ ...base, price: "40", chargeCadence: "monthly" });
  assert.equal(answered.valid, true);
  assert.equal(answered.value.chargeCadence, "monthly");
  // No price -> nothing to classify -> the control stays optional.
  const noPrice = subs.validateCustomDraft({ ...base, price: "", chargeCadence: "" });
  assert.equal(noPrice.valid, true);
  assert.equal(noPrice.value.chargeCadence, "none");
});

test("a no-reset monthly pool reads as recurring, never free", () => {
  const line = subs.describeCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "40", chargeCadence: "monthly" });
  assert.equal(line, "a prepaid balance of $40 that never resets, $40 a month.");
  const annual = subs.describeCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "480", chargeCadence: "annual" });
  assert.equal(annual, "a prepaid balance of $40 that never resets, $480 a year.");
  const oneTime = subs.describeCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "40", chargeCadence: "none" });
  assert.equal(oneTime, "a prepaid balance of $40 that never resets — $40 recorded as what it cost.");
});

test("a dated grant billed annually is expressible — the HeyGen shape (bills yearly, grants monthly)", () => {
  const heygen = subs.deriveCustomShape(
    { name: "HeyGen", provider: "HeyGen", amount: "1706", unit: "credits", resetDate: "2026-09-07", rollover: false, price: "288", chargeCadence: "annual" });
  assert.equal(heygen.reset_kind, "fixed");        // grants monthly (the grant clock)
  assert.equal(heygen.reset_interval, "1 mon");
  assert.equal(heygen.cadence, "annual");          // billed annually (the charge clock)
  assert.equal(subs.describeCustomShape(
    { name: "HeyGen", provider: "HeyGen", amount: "1706", unit: "credits", resetDate: "2026-09-07", rollover: false, price: "288", chargeCadence: "annual" }),
    "a renewing allotment of 1,706 credits, resetting monthly from 7 Sep at $288 a year — what you don't spend is gone.");
});

test("charge is independent of refill in the preview too: a dated grant billed once still shows its price", () => {
  // The regression the split introduced: describeCustomShape only followed the
  // charge on the no-reset branch; a dated grant billed 'once' dropped the price.
  assert.equal(subs.describeCustomShape(
    { name: "Freepik", provider: "Freepik", amount: "5000", unit: "credits", resetDate: "2026-09-15", rollover: false, price: "20", chargeCadence: "none" }),
    "a renewing allotment of 5,000 credits, resetting monthly from 15 Sep, $20 paid once — what you don't spend is gone.");
  assert.equal(subs.describeCustomShape(
    { name: "Sora", provider: "OpenAI", amount: "1500", unit: "credits", resetDate: "2026-09-06", rollover: true, price: "99", chargeCadence: "none" }),
    "a balance of 1,500 credits topped up monthly from 6 Sep, $99 paid once — what you don't spend carries forward.");
});

test("the preview asks, it does not guess: a price with the charge untouched states no cadence", () => {
  // A price entered but the charge control never clicked. validate blocks the
  // submit; the preview must not silently assert 'once' before he answers.
  const draft = { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "99", chargeCadence: "" };
  const line = subs.describeCustomShape(draft);
  assert.equal(line, "a prepaid balance of $40 that never resets.");   // the amount, but no charge
  assert.doesNotMatch(line, /99/);   // the untouched price is not asserted as a cadence
  // A "$"- or comma-formatted price reads the same in the preview as it is written.
  assert.equal(subs.describeCustomShape(
    { name: "Fal", provider: "fal.ai", amount: "40", unit: "usd", resetDate: "", rollover: false, price: "$1,200", chargeCadence: "annual" }),
    "a prepaid balance of $40 that never resets, $1,200 a year.");
});

test("provider is required in the card, not discovered three inserts later", () => {
  // subscriptions.provider is `text not null` (migration 21). Without a check here
  // a blank one surfaces as a raw null-value-in-column error from an insert the
  // user never saw.
  const blank = subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, provider: "  " });
  assert.equal(blank.valid, false);
  assert.match(blank.errors.provider, /provider/i);
  assert.equal(blank.value, null);
  assert.match(customMigration(), /a provider is required — it is what the charge is filed under/);
  const ok = subs.validateCustomDraft(CUSTOM_BRANCHES.renewing);
  assert.equal(ok.valid, true);
  assert.equal(ok.value.provider, "Freepik");
});

test("the number and its unit are what make the dial exist", () => {
  // A tool with no limit_buckets row produces no bucket_status row, no rollup and
  // no dial — it is tracked and invisible. The amount is not optional for that reason.
  const noAmount = subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "" });
  assert.equal(noAmount.valid, false);
  assert.match(noAmount.errors.amount, /no dial/);
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "0" }).valid, false);
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "-5" }).valid, false);
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "abc" }).valid, false);
  // numeric(16,4) — 12 digits before the decimal, the same bound the RPC raises on.
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "1000000000000" }).valid, false);
  assert.match(customMigration(), /the amount is too large to store \(max 12 digits before the decimal\)/);
  // Commas are how a person writes five thousand.
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, amount: "5,000" }).value.amount, 5000);
  // Every usage_unit value, and only those. 'minutes' was added by migration 22
  // and four live catalog templates use it, so leaving it out would make the card
  // unable to express a shape the catalog already ships.
  assert.deepEqual(subs.CUSTOM_UNITS.map(([value]) => value).sort(),
    ["credits", "messages", "minutes", "percent", "requests", "tokens", "usd"]);
  const unitEnum = readFileSync(resolve("db/migrations/20260701000001_foundation.sql"), "utf8");
  assert.match(unitEnum, /create type usage_unit as enum \('tokens', 'requests', 'credits', 'usd', 'messages', 'percent'\)/);
  assert.match(readFileSync(resolve("db/migrations/20260701000022_credit_grants.sql"), "utf8"),
    /alter type usage_unit add value if not exists 'minutes'/);
  // A unit the enum does not carry can never be sent.
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, unit: "bananas" }).value.unit, "credits");
});

test("a custom tool is refused the name of a catalog preset, and steered to the picker", () => {
  // The Add-a-tool grid builds its "already have it" set from tools.name, so a
  // custom tool called "Cursor" silently deletes the real Cursor card. The RPC
  // refuses it; catching it here is what puts the message beside the field.
  const shadow = subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, name: "cursor" },
    { catalogNames: ["Cursor", "ChatGPT"], toolNames: [] });
  assert.equal(shadow.valid, false);
  assert.match(shadow.errors.name, /already in the catalog/);
  assert.match(shadow.errors.name, /list above/, "the message is a hand-off to the picker, not a dead end");
  assert.match(customMigration(), /is already in the catalog — add it from the catalog list/);
  // Two custom tools of one name merge into one doubled rollup rather than erroring,
  // because groupByTool keys on the display name.
  const dup = subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, name: "FREEPIK" },
    { catalogNames: [], toolNames: ["Freepik"] });
  assert.equal(dup.valid, false);
  assert.match(dup.errors.name, /already track Freepik/);
  assert.match(customMigration(), /you already have a custom tool called % — rename this one/);
  assert.equal(subs.validateCustomDraft({ ...CUSTOM_BRANCHES.renewing, name: "   " }).errors.name,
    "A name is required — it is the only thing identifying a custom tool.");
});

test("the card sends only the answers it was given, under the RPC's own argument names", () => {
  const sql = customMigration();
  const args = (draft) => subs.customOnboardArgs(subs.validateCustomDraft(draft).value);
  // buildRpc binds exactly the keys present and lets the rest fall to their SQL
  // defaults (local/src/postgrest.mjs). An explicit null would override them — that
  // is how p_unit arrives null on a NOT NULL column.
  assert.deepEqual(args(CUSTOM_BRANCHES.prepaid),
    { p_name: "Pika", p_provider: "Pika", p_amount: 250, p_unit: "usd", p_cadence: "none" });
  assert.deepEqual(args(CUSTOM_BRANCHES.renewing),
    { p_name: "Freepik", p_provider: "Freepik", p_amount: 5000, p_unit: "credits", p_cadence: "monthly", p_reset_date: "2026-09-15", p_price: 20 });
  assert.deepEqual(args(CUSTOM_BRANCHES.rollover),
    { p_name: "Sora Pool", p_provider: "OpenAI", p_amount: 1500, p_unit: "credits", p_cadence: "monthly", p_reset_date: "2026-09-06", p_rollover: true, p_price: 99 });
  // p_cadence IS sent now (TT-076): the card asks the charge question outright, so
  // the client is the authority — the RPC's reset-derived default would otherwise
  // force a no-reset pool to 'none' and report it free. p_plan_label is still not
  // sent: the card never asked, so the function defaults it to the tool name.
  for (const draft of Object.values(CUSTOM_BRANCHES)) {
    const sent = args(draft);
    assert.equal("p_cadence" in sent, true);
    assert.ok(["none", "monthly", "annual"].includes(sent.p_cadence), "p_cadence is a valid billing_cadence");
    assert.equal("p_plan_label" in sent, false);
    assert.equal("p_managed_via" in sent, false);
    for (const key of Object.keys(sent)) assert.match(sql, new RegExp(`\\n  ${key}\\s`), `${key} is a declared parameter`);
  }
});

test("Add anything calls the sibling RPC and keeps its own status line", () => {
  const app = appSource();
  // NOT a second onboard_subscription: local/src/postgrest.mjs resolves an RPC by
  // proname alone and reads rows[0], so an overload would silently break the
  // catalog path depending on pg_proc scan order.
  assert.match(app, /sb\.rpc\("onboard_custom_subscription", customOnboardArgs\(checked\.value\)\)/);
  assert.match(app, /sb\.rpc\("onboard_subscription", \{/, "the catalog picker still calls the slug branch");
  // `msg` is a SHARED line rendered inside the Add-a-tool div, and its colour is
  // inferred from its text — success copy containing a colon renders amber under
  // the wrong heading. The new card owns its own state and tests its own text.
  assert.match(app, /const \[customMsg, setCustomMsg\] = useState\(""\)/);
  assert.match(app, /\$\{customMsg\?html`<div class="text-\[12px\] mt-2" style=\$\{\{color:customMsg\.startsWith\("added"\)\?COLORS\.ready:COLORS\.conserve\}\}/);
  const cardStart = app.indexOf("// TT-071 — Add anything. The sibling of the picker above");
  assert.ok(cardStart > 0);
  const card = app.slice(cardStart);
  assert.doesNotMatch(card, /setMsg\(/, "the card never writes the shared status line");
  // Validation runs before the call, so a reasonable answer gets a sentence in the
  // form rather than a round trip and a raw Postgres error.
  const handler = app.slice(app.indexOf("const submitCustom = async"), app.indexOf("// A rise waits on its reason"));
  assert.ok(handler.indexOf("validateCustomDraft") < handler.indexOf("sb.rpc"));
  assert.match(handler, /if \(!checked\.valid\) \{ setCustomMsg\(""\); return; \}/);
  assert.match(handler, /onChanged\?\.\(\)/, "the ledger reloads through the same path every other writer uses");
  // The success line must not promise a feed that cannot exist for a custom tool:
  // no helper tick and no extension visit can reach a platform no connector knows.
  const success = /setCustomMsg\(`added \$\{checked\.value\.name\} — ([^`]+)`\)/.exec(handler);
  assert.ok(success, "the success copy names the tool that was added");
  assert.match(success[1], /nothing can feed it automatically/);
  assert.doesNotMatch(success[1], /helper tick|extension visit|dial appears/);
});

test("the carry-over question appears only once there is a date to carry across", () => {
  const app = appSource();
  const cardStart = app.indexOf("// TT-071 — Add anything. The sibling of the picker above");
  const card = app.slice(cardStart, app.indexOf("const keyByName", cardStart));
  // Gated on the reset date, and cleared when the date is cleared.
  assert.match(card, /\$\{d\.resetDate \? html`<div class="flex flex-col gap-1">\s*\n\s*<span class="text-\[11px\] uppercase tracking-\[\.12em\] text-faint">On the refill date<\/span>/);
  assert.match(card, /\.\.\.\(e\.target\.value\?\{\}:\{rollover:false\}\)/);
  // The copy states the consequence, not the schema: no "rollover", no "prepaid_balance".
  assert.match(card, /What's left is gone/);
  assert.match(card, /What's left carries over/);
  assert.match(card, /Unspent balance stacks on top of the next refill/);
  assert.match(card, /forfeited/);
  // Seven questions, and the unit is a closed list rather than free text.
  assert.match(card, /What is it/);
  assert.match(card, /Who bills you/);
  assert.match(card, /How many you have":"How many you get/);
  assert.match(card, /<select class="w-32" value=\$\{d\.unit\}/);
  assert.match(card, /CUSTOM_UNITS\.map\(\(\[value,label\]\)=>html`<option value=\$\{value\} key=\$\{value\}>\$\{label\}<\/option>`\)/);
  assert.match(card, /Refills on/);
  // "Price", not "Paying" — one word for money everywhere (TT-093).
  assert.match(card, /Price/);
  // The derivation is shown, never merely applied.
  assert.match(card, /What gets created/);
  assert.match(card, /\$\{describeCustomShape\(d\)\}/);
  for (const field of ["kind", "reset", "charge", "intent", "feed", "dial"])
    assert.match(card, new RegExp(`<span>${field} <b class="text-dim">`));
  // Invalid fields are announced, not just refused.
  assert.match(card, /aria-invalid=\$\{bad\("name"\)\}/);
  assert.match(card, /aria-invalid=\$\{bad\("provider"\)\}/);
  assert.match(card, /aria-invalid=\$\{bad\("amount"\)\}/);
});

test("the charge question is its own control, asked outside the refill-date gate (TT-076)", () => {
  const app = appSource();
  const cardStart = app.indexOf("// TT-071 — Add anything. The sibling of the picker above");
  const card = app.slice(cardStart, app.indexOf("const keyByName", cardStart));
  // The control exists, offers all three billing_cadence values, and writes chargeCadence.
  assert.match(card, /How often it charges/);
  assert.match(card, /\["none","Once"\],\["monthly","Monthly"\],\["annual","Yearly"\]/);
  assert.match(card, /onClick=\$\{\(\)=>setCustom\(\{chargeCadence:value\}\)\}/);
  assert.match(card, /aria-invalid=\$\{bad\("chargeCadence"\)\}/);
  // It must NOT be gated on the refill date: the charge axis is independent of the
  // reset axis, which is the whole point of the split. The chargeCadence control
  // sits before the `${d.resetDate ? ...}` rollover gate, not inside it.
  const chargeAt = card.indexOf("How often it charges");
  const gateAt = card.indexOf("${d.resetDate ? html`<div class=\"flex flex-col gap-1\">");
  assert.ok(chargeAt > 0 && gateAt > 0 && chargeAt < gateAt,
    "the charge control is rendered unconditionally, ahead of the reset-gated rollover block");
  // The price suffix reads the ANSWER three ways (/yr, /mo, once) and shows nothing
  // until the charge is picked — never guessing "once" for an unanswered charge.
  assert.match(card, /d\.chargeCadence==="annual"\?"\/yr":d\.chargeCadence==="monthly"\?"\/mo":d\.chargeCadence==="none"\?" once":""/);
});

test("the catalog picker counts both halves and never renders an empty grid", () => {
  const app = appSource();
  // Bulk instantiation would empty this grid: `addable` filters by name, so
  // turning all 26 presets on removes every card from the one affordance that
  // gives a preset its plan and its price.
  assert.doesNotMatch(app, /instantiate_all|--instantiate-all/);
  assert.match(app, /const addable = usable \? usable\.filter\(c => !isTracked\(c\)\) : null;/);
  assert.match(app, /const tracked = usable \? usable\.filter\(isTracked\) : null;/);
  assert.match(app, /\$\{addable\.length\} of \$\{usable\.length\} presets not tracked yet · \$\{tracked\.length\} already on the board/);
  // A fresh install has the catalog and zero tools, and both tabs are empty — the
  // only cue used to be a sentence in Ultra.
  assert.match(app, /\$\{tracked && tracked\.length === 0 \? html`<div class="text-\[12px\] text-dim mb-3">Nothing is tracked yet\./);
  assert.match(app, /Add anything<\/b>, below\./, "the first-run cue names its sibling card");
  // Already-tracked presets stay visible and inert, so the section reads honestly
  // at the other end of the curve too.
  assert.match(app, /Already tracked<\/div>/);
  assert.match(app, /class="flex items-center gap-3 bg-panel border border-line rounded-lg px-3\.5 py-3 opacity-50 cursor-default"/);
});

test("a custom row is never told to refresh a page that cannot exist", () => {
  const app = appSource();
  // "visit to refresh" is the remedy for a catalog tool the extension reads on a
  // page visit. TT-071 makes owner-named tools common, and nothing can ever visit
  // one — the only thing that moves the number is Sean typing it.
  assert.match(app, /const crStaleText = cr && isCustomTool\(cr\.tool\) \? "stale — enter its balance in Credits" : "stale — visit to refresh";/);
  assert.equal(derive.isCustomTool("Freepik"), true);
  assert.equal(derive.isCustomTool("Cursor"), false);
  assert.equal(derive.isCustomTool("Google Flow"), false);
  // Credits is the drawer tab the message names, and it is always present.
  const tabs = app.slice(app.indexOf("const drawerTabs = ["), app.indexOf("];", app.indexOf("const drawerTabs = [")));
  assert.match(tabs, /id:"credits", label:"Credits"/);
});

test("no second removal control ships beside the picker", () => {
  const app = appSource();
  // retire_tool (tool removal, migration 43) is still called from nowhere in the
  // dashboard — its dashboard inverse is a separate item. (TT-069 built plan
  // reactivation, which is subscription-level, not tool retirement.)
  assert.doesNotMatch(app, /retire_tool/);
  assert.doesNotMatch(app, /Stop tracking/i);
  // Ending the plan remains the one soft removal, and it lives in the row, not here.
  assert.equal((app.match(/sb\.rpc\("cancel_subscription"/g) || []).length, 1);
});

test("Add Credits shows only for a pool you can actually top up (TT-056)", () => {
  const app = appSource();
  // purchasable rides in on the supplemental limit_buckets select and gates the band.
  assert.match(app, /from\("limit_buckets"\)\.select\("id,label,rollover,anchor_at,reset_interval,purchasable"\)/);
  // A row with no pool at all still records purchases (Claude, Sean 2026-09-19);
  // a row whose only pool is bundled (Flow) still hides the band.
  assert.match(app, /const canPurchase = !subBalanceBuckets\.length \|\| subBalanceBuckets\.some\(\(b\) => b\.purchasable\)/);
  // The purchase lands on a retired purchasable pool when one exists, so no dial returns.
  assert.match(app, /\.select\("id,unit"\)\.in\("tool_id", toolIds\)\.eq\("purchasable", true\)\.limit\(1\)/);
  assert.match(app, /rowBucketIds\.has\(grant\.bucket_id\) \|\| \(rowSubId != null && grant\.subscription_id === rowSubId\)/);
  assert.match(app, /\$\{canPurchase \? html`<div class="settings-band settings-credit-add-band">/);
  // A hand-created top-up pool is itself purchasable.
  assert.match(app, /purchasable: true,\s+\/\/ TT-056/);
});

test("a cancelled plan can be reactivated from its own row (TT-069)", () => {
  const app = appSource();
  // The inverse of End plan, shown only once the plan is cancelled, beside its
  // ended date. It calls reactivate_subscription and reopens the charge from today.
  assert.match(app, /sb\.rpc\("reactivate_subscription", \{ p_subscription_id: server\.id \}\)/);
  assert.match(app, />\$\{busy===`reactivate:\$\{s\.key\}`\?"reactivating…":"Reactivate"\}<\/button>/);
  assert.match(app, /onClick=\$\{\(\)=>reactivatePlan\(s\)\}/);
  // The copy names the lawful gap — nothing before it is re-billed.
  assert.match(app, /nothing before it is re-billed/);
});

// TT-078: a usd overflow wallet's balance renders nowhere; its SPEND is what
// enters True Cost, and both surfaces must count the same money.
test("both True Cost call sites go through walletAwareCashEntries, and Ultra sees the grants", () => {
  const app = appSource();
  assert.doesNotMatch(app, /serverGrantsForRow\.map\(\(grant\) => \(\{ paidUSD: grant\.cost/,
    "the Settings row must not add usd-wallet purchases straight into cash");
  assert.match(app, /const cashEntries = walletAwareCashEntries\(\{\s*buckets: subBalanceBuckets, ledgerEntries: entries, grants: serverGrantsForRow, burn,/);
  assert.match(app, /function UltraFocusedDetail\(\{ gauge, valueRow, now, burn, creditGrants \}\)/);
  assert.match(app, /<\$\{UltraFocusedDetail\} gauge=\$\{slot\.rollup\} valueRow=\$\{valueRow\} now=\$\{now\} burn=\$\{burn\} creditGrants=\$\{creditGrants\}\/>/);
  assert.match(app, /<\$\{UltraView\}[\s\S]*?creditGrants=\$\{data\.creditGrants\}/);
  // The one-tool-one-surface skip stays: the wallet is still not a rail number.
  const d = readFileSync(resolve("dashboard/src/derive.js"), "utf8");
  assert.match(d, /if \(gaugeTools\.has\(r\.tool\)\) continue;/);
});

test("the drawer's PLAN picker names the plan through presetDraft and no longer copies the menu label (TT-082)", () => {
  const app = appSource();
  assert.match(app, /presetDraft\(editConf, p, s\.provider, s\.tools\?\.\[0\], editPlan\)/);
  assert.doesNotMatch(app, /cadence:"monthly", metered:p\.metered, label:p\.label/);
  assert.match(app, /customOnboardArgs, presetDraft,?[\s\S]{0,200}\} from "\.\/subs\.js"/);
});

test("a renewal mark's click lands in the subscription's drawer (TT-083)", () => {
  const app = appSource();
  assert.match(app, /function ValueReport\(\{[^)]*onChanged, focusSubscription, onFocusConsumed \}\)/);
  assert.match(app, /const row = rowsBySubId\[focusSubscription\.subscriptionId\];\s*if \(row\) openRow\(localKeyFor\(row\)\);\s*onFocusConsumed\?\.\(\);/);
  assert.match(app, /setFocusSub\(\{ subscriptionId, n: Date\.now\(\) \}\);\s*setTab\("settings"\);/);
  assert.match(app, /focusSubscription=\$\{focusSub\} onFocusConsumed=\$\{\(\)=>setFocusSub\(null\)\}/);
  // one open path: Edit and the mark both go through openRow
  assert.match(app, /openRow\(localKey\);\s*\}\} aria-expanded=\$\{isOpen\}/);
  const hero = app.indexOf('class="settings-identity-mark"');
  const verdict = app.indexOf("settings-verdict-mark", hero);
  const badge = app.indexOf("<${UltraRenewalBadge}", hero);
  assert.ok(hero > 0 && verdict > hero && badge > verdict && badge - hero < 1200, "hero mounts the mark after the verdict glyph");
  assert.match(app, /marks\.bySubscription\[server\.id\]/);
  assert.match(htmlSource(), /\.ultra-renewal-badge\.settings-renewal-badge\{/);
});

// TT-084: a Downgrade or Upgrade decision keeps the card up and opens the
// restate step; the drawer shows the same step for a decision never restated.
// Owner ruling (Sean 2026-09-13). The app records and never contacts a provider.
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  // Walk the parameter list by paren depth, then brace-match from the "{" that
  // opens the body. The old version anchored on the first `){` after the name —
  // which a destructured signature (`function F({ a, b }) {`) never contains, so
  // it matched one deep inside the body and returned far more than the function.
  // Every negative assertion against it was vacuously true; that is how the
  // extension card's own tests were able to pass while it sat in SetupGuide.
  let i = source.indexOf("(", start), parens = 0;
  for (; i < source.length; i++) {
    if (source[i] === "(") parens++;
    else if (source[i] === ")" && --parens === 0) break;
  }
  i = source.indexOf("{", i);
  assert.ok(i > start, `${name} has a body`);
  let depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) break;
  }
  return source.slice(start, i + 1);
}

test("the renewal decision lives at the top of the row's Plan tab, and the card below the fold is gone (TT-087)", () => {
  const app = appSource();
  const block = functionBody(app, "RenewalDecision");
  assert.match(block, /sb\.rpc\("decide_renewal_review", \{ p_review_id: t\.review_id, p_decision: decision \}\)/);
  // One answer per renewal: pending siblings with the same renewal_on take the same decision.
  assert.match(block, /x\.status === "pending" && x\.renewal_on === r\.renewal_on/);
  assert.match(app, /siblings=\$\{\(renewals\|\|\[\]\)\.filter\(r => r\.subscription_id === server\.id\)\}/);
  assert.match(block, /DECISIONS\.map\(d => html`<button/);
  assert.match(block, /Renewal to decide/);
  // Sean 2026-09-19: the block's Cancel ends the plan too, behind an End it
  // step, through the same endPlan the band's Cancel uses. Still nothing is
  // sent to the provider, and the copy says so.
  assert.match(block, /records your decision; Cancel also ends the plan here\. Nothing is sent to \$\{provider\}\./);
  assert.match(block, /if \(d\.id === "cancel"\) \{ setEndArmed\(true\); return; \}/);
  assert.match(block, /if \(decision === "cancel" && onEndPlan && !\(await onEndPlan\(\)\)\)/);
  assert.match(app, /onEndPlan=\$\{\(\)=>endPlan\(s\)\}/);
  assert.match(block, /restate the plan below so True Cost stays right/);
  assert.match(block, /iOS Settings → Subscriptions/);
  // Mounted first thing in the Plan tab, only while a review is due or overdue, above the band.
  const plan = app.indexOf('${drawerTab==="plan"?html`');
  const band = app.indexOf('<div class="settings-band">', plan);
  const mount = app.indexOf("<${RenewalDecision} review=${openReview}", plan);
  assert.ok(plan > 0 && mount > plan && mount < band, "decision block precedes the plan band");
  assert.match(app, /const rowMark = server \? marks\.bySubscription\[server\.id\] \?\? null : null;\s*const openReview = rowMark \? \(renewals\|\|\[\]\)\.find\(r => r\.review_id === rowMark\.reviewId\) \?\? null : null;/);
  assert.match(app, /\$\{openReview \? html`\s*<\$\{RenewalDecision\}/);
  // No second surface below the fold: no section, no recordRenewal.
  assert.equal(app.indexOf("Renewals to review"), -1);
  assert.equal(app.indexOf("function RenewalReview("), -1);
  assert.equal(app.indexOf("recordRenewal"), -1);
  assert.doesNotMatch(app, /<span class="settings-band-label">renewal<\/span>/);
});

test("the drawer's Plan tab shows the restate step for an acknowledged decision never restated (TT-084)", () => {
  const app = appSource();
  const plan = app.indexOf('${drawerTab==="plan"?html`');
  const credits = app.indexOf('${drawerTab==="credits"?html`');
  const tab = app.slice(plan, credits);
  assert.match(app, /const restateDue = server && !restateCollapsed\.has\(server\.id\)\s*\? \(renewals\|\|\[\]\)\.find\(r => needsRestatement\(r\) && r\.subscription_id === server\.id\) \?\? null/);
  assert.match(tab, /\$\{restateDue \? html`/);
  assert.match(tab, /<\$\{RestatePlanStep\} review=\$\{restateDue\} server=\$\{server\} plans=\$\{purchasablePlans\(s\.provider\)\}/);
  assert.match(tab, /plan not restated yet: the ledger still says/);
  assert.match(tab, /If it already shows the new plan, Apply just confirms it\./);
  // Later collapses this row's block for the session; the flag lives in ValueReport, not in ledgerRow.
  assert.match(tab, /onLater=\$\{\(subId\) => setRestateCollapsed\(prev => new Set\(prev\)\.add\(subId\)\)\}/);
  assert.match(app, /const \[restateCollapsed, setRestateCollapsed\] = useState\(\(\) => new Set\(\)\);/);
  // The block sits under the band and above the period ribbon, styled like the intent prompt.
  const block = tab.indexOf("settings-restate-due");
  const ribbon = tab.indexOf('${ribbonInformative?html`<div class="settings-ribbon">');
  const bandEnd = tab.indexOf('${server?.pending_effective_on ?');
  assert.ok(bandEnd < block && block < ribbon);
  assert.match(tab, /class="settings-plan-intent settings-restate-due/);
  // A scheduled change shows in the renewal cell.
  assert.match(tab, /scheduled: \$\{server\.pending_label \?\? server\.label\} \$\{settingsMoney\(server\.pending_price\)\}\/\$\{\(server\.pending_cadence \?\? server\.cadence\)==="annual"\?"yr":"mo"\} from \$\{server\.pending_effective_on\} \(ledger rolls that day\)/);
  // The restatement drops the local plan draft so the editor reseeds from the server, keeping the fields the table has no column for.
  assert.match(app, /const dropLocalDraft = \(s\) => \{[\s\S]*?for \(const f of NON_SUBSCRIPTION_FIELDS\) if \(prev\[f\] != null\) kept\[f\] = prev\[f\];/);
  assert.match(app, /const onRestated = \(subId\) => \{\s*const s = raw\.find\(x => serverSubFor\(x\)\?\.id === subId\);\s*if \(s\) dropLocalDraft\(s\);\s*onChanged\?\.\(\);/);
});

test("the restate step calls restate_subscription_plan and every message says nothing was sent (TT-084)", () => {
  const app = appSource();
  const step = functionBody(app, "RestatePlanStep");
  assert.match(step, /sb\.rpc\("restate_subscription_plan", args\)/);
  assert.match(step, /restatePlanArgs\(review\.review_id, conf, draft\.effectiveOn, catalogAsOf\(review\.provider\)\)/);
  assert.match(step, /<input type="date" value=\$\{draft\.effectiveOn \?\? ""\}/);
  assert.match(step, /Applies from the effective date: every day before it keeps the old price, every day from it carries the new one\. A future date schedules it and the ledger rolls that day\. This writes Tokenburn's ledger only; it never contacts \$\{provider\}\./);
  // Every template literal that reads as a message to Sean carries the no-contact line.
  const messages = [...step.matchAll(/`((?:Ledger restated|Scheduled|Recorded|couldn't restate|enter the|a custom plan)[^`]*)`/g)].map(m => m[1]);
  assert.ok(messages.length >= 5, `found ${messages.length} messages`);
  for (const m of messages)
    assert.ok(/Nothing was sent|never contacts|\$\{nothing\}/.test(m), `message says nothing was sent: ${m}`);
  assert.match(step, /const nothing = `Nothing was changed and nothing was sent to \$\{provider\}\.`;/);
  // The card's decide message for downgrade/upgrade names the follow-through.
  assert.match(app, /Nothing was sent to \$\{provider\}: you still make the change there\. Once you have, restate the plan below so True Cost stays right\./);
  // No em dash anywhere in the step (its copy uses colons and hyphens).
  assert.ok(!step.includes("\u2014"), "no em dash inside RestatePlanStep");
  // A guard, not a write: price, date and (for custom) a label are checked before the RPC.
  assert.match(step, /if \(price == null \|\| !isFinite\(price\) \|\| price < 0\)/);
  assert.match(step, /if \(!dateOrNull\(draft\.effectiveOn\)\)/);
  assert.match(step, /if \(!preset && !label\)/);
});

test("every active row offers Renew, Downgrade and Cancel, recorded against the next renewal", () => {
  const app = appSource();
  assert.match(app, /const planAction = planActionState\(\{/);
  assert.match(app, /onClick=\$\{\(\)=>decidePlan\(s, planAction\.reviews, "keep"\)\}/);
  assert.match(app, /onClick=\$\{\(\)=>decidePlan\(s, planAction\.reviews, "downgrade"\)\}/);
  // The record is the same RPC the due-review block writes; nothing new is stored.
  assert.match(app, /const decidePlan = async[\s\S]{0,400}sb\.rpc\("decide_renewal_review", \{ p_review_id: r\.review_id, p_decision: decision \}\)/);
  // With no renewal to decide, Renew and Downgrade are disabled rather than silently doing nothing.
  assert.match(app, /disabled=\$\{!!busy \|\| !planAction\.reviews\.length\}/);
});

// ---- TT-093: a plan has a name; what it costs is a separate fact -----------

test("the plan dropdowns show a NAME, never price-list text (TT-093)", async () => {
  const app = appSource();
  // Both the Add card and the drawer's Plan tab resolve through planDisplayName.
  const opts = [...app.matchAll(/<option value=\$\{p\.id\} key=\$\{p\.id\}>([^<]*)<\/option>/g)].map(m => m[1]);
  assert.ok(opts.length >= 2, `expected both dropdowns, found ${opts.length}`);
  for (const o of opts)
    assert.equal(o, "${planDisplayName(p)}", `dropdown must render the plan name, got ${o}`);
  assert.match(app, /import \{[^}]*planDisplayName[^}]*\} from "\.\/catalog\.js";/);
});

test("no catalog plan name carries a price (TT-093)", async () => {
  const { CATALOG, planDisplayName } = await import("../src/catalog.js");
  for (const [provider, c] of Object.entries(CATALOG))
    for (const p of c.plans) {
      const name = planDisplayName(p);
      assert.ok(name, `${provider}/${p.id} has no display name`);
      assert.ok(!/[$£€]|\/mo|\/yr/.test(name),
        `${provider}/${p.id} name still carries money: ${name}`);
    }
});

test("plan names are unique within a provider, so a dropdown is unambiguous (TT-093)", async () => {
  const { CATALOG, planDisplayName } = await import("../src/catalog.js");
  for (const [provider, c] of Object.entries(CATALOG)) {
    const names = c.plans.map(planDisplayName);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    assert.deepEqual(dupes, [], `${provider} has colliding plan names: ${dupes.join(", ")}`);
  }
});

test("the period ribbon hides while it would only repeat the Plan band (TT-093)", () => {
  const app = appSource();
  // One still-open segment says exactly what the band above already says.
  assert.match(app, /const ribbonInformative = ribbon\.length > 1 \|\| ribbon\.some\(seg => !seg\.open\);/);
  assert.match(app, /\$\{ribbonInformative\?html`<div class="settings-ribbon">/);
  assert.ok(!app.includes('${ribbon.length?html`<div class="settings-ribbon">'),
    "the old unconditional-on-length ribbon guard is gone");
});

test("the Add card asks for a name only when no catalog plan supplies one (TT-093)", () => {
  const app = appSource();
  assert.match(app, /\$\{!d\.planId \? html`<label[^`]*Name it/);
  // The standalone "Plan name" field beside a populated dropdown is gone.
  assert.ok(!/>Plan name\n/.test(app), "the redundant Plan name field is gone");
  // Price reads as a fact until you say yours differs.
  assert.match(app, /I pay a different price/);
});

// ---- TT-093: the first run says what to do next ---------------------------

test("the setup guide reports each step from real evidence, never assertion", () => {
  const app = appSource();
  const guide = functionBody(app, "SetupGuide");
  // A tool on the board, the LaunchAgent plist on disk, a reading in the store.
  assert.match(guide, /const hasTool\s*= \(tools \|\| \[\]\)\.length > 0;/);
  assert.match(guide, /const helperOn\s*= !!health\?\.helperInstalled;/);
  assert.match(guide, /const hasReading\s*= Number\(readings \|\| 0\) > 0;/);
  // The order is the order that works: the helper can feed nothing until a
  // tool exists, so the tool comes first.
  const titles = [...guide.matchAll(/title: "([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(titles, ["Tell it what you pay for", "Install the helper", "Watch a dial fill"]);
});

test("the setup guide hands over a runnable command, not a path to work out", () => {
  const app = appSource();
  const guide = functionBody(app, "SetupGuide");
  assert.match(guide, /const cmd = helperDir \? `cd "\$\{helperDir\}" && \.\/schedule\/install\.sh 300` : null;/,
    "quoted, so a folder with a space in its name still works");
  assert.match(guide, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(guide, /copy\(cmd, "helper"\)/);
  // No command invented when the server could not find the helper.
  assert.match(guide, /\(!helperOn && cmd\) \?/);
});

test("the setup guide's hooks sit above every early return in App (React #310)", () => {
  const app = appSource();
  const appStart = app.indexOf("function App(){");
  const health = app.indexOf("const [health, setHealth] = useState(null);", appStart);
  const firstEarlyReturn = app.indexOf('if (!data) return html`', appStart);
  assert.ok(health > appStart && health < firstEarlyReturn,
    "health/guide hooks must run on every render, or React miscounts hooks");
});

test("Ultra's empty state no longer points at the retired --instantiate flag", () => {
  const app = appSource();
  assert.ok(!app.includes("run the helper (--instantiate)"),
    "the picker replaced --instantiate as the way to add a tool");
  assert.match(app, /No dials yet — pick the tools you pay for in <b class="text-ink">Settings<\/b>/);
});

test("healthz reports what the browser cannot see for itself", async () => {
  const src = await import("node:fs").then(fs =>
    fs.readFileSync(new URL("../../local/src/server.mjs", import.meta.url), "utf8"));
  assert.match(src, /helperDir: helperRunnable \? helperDir : null,/);
  // Installed means a job whose node and script still exist (local/src/helper-job.mjs),
  // not merely a plist on disk; the setup guide names what went missing.
  assert.match(src, /const helperJob = helperJobStatus\(\)/);
  assert.match(src, /helperInstalled: helperJob\.installed,/);
  assert.match(src, /helperProblem: helperJob\.problem,/);
  const app = appSource();
  assert.match(app, /health\.helperProblem\?\.kind === "node-missing"/);
  assert.match(app, /health\.helperProblem\?\.kind === "script-missing"/);
  // Resolved as a sibling of local/, the shape the .app bundle preserves.
  assert.match(src, /const helperDir = join\(HERE, '\.\.', '\.\.', 'helper'\)/);
});

// ---- TT-090: the bundle must carry what the setup guide tells you to run ---

test("the runtime is staged before the Rust build, or a fresh clone cannot compile", async () => {
  // tauri's build script checks bundle.resources' glob while compiling. Staged
  // in beforeBundleCommand, resources/ only existed in a checkout that had built
  // before; building the release DMG from the payload found it.
  const fs = await import("node:fs");
  const conf = JSON.parse(fs.readFileSync(new URL("../../desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(conf.build.beforeBuildCommand, "sh src-tauri/stage-resources.sh");
  assert.equal(conf.build.beforeBundleCommand, undefined);
  assert.deepEqual(conf.bundle.resources, ["resources/**/*"]);
});

test("stage-resources.sh stages helper/schedule, or the guide's command cannot run", async () => {
  const fs = await import("node:fs");
  const sh = fs.readFileSync(new URL("../../desktop/src-tauri/stage-resources.sh", import.meta.url), "utf8");
  assert.match(sh, /cp -R "\$REPO\/helper\/schedule"\s+"\$OUT\/helper\/schedule"/,
    "the DMG's setup guide hands out `cd <helperDir> && ./schedule/install.sh`");
});

test("stage-resources.sh stages the extension and the config example, which the store publishes on start", async () => {
  const fs = await import("node:fs");
  const sh = fs.readFileSync(new URL("../../desktop/src-tauri/stage-resources.sh", import.meta.url), "utf8");
  for (const part of ["src", "icons"])
    assert.match(sh, new RegExp(`cp -R "\\$REPO/extension/${part}"\\s+"\\$OUT/extension/${part}"`));
  assert.match(sh, /cp\s+"\$REPO\/extension\/manifest\.json"\s+"\$OUT\/extension\/manifest\.json"/);
  assert.match(sh, /cp\s+"\$REPO\/helper\/local-config\.example\.json"/);
  assert.match(sh, /cp -R "\$REPO\/helper\/statusline"/);
  const srv = fs.readFileSync(new URL("../../local/src/server.mjs", import.meta.url), "utf8");
  assert.match(srv, /extensionDir: userFiles\.extensionDir,/);
  assert.match(srv, /helperConfigPath: userFiles\.helperConfigPath,/);
  assert.match(appSource(), /health\?\.extensionDir/);
});

test("Show in Finder names a folder, never a path, and is granted to the store's origin", async () => {
  const fs = await import("node:fs");
  const rs = fs.readFileSync(new URL("../../desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");
  const toml = fs.readFileSync(new URL("../../desktop/src-tauri/permissions/app-commands.toml", import.meta.url), "utf8");
  assert.match(rs, /fn reveal_folder\(which: String\)/);
  assert.match(rs, /_ => return Err\("unknown folder"\.into\(\)\)/);
  assert.match(rs, /\n            reveal_folder,\n/, "registered in generate_handler");
  // Without the grant an invoke from http://127.0.0.1:6601 fails silently.
  assert.match(toml, /"reveal_folder",/);
  assert.match(appSource(), /invoke\("reveal_folder", \{ which: "extension" \}\)/);
});

test("healthz reports helperDir only when schedule/install.sh is actually there", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../local/src/server.mjs", import.meta.url), "utf8");
  assert.match(src, /const helperRunnable = !fromDiskImage && existsSync\(join\(helperDir, 'schedule', 'install\.sh'\)\)/);
  assert.match(src, /helperDir: helperRunnable \? helperDir : null,/);
  assert.ok(!src.includes("helperDir: existsSync(helperDir) ? helperDir : null"),
    "a directory check alone handed out a command that could not run");
});

test("the helper never writes its state or reads its config inside the signed app bundle", async () => {
  const { helperPaths } = await import("../../helper/src/paths.mjs");
  const home = "/Users/someone";
  const support = `${home}/Library/Application Support/Tokenburn`;
  const bundled = helperPaths("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", {}, home);
  assert.deepEqual(bundled, { inBundle: true, stateDir: support, configPath: `${support}/local-config.json` });
  // A checkout keeps both beside the source, so nobody's change-detection cache resets.
  const checkout = helperPaths("/code/tokenburn/helper/src", {}, home);
  assert.deepEqual(checkout, { inBundle: false, stateDir: "/code/tokenburn/helper", configPath: "/code/tokenburn/helper/local-config.json" });
  const env = { TOKENBURN_HELPER_STATE: "/tmp/s", TOKENBURN_HELPER_CONFIG: "/tmp/c.json" };
  const over = helperPaths("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", env, home);
  assert.equal(over.stateDir, "/tmp/s");
  assert.equal(over.configPath, "/tmp/c.json");
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../helper/src/index.mjs", import.meta.url), "utf8");
  assert.match(src, /helperPaths\(here\)/);
  assert.match(src, /const p = CONFIG_PATH;/);
  assert.match(src, /IN_APP_BUNDLE \? "helper-state\.json" : "local-state\.json"/);
});

test("QUICKSTART.md exists for the links that point at it", async () => {
  const fs = await import("node:fs");
  const here = new URL("../../", import.meta.url);
  assert.ok(fs.existsSync(new URL("docs/QUICKSTART.md", here)), "README and INSTALL both link to it");
  for (const f of ["README.md", "docs/INSTALL.md"])
    assert.match(fs.readFileSync(new URL(f, here), "utf8"), /QUICKSTART\.md/);
});

test("no helper command is offered while running from a mounted disk image", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../local/src/server.mjs", import.meta.url), "utf8");
  assert.match(src, /const fromDiskImage = helperDir\.startsWith\('\/Volumes\/'\)/);
  assert.match(src, /const helperRunnable = !fromDiskImage && existsSync\(join\(helperDir, 'schedule', 'install\.sh'\)\)/);
  assert.match(src, /helperFromDiskImage: fromDiskImage,/);
  // install.sh bakes an absolute path into the LaunchAgent; /Volumes dies on eject.
  const app = appSource();
  assert.match(app, /health\.helperFromDiskImage/);
  assert.match(app, /Drag it to Applications and open it from there first/);
  // Every non-command state says something. These three used to fall through
  // to "Paste this in Terminal:" above a code block that never rendered.
  assert.match(app, /health == null\s*\?\s*"Checking…"/);
  assert.match(app, /!cmd\s*\?\s*"This copy of Tokenburn cannot find its own helper/);
});

// ---- doc drift: numbers the docs quote must match the repo -----------------
//
// Deliberately narrow. These match only phrasings that assert a CURRENT total,
// not historical anecdotes ("the 35 migrations that existed then") or subset
// counts ("the other 13 catalog presets"). A guard that cries wolf gets
// disabled, and then it guards nothing.

test("documents that state the current migration total state the real one", async () => {
  const fs = await import("node:fs");
  const root = new URL("../../", import.meta.url);
  const actual = fs.readdirSync(new URL("db/migrations", root)).filter(f => f.endsWith(".sql")).length;
  const CURRENT_TOTAL = [
    /applied (\d+) new migration/,        // the server's own first-run line
    /all (\d+) migrations/,               // "all 56 migrations + seed"
    /There are (\d+) of them/,            // local/README's count
    /(\d+) migrations, \d+ catalog presets/, // the first-run install summary
    /fewer than (\d+) migrations applied/,
  ];
  for (const f of ["README.md", "docs/INSTALL.md", "docs/QUICKSTART.md", "local/README.md"]) {
    const text = fs.readFileSync(new URL(f, root), "utf8");
    for (const re of CURRENT_TOTAL) {
      const m = text.match(re);
      if (m) assert.equal(Number(m[1]), actual, `${f}: ${JSON.stringify(m[0])} but the repo has ${actual}`);
    }
  }
});

test("documents that state the current preset total state the real one", async () => {
  const fs = await import("node:fs");
  const root = new URL("../../", import.meta.url);
  const CURRENT_TOTAL = [
    /(\d+) presets ship/,
    /(\d+) presets are already there/,
    /It lists all (\d+) presets/,
    /\d+ migrations, (\d+) catalog presets/,
  ];
  for (const f of ["README.md", "docs/INSTALL.md", "docs/QUICKSTART.md", "docs/KNOWN-LIMITS.md"]) {
    const text = fs.readFileSync(new URL(f, root), "utf8");
    for (const re of CURRENT_TOTAL) {
      const m = text.match(re);
      if (m) assert.equal(Number(m[1]), 26, `${f}: ${JSON.stringify(m[0])} but the catalog ships 26`);
    }
  }
});


// ---- TT-090: the extension card is not the setup guide's to hide ----------
//
// Found by installing the build on a finished store, not by reading the diff.
// The folder path, its copy button and Show in Finder sat inside SetupGuide,
// which renders only while `!setupDone`. On any install with a tool, the helper
// scheduled and one reading — which is every working install — the card was
// unreachable, and that is exactly when someone goes looking for the folder.

test("the extension card is no longer inside the setup guide", () => {
  const guide = functionBody(appSource(), "SetupGuide");
  assert.ok(!/extensionDir/.test(guide),
    "SetupGuide must not decide whether the extension folder is reachable");
  assert.ok(!/reveal_folder/.test(guide),
    "Show in Finder belongs to the extension card, not the three steps");
});

test("the extension card renders on its own condition, never gated on showGuide", () => {
  const app = appSource();
  // Its own visibility, from its own evidence.
  assert.match(app, /const showExtensionCard = !extensionCardHidden && extensionNeedsSetup\(\{/);
  assert.match(app, /extensionDir: health\?\.extensionDir,/);
  assert.match(app, /ingestionSources: data\.ingestionSources,/);
  // Rendered as a sibling of the guide, in its own ternary — if these ever share
  // one condition again, the card goes back to being unreachable.
  const guideSlot = app.indexOf("${showGuide ? html`<${SetupGuide}");
  const cardSlot = app.indexOf("${showExtensionCard ? html`<${ExtensionCard}");
  assert.ok(guideSlot > 0 && cardSlot > guideSlot, "both are mounted, the card after the guide");
  assert.ok(!/showGuide[^\n]*ExtensionCard/.test(app), "the card is never inside the guide's ternary");
});

test("the loader reads ingestion_sources defensively and hands it to the card", () => {
  const app = appSource();
  assert.match(app, /c\.from\("ingestion_sources"\)\.select\("bucket_id,method"\)/);
  // null = not readable, [] = readable and empty. Both must stay tellable apart,
  // and neither may be read as "the extension is wanted here".
  assert.match(app, /ingestionSources = r\.error \? null : \(r\.data \|\| \[\]\);/);
  assert.match(app, /\} catch \{ ingestionSources = null; \}/);
  assert.match(app, /ultraPlacement, ingestionSources \}\);/);
});

test("the extension card's hook sits above every early return in App (React #310)", () => {
  const app = appSource();
  const appStart = app.indexOf("function App(){");
  const hook = app.indexOf("const [extensionCardHidden, setExtensionCardHidden] = useState(false);", appStart);
  const firstEarlyReturn = app.indexOf('if (!data) return html`', appStart);
  assert.ok(hook > appStart && hook < firstEarlyReturn,
    "or React miscounts hooks on the render where the card appears");
});

test("the extension card says how to update a copy Chrome is already running", () => {
  const card = functionBody(appSource(), "ExtensionCard");
  // An app update replaces the published folder; Chrome keeps running what it
  // read last, so the reload arrow is the whole point of coming back here.
  assert.match(card, /reload arrow on its card in chrome:\/\/extensions/);
  assert.match(card, /navigator\.clipboard\.writeText\(text\)/);
  // Only the installed app can ask Finder, and only for its own published copy.
  assert.match(card, /invoke\("reveal_folder", \{ which: "extension" \}\)/);
  assert.match(card, /Application Support\\\/Tokenburn\\\/extension\$/);
});

// ---- Settings leads with the thing you came to do -------------------------
//
// The setup guide's step 1 is "Tell it what you pay for", and its button opens
// Settings. On a store with nothing tracked that landed above two blocks that
// could not mean anything yet: a note explaining what headroom implies about
// rows that do not exist, and Ultra placement offering to save a list of
// nothing. Both wait for a first tool now, so "Add a tool" is what you arrive
// at. Found by Sean, walking through a first run.

test("with an empty ledger, Settings opens on Add a tool", () => {
  const app = appSource()
  // One signal, derived from the ledger rather than from the catalog, so a tool
  // added through "Add anything" counts as much as a preset does.
  assert.match(app, /const hasLedger = orderedRows\.length > 0;/)
  // Both blocks are gated on it.
  assert.match(app, /\$\{!openKey && hasLedger\?html`<div class="text-\[12px\] text-faint mt-1\.5">Headroom is never waste/)
  assert.match(app, /\$\{!openKey && hasLedger \? html`<\$\{UltraPlacementSettings\}/)
})

test("the Add a tool section itself is never gated on having tools", () => {
  // It is the way out of the empty state; hiding it would be a trap.
  const app = appSource()
  const addHeader = app.indexOf('>Add a tool</div>')
  assert.ok(addHeader > 0, "the Add a tool header is rendered")
  // The block it lives in opens on !openKey alone — no ledger condition.
  const blockStart = app.lastIndexOf('${!openKey?html`<div>', addHeader)
  assert.ok(blockStart > 0 && blockStart < addHeader,
    "Add a tool is inside the plain !openKey block, not a hasLedger one")
})
