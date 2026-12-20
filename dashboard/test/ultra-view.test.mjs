// TT-072, the UI half: the pool ring is mounted, and the empty state is TRUE
// for every population the owner can have.
//
// Two kinds of test in here, deliberately:
//   · executed  — ultra-lib.mjs is pure and importable, so the empty-state copy
//                 is decided by running the real function over populations built
//                 from the real ultraLayoutModel. "This sentence is true of every
//                 population" is a claim you have to run, not grep. The drafted
//                 version of this state was caught printing "Nothing is being
//                 tracked yet" over a stack of tracked, active, paid tools, and
//                 the counterexample below is that exact one.
//   · source    — app.js imports React and can never be imported, so what it
//                 MOUNTS is asserted against its text, the way every other
//                 app.js test in this directory does it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { groupByTool, ultraLayoutModel, gaugeBuckets, isWindowGauge, windowRingModel, windowDays, ultraFocusDetailModel, hidesStaleFive, cardVerdict, paceState } from "../src/derive.js";
import {
  monogramFontSize, ultraStageSlots, ultraStageState, formatBalance, balanceUnitLabel,
  gaugeBandModels, bandGeometry, worstBandVerdict, bandBadgeLabel,
  resetCreditsBadgeModel, dialCreditChipModel,
  ultraEditReorder, ultraEditHide, ultraEditShow, ultraEditFlip, ultraEditToEntries,
} from "../src/ultra-lib.mjs";
import { indexSubscriptions, ultraCostConf, subscriptionStorageKey, withWindowCost, planMonthlyPrice } from "../src/subs.js";

const appSource = () => readFileSync(resolve("dashboard/src/app.js"), "utf8");
const htmlSource = () => readFileSync(resolve("dashboard/index.html"), "utf8");
// These files explain themselves at length, and a comment that NAMES the thing
// it deliberately does not do would otherwise fail an assertion about the code.
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, "");

// ---------------------------------------------------------------------------
// Fixtures shaped like real bucket_status rows (verified field-for-field
// against http://127.0.0.1:6601/rest/v1/bucket_status on the live store).
// ---------------------------------------------------------------------------
let seq = 0;
function bucketRow(over = {}) {
  return {
    bucket_id: `b${++seq}`,
    tool_id: `t-${over.tool_name || "x"}`,
    tool_name: "Tool",
    label: "monthly credits",
    kind: "renewing_allotment",
    reset_kind: "fixed",
    intent: "maximize",
    feed_style: "snapshot",
    unit: "credits",
    allotment: "1000.0000",
    remaining: "500.0000",
    used_percent: "50.00",
    last_used_percent: null,
    last_remaining: null,
    pct_window_elapsed: "50.00",
    reset_at: "2026-09-06T05:00:00.000Z",
    seconds_left: 900000,
    measured_at: "2026-08-26T00:00:00.000Z",
    is_stale: false,
    is_active: true,
    reading_expired: false,
    alert_level: "ok",
    via: "manual",
    confidence: "manual",
    rollover: false,
    provider: "Acme",
    plan: "Pro",
    ...over,
  };
}
const percentWindow = (tool, label, interval) => bucketRow({
  tool_name: tool, label, unit: "percent", allotment: null,
  reset_kind: "rolling", reset_interval: interval,
});
// A pool ring: a stated ceiling and no clock. Denominated in MINUTES, not
// credits — a balance is a rail number, so a credit pool would never reach this
// surface, and these fixtures exist to exercise the pool surface itself.
const prepaidPool = (tool, amount, remaining = amount) => bucketRow({
  tool_name: tool, label: "prepaid minutes", kind: "prepaid_balance", reset_kind: "none",
  intent: "conserve", unit: "minutes", allotment: `${amount}.0000`, remaining: `${remaining}.0000`,
  used_percent: `${(100 * (amount - remaining) / amount).toFixed(2)}`,
  reset_interval: null, reset_at: null, seconds_left: null, pct_window_elapsed: null,
});
const uncappedBalance = (tool, label, remaining, unit = "credits") => bucketRow({
  tool_name: tool, label, kind: "prepaid_balance", reset_kind: "none", intent: "conserve",
  unit, allotment: null, remaining: `${remaining}`, used_percent: null,
  reset_interval: null, reset_at: null, seconds_left: null, pct_window_elapsed: null,
});

// Mirrors UltraView exactly: activeTools from the tools table, paidTools from
// the value rows, layout from ultraLayoutModel.
function population({ rows = [], tools = null, paid = true, densityRows = 1 } = {}) {
  const names = [...new Set(rows.map((r) => r.tool_name))];
  const toolTable = tools ?? names.map((name) => ({ name, is_active: true }));
  const activeTools = {};
  for (const t of toolTable) activeTools[t.name] = t.is_active !== false;
  const paidTools = {};
  for (const name of names) paidTools[name] = paid === true || (Array.isArray(paid) && paid.includes(name));
  const rollups = groupByTool(rows);
  const layout = ultraLayoutModel(rollups, { densityRows, activeTools, paidTools });
  return { rollups, layout, tools: toolTable, activeTools };
}
const stateOf = (p) => ultraStageState({ tools: p.tools, activeTools: p.activeTools, layout: p.layout });

// The house rule, as a test rather than a hope. Language about the work is fine;
// language grading the person is not.
const SHAME = /\b(shame|shameful|guilt|guilty|lazy|pathetic|embarrassing|you should have|neglect|ignored)\b/i;

// ===========================================================================
// 1. the monogram scales with the mark
// ===========================================================================
test("ToolIcon's monogram scales with the size prop and does not move at the old sizes", () => {
  // Every size ToolIcon is actually mounted at in app.js. 26 is the default and
  // is where the old hardcoded 10px came from, so it must not move.
  assert.equal(monogramFontSize(26), 10);
  assert.equal(monogramFontSize(28), 11);
  // The sizes that were broken: Ultra's provider mark and the pool dial's.
  assert.equal(monogramFontSize(110), 44);
  assert.equal(monogramFontSize(96), 38);
  assert.equal(monogramFontSize(56), 22);
  // The small badges keep a legible floor rather than shrinking to nothing.
  for (const size of [12, 16, 20]) assert.equal(monogramFontSize(size), 9);
  assert.equal(monogramFontSize(0), 9);
  assert.equal(monogramFontSize(null), 9);
  assert.equal(monogramFontSize("nonsense"), 9);
});

test("ToolIcon no longer hardcodes a font size on the monogram", () => {
  const source = appSource();
  const icon = source.slice(source.indexOf("function ToolIcon("), source.indexOf("// ---- cockpit v2"));
  assert.match(icon, /fontSize:monogramFontSize\(size\)/);
  assert.doesNotMatch(icon, /fontSize:\s*10\b/);
});

// ===========================================================================
// 2. the pool ring finally has somewhere to be
// ===========================================================================
test("ultraStageSlots: window dials first, then pool rings into the room left over", () => {
  const layout = {
    capacity: 3,
    gauges: [{ tool: "Claude Code" }],
    pools: [
      { id: "p1", tool: "Kraftwerk Voice", rollup: { tool: "Kraftwerk Voice" }, bucket: { label: "prepaid credits" } },
      { id: "p2", tool: "Zeta Render", rollup: { tool: "Zeta Render" }, bucket: { label: "prepaid credits" } },
    ],
    credits: [],
  };
  const { slots, overflowPools, railEntries } = ultraStageSlots(layout);
  assert.deepEqual(slots.map((s) => s.kind), ["gauge", "pool", "pool"]);
  assert.deepEqual(slots.map((s) => s.tool), ["Claude Code", "Kraftwerk Voice", "Zeta Render"]);
  assert.equal(overflowPools.length, 0);
  assert.equal(railEntries.length, 0);
  // The slot carries the SAME entry object derive handed over, not a copy — the
  // dial reads bucket.remaining/allotment straight off it.
  assert.equal(slots[1].entry, layout.pools[0]);
  assert.equal(slots[1].bucket, layout.pools[0].bucket);
});

test("a pool that will not fit the stage keeps its number on the rail", () => {
  const layout = {
    capacity: 3,
    gauges: [{ tool: "A" }, { tool: "B" }, { tool: "C" }],
    pools: [{ id: "p1", tool: "P", rollup: {}, bucket: {} }, { id: "p2", tool: "Q", rollup: {}, bucket: {} }],
    credits: [{ id: "c1", tool: "R", rollup: {}, bucket: {} }],
  };
  const { slots, overflowPools, railEntries } = ultraStageSlots(layout);
  assert.equal(slots.filter((s) => s.kind === "pool").length, 0);
  assert.deepEqual(overflowPools.map((e) => e.id), ["p1", "p2"]);
  // Nothing is dropped: 3 gauges on the stage, 3 balances on the rail.
  assert.deepEqual(railEntries.map((e) => e.id), ["c1", "p1", "p2"]);
});

test("every slot id is unique even when one tool owns two pools", () => {
  const rollup = { tool: "HeyGen" };
  const { slots } = ultraStageSlots({
    capacity: 6,
    gauges: [{ tool: "HeyGen" }],
    pools: [
      { id: "bucket-a", tool: "HeyGen", rollup, bucket: { label: "rollover credits" } },
      { id: "bucket-b", tool: "HeyGen", rollup, bucket: { label: "prepaid credits" } },
    ],
    credits: [],
  });
  assert.equal(new Set(slots.map((s) => s.id)).size, slots.length);
  // Which is the whole reason focus is keyed on the slot rather than the tool:
  // three surfaces here all answer to the name "HeyGen".
  assert.equal(new Set(slots.map((s) => s.tool)).size, 1);
});

test("no bucket is lost between the stage and the rail, at either density", () => {
  const rows = [
    percentWindow("Claude Code", "5-hour window", "05:00:00"),
    percentWindow("Claude Code", "weekly cap", "7 days"),
    uncappedBalance("Claude Code", "usage credits", "39.4200", "usd"),
    percentWindow("Gemini", "5-hour window", "05:00:00"),
    bucketRow({ tool_name: "Google Flow", label: "monthly credits" }),
    prepaidPool("Kraftwerk Voice", 250, 90),
    prepaidPool("Zeta Render", 12000),
    uncappedBalance("HeyGen", "rollover credits", "1119.0000"),
  ];
  for (const densityRows of [1, 2]) {
    const p = population({ rows, densityRows });
    const { slots, railEntries } = ultraStageSlots(p.layout);
    const drawn = new Set();
    for (const slot of slots) {
      // gaugeBuckets, not rollup.buckets: a dial owns only the rings it draws.
      // Claude Code's usd wallet has no ceiling, so its own dial does not draw
      // it and it belongs to the rail — counting it here would hide a real
      // double-mount behind a tool that happens to own both.
      if (slot.kind === "pool") drawn.add(slot.bucket.bucket_id);
      else for (const b of gaugeBuckets(slot.rollup)) drawn.add(b.bucket_id);
    }
    const railed = new Set(railEntries.map((e) => e.bucket.bucket_id));
    const seen = [...drawn, ...railed];
    assert.equal(new Set(seen).size, seen.length, `density ${densityRows}: a bucket is on two surfaces`);

    // ONE TOOL, ONE SURFACE. Claude Code's usd wallet is the single deliberate
    // omission: its tool already draws a dial, so the wallet does not also take a
    // rail slot. Everything belonging to a tool WITHOUT a dial is still on screen.
    const wallet = rows.find((r) => r.label === "usage credits");
    assert.ok(!seen.includes(wallet.bucket_id),
      `density ${densityRows}: a dial-owning tool must not also rail a number`);
    const expected = rows.filter((r) => r.bucket_id !== wallet.bucket_id);
    assert.equal(new Set(seen).size, expected.length,
      `density ${densityRows}: ${expected.length - new Set(seen).size} bucket(s) left the screen`);
    for (const r of expected) {
      assert.ok(seen.includes(r.bucket_id), `density ${densityRows}: ${r.label} left the screen`);
    }
  }
});

test("a tool with a dial contributes nothing to the rail, and one without contributes all of it", () => {
  // The rule stated on its own, away from the density sweep. Claude Code owns a
  // dial AND a usd wallet; HeyGen owns no dial and two balances. The first puts
  // nothing on the rail, the second puts everything it has there.
  const p = population({ rows: [
    percentWindow("Claude Code", "5-hour window", "05:00:00"),
    percentWindow("Claude Code", "weekly cap", "7 days"),
    uncappedBalance("Claude Code", "usage credits", "39.4200", "usd"),
    bucketRow({ tool_name: "HeyGen", label: "monthly credits" }),
    uncappedBalance("HeyGen", "rollover credits", "1119.0000"),
  ]});
  assert.deepEqual(p.layout.gauges.map((g) => g.tool), ["Claude Code"]);
  assert.deepEqual(p.layout.credits.map((e) => e.tool), ["HeyGen", "HeyGen"]);
  assert.equal(p.layout.credits.some((e) => e.tool === "Claude Code"), false);
});

// ===========================================================================
// 3. the empty state, run over every population that can reach it
// ===========================================================================
test("a stage with dials says nothing at all", () => {
  const p = population({ rows: [
    percentWindow("Claude Code", "5-hour window", "05:00:00"),
    percentWindow("Claude Code", "weekly cap", "7 days"),
  ]});
  const state = stateOf(p);
  assert.equal(state.mode, "dials");
  assert.equal(state.title, null);
  assert.deepEqual(state.lines, []);
});

test("pools and no window gauges: the pools draw, and there is NO empty message", () => {
  const p = population({ rows: [prepaidPool("Kraftwerk Voice", 250, 90), prepaidPool("Zeta Render", 12000)] });
  assert.equal(p.layout.gauges.length, 0);
  assert.equal(p.layout.pools.length, 2);
  const { slots } = ultraStageSlots(p.layout);
  assert.equal(slots.length, 2);
  assert.ok(slots.every((s) => s.kind === "pool"));
  assert.equal(stateOf(p).mode, "dials");
});

test("THE COUNTEREXAMPLE: fresh percent tools, tracked and active and paid, are never called untracked", () => {
  // The population a critic used to prove the drafted replacement lied. `percent`
  // is self-denominating, so these are gauge-capable with allotment null and no
  // reading has ever been taken against them.
  const rows = ["Alpha", "Beta", "Gamma"].flatMap((tool) => [
    percentWindow(tool, "5-hour window", "05:00:00"),
    percentWindow(tool, "weekly cap", "7 days"),
  ]).map((r) => ({ ...r, remaining: null, used_percent: null, pct_window_elapsed: null }));
  const p = population({ rows });
  const state = stateOf(p);
  assert.equal(state.mode, "dials");
  assert.equal(state.title, null);
});

test("the same fresh tools with no plan cost recorded say so, and do not say 'nothing is tracked'", () => {
  const rows = ["Alpha", "Beta"].flatMap((tool) => [
    percentWindow(tool, "5-hour window", "05:00:00"),
    percentWindow(tool, "weekly cap", "7 days"),
  ]);
  const p = population({ rows, paid: [] });
  const state = stateOf(p);
  assert.equal(state.mode, "rail-only");
  assert.equal(state.counts.entries, 4);
  // All four ARE drawable — the missing thing is the plan cost, not a ceiling.
  assert.equal(state.counts.unpaid, 4);
  assert.equal(state.counts.noAmount, 0);
  assert.match(state.lines.join(" "), /no plan cost recorded/);
  assert.doesNotMatch(state.lines.concat(state.title).join(" "), /nothing is (being )?tracked/i);
  assert.doesNotMatch(state.lines.join(" "), /no amount recorded/);
});

test("balances say nothing is missing, because for a balance nothing is", () => {
  const p = population({ rows: [
    uncappedBalance("HeyGen", "rollover credits", "1119.0000"),
    uncappedBalance("Claude Code", "usage credits", "39.4200", "usd"),
  ]});
  const state = stateOf(p);
  assert.equal(state.mode, "rail-only");
  assert.equal(state.counts.balances, 2);
  assert.equal(state.counts.noAmount, 0);
  assert.equal(state.counts.unpaid, 0);
  // A balance never draws a ring, ceiling or no ceiling. So the old sentence —
  // "no size recorded ... put the totals in Settings and they get rings" — is
  // now false in BOTH halves for this population: the amounts are on screen
  // beside it, and supplying a ceiling would not earn a ring anyway.
  assert.match(state.lines.join(" "), /Nothing is missing/);
  assert.doesNotMatch(state.lines.join(" "), /no size recorded/);
  assert.doesNotMatch(state.lines.join(" "), /no amount recorded/,
    "the amount is on screen — saying it is missing contradicts the number beside it");
  assert.doesNotMatch(state.lines.join(" "), /gets? (a )?ring/,
    "promising a ring for a balance is a promise the stage will not keep");
});

test("a NON-balance with no ceiling still says the ceiling is what is missing", () => {
  // The "supply the total and it draws" path is real — it just belongs to units
  // that are shares of a window. Media minutes with no allotment is that case.
  const p = population({ rows: [uncappedBalance("Descript", "transcription minutes", "450.0000", "minutes")] });
  const state = stateOf(p);
  assert.equal(state.mode, "rail-only");
  assert.equal(state.counts.balances, 0);
  assert.equal(state.counts.noAmount, 1);
  assert.match(state.lines.join(" "), /no size recorded/);
  assert.match(state.lines.join(" "), /ceiling/);
  assert.match(state.lines.join(" "), /Settings/);
});

test("the three rail-only reasons are counted, never overlapped, and always add up", () => {
  const p = population({
    rows: [
      uncappedBalance("HeyGen", "rollover credits", "1119.0000"),          // a balance
      uncappedBalance("Descript", "transcription minutes", "450.0000", "minutes"), // no ceiling
      percentWindow("Alpha", "5-hour window", "05:00:00"),                 // drawable, unpaid
    ],
    paid: [],
  });
  const state = stateOf(p);
  assert.equal(state.mode, "rail-only");
  assert.equal(state.counts.balances, 1);
  assert.equal(state.counts.noAmount, 1);
  assert.equal(state.counts.unpaid, 1);
  assert.equal(state.counts.balances + state.counts.noAmount + state.counts.unpaid, state.counts.entries);
  assert.equal(state.lines.length, 3);
  // And the classification is derive's own, so a self-denominating percent
  // bucket is never libelled as having no amount.
  const percentEntry = p.layout.credits.find((e) => e.bucket.unit === "percent");
  assert.ok(isWindowGauge(percentEntry.bucket));
  assert.equal(percentEntry.bucket.allotment, null);
});

test("nothing tracked at all is the ONLY case that says nothing is tracked", () => {
  const p = population({ rows: [], tools: [] });
  const state = stateOf(p);
  assert.equal(state.mode, "untracked");
  assert.equal(state.title, "Nothing is tracked yet.");
  assert.match(state.lines.join(" "), /Settings/);
});

test("everything tracked but marked inactive names that, and promises no switch that does not exist", () => {
  const p = population({ rows: [], tools: [{ name: "Cursor", is_active: false }, { name: "Replit", is_active: false }] });
  const state = stateOf(p);
  assert.equal(state.mode, "all-off");
  assert.match(state.title, /2 tools are tracked/);
  assert.match(state.title, /inactive/);
  // retire_tool exists in SQL (migration 43) and has NO dashboard control, so
  // nothing here may tell the owner to go turn a tool back on.
  assert.doesNotMatch(state.lines.join(" "), /turn (it|one|them) back on/i);
  assert.doesNotMatch(state.lines.join(" "), /switch (it|them) on/i);
  // The one action that does exist is the one it names.
  assert.match(state.lines.join(" "), /added in Settings/);
});

test("tracked and active with no amount anywhere is its own case, not 'untracked'", () => {
  // A tool row with no limit_buckets has no bucket_status row, so no rollup and
  // no dial. It is tracked, it is on, and it puts nothing on either surface.
  const p = population({ rows: [], tools: [{ name: "Cursor", is_active: true }, { name: "Replit", is_active: true }] });
  const state = stateOf(p);
  assert.equal(state.mode, "no-numbers");
  assert.match(state.title, /2 tools are active/);
  assert.doesNotMatch(state.title.toLowerCase(), /nothing is tracked/);
  assert.match(state.lines.join(" "), /Settings/);
});

test("one tool reads as one tool, not '1 tools'", () => {
  const off = stateOf(population({ rows: [], tools: [{ name: "Cursor", is_active: false }] }));
  assert.match(off.title, /^One tool is tracked/);
  const none = stateOf(population({ rows: [], tools: [{ name: "Cursor", is_active: true }] }));
  assert.match(none.title, /^One tool is active/);
  const rail = stateOf(population({ rows: [uncappedBalance("HeyGen", "rollover credits", "1119.0000")] }));
  assert.match(rail.lines[0], /^One of these is a balance/);
  const noCeiling = stateOf(population({ rows: [uncappedBalance("Descript", "transcription minutes", "450.0000", "minutes")] }));
  assert.match(noCeiling.lines[0], /^One of these has/);
});

test("every population produces copy that is usable and never grades the owner", () => {
  const populations = [
    population({ rows: [], tools: [] }),
    population({ rows: [], tools: [{ name: "Cursor", is_active: false }] }),
    population({ rows: [], tools: [{ name: "Cursor", is_active: true }] }),
    population({ rows: [uncappedBalance("HeyGen", "rollover credits", "1119.0000")] }),
    population({ rows: [percentWindow("Alpha", "5-hour window", "05:00:00")], paid: [] }),
    population({ rows: [prepaidPool("Kraftwerk Voice", 250, 90)] }),
    population({ rows: [percentWindow("Alpha", "5-hour window", "05:00:00")] }),
  ];
  const modes = new Set();
  for (const p of populations) {
    const state = stateOf(p);
    modes.add(state.mode);
    assert.ok(["dials", "rail-only", "untracked", "all-off", "no-numbers"].includes(state.mode), state.mode);
    const copy = [state.title, ...(state.lines || [])].filter(Boolean).join(" ");
    if (state.mode === "dials") { assert.equal(copy, ""); continue; }
    assert.ok(copy.length > 20, `${state.mode} has nothing to say`);
    assert.doesNotMatch(copy, SHAME, `${state.mode} grades the owner`);
    assert.doesNotMatch(copy, /!/, `${state.mode} is shouting`);
    // Nothing may claim the board is empty while a surface has something on it.
    const { slots, railEntries } = ultraStageSlots(p.layout);
    if (slots.length || railEntries.length) {
      assert.doesNotMatch(copy, /nothing is (being )?tracked/i, `${state.mode} claims nothing is tracked`);
    }
  }
  assert.equal(modes.size, 5, "every branch is exercised");
});

// ===========================================================================
// 4. printing a balance
// ===========================================================================
test("a usd balance keeps its currency and its cents", () => {
  // Claude Code's usage credits, live: 39.42 rendered as "39" on the rail.
  assert.equal(formatBalance("39.4200", "usd"), "$39.42");
  assert.equal(formatBalance("80.0000", "usd"), "$80");
  assert.equal(formatBalance(0, "usd"), "$0");
  assert.equal(balanceUnitLabel("usd"), null, "the $ already said it");
});

test("a credit balance stays a whole number, and a missing one stays a dash", () => {
  assert.equal(formatBalance("1579.0000", "credits"), "1579");
  assert.equal(formatBalance("90.4", "credits"), "90");
  assert.equal(formatBalance(null, "credits"), "—");
  assert.equal(formatBalance(undefined, "credits"), "—");
  assert.equal(formatBalance("not a number", "credits"), "—");
  assert.equal(balanceUnitLabel("credits"), "credits");
  assert.equal(balanceUnitLabel(null), null);
});

// ===========================================================================
// 5. what app.js actually mounts
// ===========================================================================
test("the pool partition is mounted, and the pool ring is a real component", () => {
  const source = appSource();
  assert.match(source, /function PoolRing\(/);
  assert.match(source, /function UltraPoolGauge\(/);
  // The stage maps ultraStageSlots, and a pool slot gets the pool dial.
  assert.match(source, /const stage = ultraStageSlots\(layout\);/);
  assert.match(source, /slot\.kind === "pool"[\s\S]{0,120}<\$\{UltraPoolGauge\} entry=\$\{slot\.entry\}/);
  // The 440px footprint is what makes it obey the existing grid and media rule.
  assert.match(source, /<\$\{PoolRing\} size=\$\{440\} r=\$\{46\.5\} stroke=\$\{6\}/);
  // The dead Cockpit ring painted its track with COLORS.line, which does not
  // exist — nothing may copy that.
  assert.doesNotMatch(codeOnly(source.slice(source.indexOf("function PoolRing("))), /COLORS\.line/);
});

test("a pool never claims a pace it cannot have", () => {
  const source = appSource();
  const pool = codeOnly(source.slice(source.indexOf("function poolDialState("), source.indexOf("// TT-072 — the pool ring at stage size.")));
  // headroomVerdict, not cardVerdict/paceState: no clock, no pace.
  assert.match(pool, /headroomVerdict\(/);
  assert.doesNotMatch(pool, /cardVerdict\(/);
  assert.doesNotMatch(pool, /paceState\(/);
  // STATE_META.healthy reads "ON PACE"; a pool relabels it.
  assert.match(pool, /state === "healthy" \? "UNSPENT"/);
  // No PACE cursor is drawn on a continuous band.
  const ring = codeOnly(source.slice(source.indexOf("function PoolRing("), source.indexOf("// The verdict a pool can honestly earn.")));
  assert.doesNotMatch(ring, /PACE/);
  assert.doesNotMatch(ring, /elapsed/i);
});

test("the credit rail keys on the bucket and formats money as money", () => {
  const source = appSource();
  const rail = source.slice(source.indexOf("function UltraCreditRail("), source.indexOf("function UltraAvailabilityBars("));
  // One tool can put two rows on the rail (HeyGen does, live), so key=${tool}
  // silently drops one of them.
  assert.match(rail, /ultra-credit-compact[\s\S]*?key=\$\{entry\.id\}/);
  assert.doesNotMatch(rail, /ultra-credit-compact" key=\$\{tool\}/);
  assert.match(rail, /formatBalance\(bucket\.remaining, bucket\.unit\)/);
  assert.doesNotMatch(rail, /Number\.isInteger\(\+bucket\.remaining\)/);
  // An overflowed pool keeps its ring here rather than losing its fraction.
  assert.match(rail, /const pool = isPoolGauge\(bucket\);/);
  assert.match(rail, /<\$\{PoolRing\} size=\$\{62\}/);
});

test("the old early return is gone, and the empty state is decided in ultra-lib", () => {
  const source = appSource();
  assert.doesNotMatch(source, /No active paid gauge-capable tools are enabled/);
  assert.doesNotMatch(source, /class="ultra-empty"/);
  assert.doesNotMatch(source, /No enabled credit pools/);
  assert.match(source, /function UltraStageNote\(/);
  assert.match(source, /const stageState = ultraStageState\(\{ tools, activeTools, layout \}\);/);
  // No copy is written inline in the view — it all comes from the tested module.
  const view = source.slice(source.indexOf("function UltraStageNote("), source.indexOf("// ---- shell ----"));
  assert.match(view, /state\.title/);
  assert.match(view, /state\.lines/);
  // The rail renders whenever it has entries, and it is no longer gated behind
  // the gauge count.
  assert.match(view, /const hasRail = stage\.railEntries\.length > 0;/);
  assert.match(view, /hasRail \? html`<\$\{UltraCreditRail\} credits=\$\{stage\.railEntries\}/);
});

test("focus is keyed on the slot, not on the tool name", () => {
  const source = appSource();
  assert.doesNotMatch(source, /focusedTool/);
  assert.match(source, /const \[focusedId, setFocusedId\] = useState\(null\);/);
  assert.match(source, /stage\.slots\.some\(\(slot\) => slot\.id === focusedId\)/);
});

test("the fitGauges column arithmetic measures one real row", () => {
  // A drafted rewrite hardcoded three columns against a stylesheet that says
  // one below 1200px. It measures the real children of the first row, taking
  // the column count from the grid the stylesheet actually produced.
  const source = appSource();
  const fit = source.slice(source.indexOf("const fitGauges = () => {"), source.indexOf("const ro = new ResizeObserver(fitGauges);"));
  assert.match(fit, /const row = slots\.slice\(0, css\.gridTemplateColumns\.split\(" "\)\.filter\(Boolean\)\.length \|\| 1\);/);
  assert.match(fit, /row\.reduce\(\(n, el\) => n \+ el\.offsetWidth, 0\)/);
  assert.match(fit, /Math\.min\(1, have \/ need\)/);
  assert.doesNotMatch(fit, /\b3\b/, "no hardcoded column count");
});

// ===========================================================================
// 6. every class the Ultra half uses is defined in the one stylesheet
// ===========================================================================
test("index.html defines every class the pool ring and the stage note use", () => {
  const css = htmlSource();
  for (const cls of [
    "ultra-pool-center", "ultra-pool-mark", "ultra-pool-balance", "ultra-pool-note",
    "ultra-stage-note", "ultra-stage-note-title", "ultra-stage-note-line",
    "ultra-credit-bucket-label",
  ]) {
    assert.match(css, new RegExp(`\\.${cls}\\b[^{]*\\{`), `.${cls} has no rule`);
  }
  // The rail collapses its column when there is nothing on it, the same way
  // focus already collapses it.
  assert.match(css, /\.ultra-dashboard\.has-focus,\.ultra-dashboard\.no-rail\{[^}]*grid-template-columns:minmax\(0,1fr\) 0/);
  // The pool's ring is absolutely placed so the rail row's grid columns do not
  // move when a pool appears on it.
  assert.match(css, /\.ultra-credit-icon-compact\.is-pool>svg\{position:absolute/);
});

test("the gauge row has one column per dial, up to the configured column limit", () => {
  // A fixed three columns, anchored right, put a stack with one or two dials
  // off the left edge behind the empty columns.
  assert.match(htmlSource(), /\.ultra-gauge-grid\{[^}]*grid-template-columns:repeat\(var\(--ultra-gauge-cols,3\),440px\)/);
  assert.match(appSource(), /class="ultra-gauge-grid" ref=\$\{gridRef\} style=\$\{\{"--ultra-gauge-cols": Math\.min\(maxCols, stage\.slots\.length\)\}\}>/);
});

test("the <=1200px rule still owns the layout, and a pool dial obeys it", () => {
  const css = htmlSource();
  const narrow = css.slice(css.indexOf("@media (max-width:1200px)"), css.indexOf("@media (max-width:680px)"));
  // Unchanged: one 440px column below 1200px.
  assert.match(narrow, /\.ultra-gauge-grid\{grid-template-columns:440px;justify-content:center/);
  // Which a pool dial fits because it is the same 440px box as a window dial.
  assert.match(css, /\.ultra-ring-gauge\{position:relative;width:440px;height:440px\}/);
  assert.match(appSource(), /class="ultra-ring-gauge is-pool"/);
});

test("no orphaned rules left behind by the empty states that were removed", () => {
  const css = htmlSource();
  assert.doesNotMatch(css, /\.ultra-empty\b/);
  assert.doesNotMatch(css, /\.ultra-credit-empty\b/);
});

// ---------------------------------------------------------------------------
// TT-072 seam: the model bills a bucket as "drawn" and the renderer must draw it
//
// This is the regression the original TT-072 tests could not catch, because
// they asserted against gaugeBuckets() — the model's own claim — rather
// than against the band list UltraGauge actually renders. gaugeCapable was
// widened to promote credits/usd tools onto the stage while the renderer still
// drew rings only for the three named windows, so a promoted tool produced a
// blank 440px dial AND lost its number from the credit rail (ultraLayoutModel
// had already marked it drawn). The number was on neither surface.
// ---------------------------------------------------------------------------
// A non-named bucket with a ceiling and a clock, in a unit that draws. The seam
// this section protects is "whatever the model bills as drawn, the renderer
// draws" — that invariant outlives the question of WHICH units qualify, so the
// subject is a minutes grant rather than the credits one TT-072 promoted.
const minutesBucket = {
  bucket_id: "b-minutes", label: "monthly minutes", unit: "minutes",
  kind: "renewing_allotment", reset_kind: "fixed", reset_interval: "1 mon",
  allotment: 5000, remaining: 1050, used_percent: 79, is_stale: false,
  reset_at: new Date(Date.now() + 6 * 86400e3).toISOString(),
  anchor_at: new Date(Date.now() - 24 * 86400e3).toISOString(),
};
// The same shape denominated in credits: a balance, so it is claimed by nothing.
const creditsBucket = { ...minutesBucket, bucket_id: "b-credits", label: "monthly credits", unit: "credits" };

test("a non-named window bucket yields at least one band", () => {
  const g = { tool: "Descript", buckets: [minutesBucket] };
  const bands = gaugeBandModels(g);
  assert.ok(bands.length >= 1,
    "a bucket the model promotes must render a band, not a blank dial");
  assert.equal(bands[0].name, "monthly minutes", "the band carries a readable label");
});

test("a credits bucket is claimed by nothing, so it can never be a blank dial", () => {
  // The seam from the other side: the blank 440px dial happened because the
  // model claimed a bucket the renderer would not draw. A balance is claimed by
  // neither, which is consistent — and it is on the rail instead.
  const g = { tool: "Google Flow", buckets: [creditsBucket] };
  assert.deepEqual(gaugeBuckets(g), []);
  assert.deepEqual(gaugeBandModels(g), []);
});

test("every bucket the model claims as drawn gets a band", () => {
  const g = { tool: "Descript", buckets: [minutesBucket] };
  const claimed = gaugeBuckets(g).filter((b) => windowRingModel(b));
  const drawn = gaugeBandModels(g).map((b) => b.bucket);
  for (const b of claimed) {
    assert.ok(drawn.includes(b),
      `${b.label} is billed as drawn by the model but the renderer draws no band for it`);
  }
});

test("the geometry reproduces the hand-tuned radii exactly", () => {
  assert.deepEqual(bandGeometry(3).map((x) => x.r), [46.5, 34, 21.5]);
  assert.deepEqual(bandGeometry(2).map((x) => x.r), [46.5, 34]);
  assert.deepEqual(bandGeometry(1).map((x) => x.r), [46.5]);
  assert.deepEqual(bandGeometry(0), []);
});

test("a fourth band shrinks to fit instead of overflowing the centre hole", () => {
  const g4 = bandGeometry(4);
  const innerEdge = g4[3].r - g4[3].stroke / 2;
  assert.ok(Math.abs(innerEdge - 18.5) < 1e-9,
    `inner edge must stay at 18.5 so the 110px mark clears the hole, got ${innerEdge}`);
  assert.ok(g4[0].r + g4[0].stroke / 2 <= 49.5 + 1e-9, "outer edge must stay within 49.5");
});

test("a credits dial never badges ON PACE while its own pace says otherwise", () => {
  // 79% spent against ~80% elapsed reads healthy; the failure being locked
  // down is the OTHER direction — cardVerdict returning null and the dial
  // falling through to STATE_META.ready regardless of what the band says.
  const wasting = { model: { ps: { state: "wasting" } } };
  const behind = { model: { ps: { state: "behind" } } };
  assert.equal(worstBandVerdict([wasting]).state, "wasting");
  assert.equal(worstBandVerdict([behind, wasting]).state, "wasting",
    "the worst band wins, in cardVerdict's own precedence");
  assert.equal(worstBandVerdict([]), null,
    "no readable band is not a verdict — and null must not become ON PACE");
  assert.equal(bandBadgeLabel(null), null,
    "a dial with no verdict shows no badge rather than a green ON PACE");
});

// ---------------------------------------------------------------------------
// TT-083: the renewal mark on Ultra, and the deep link to the drawer
// ---------------------------------------------------------------------------
test("the renewal mark is a component that renders nothing without a mark", () => {
  const app = codeOnly(appSource());
  assert.match(app, /function UltraRenewalBadge\(\{ mark, tool, onOpen, className = "" \}\) \{\s*if \(!mark\) return null;/);
});

test("the renewal mark is mounted on the window dial, the pool ring, and the rail row", () => {
  const app = codeOnly(appSource());
  const gauge = app.indexOf('data-ultra-gauge=${g.tool}');
  const pool = app.indexOf('data-ultra-pool=${entry.id}');
  const rail = app.indexOf('class=${`ultra-credit-icon-compact ${pool?"is-pool":""}`}');
  for (const [name, at] of [["dial", gauge], ["pool", pool], ["rail", rail]]) {
    assert.ok(at > 0, `${name} wrapper found`);
    const next = app.indexOf("<${UltraRenewalBadge}", at);
    assert.ok(next > at && next - at < 2000, `${name} mounts the mark inside its wrapper`);
  }
  assert.match(app, /UltraRenewalBadge\} mark=\$\{mark\} tool=\$\{tool\} onOpen=\$\{onRenewal\} className="is-rail"/);
});

test("UltraView receives renewals and computes marks; App threads them and the focus callback", () => {
  const app = codeOnly(appSource());
  assert.match(app, /function UltraView\(\{[^)]*renewals, onFocusSubscription, ultraPlacement/);
  assert.match(app, /const marks = useMemo\(\(\) => renewalMarks\(renewals\), \[renewals\]\);/);
  assert.match(app, /<\$\{UltraView\}[\s\S]*?renewals=\$\{data\.renewals\} onFocusSubscription=\$\{focusSubscription\}/);
  assert.match(app, /mark=\$\{editLayout \? null : marks\.byTool\[slot\.tool\]\} onRenewal=\$\{openRenewal\}/);
  assert.match(app, /marks=\$\{marks\.byTool\} onRenewal=\$\{openRenewal\}/);
});

test("the mark's CSS sits bottom-right and never claims the status trigger's corner", () => {
  const html = htmlSource();
  const rule = html.match(/\.ultra-renewal-badge\{([^}]*)\}/);
  assert.ok(rule, ".ultra-renewal-badge rule present");
  assert.match(rule[1], /position:absolute/);
  assert.match(rule[1], /right:12px/);
  assert.match(rule[1], /bottom:12px/);
  assert.doesNotMatch(rule[1], /\btop:|\bleft:/);
  assert.match(html, /\.ultra-renewal-mark\{[^}]*tokenburn-mark-white\.png/);
  assert.match(html, /\.ultra-renewal-mark\{[^}]*background:#FC8000/);
  assert.match(html, /\.ultra-renewal-badge\.is-rail\{/);
});

// ===========================================================================
// TT-058 (Sean 2026-09-15): Ultra reads cost through the stable key
// ===========================================================================
// The Settings re-key effect moves the local mirror to subscriptionStorageKey
// and deletes the display key, so `subCosts[s.key]` was empty on every
// server-backed row and Ultra fell to tool_settings.monthly_cost.
const ULTRA_TOOLS = [{ id: "t-gem", name: "Gemini" }, { id: "t-flow", name: "Google Flow" }, { id: "t-run", name: "Runway" }];
const ULTRA_SUBS = [{ id: "s-google", label: "Google AI Pro (5TB)", provider: "Google", price: 20, cadence: "monthly", catalog_plan_id: "pro" }];
const ULTRA_LINKS = [
  { subscription_id: "s-google", tool_id: "t-gem", is_primary: true },
  { subscription_id: "s-google", tool_id: "t-flow", is_primary: false },
];
const ultraIndex = () => indexSubscriptions(ULTRA_SUBS, ULTRA_LINKS, ULTRA_TOOLS);
const GOOGLE_ROW = { key: "subscription:s-google", subId: "s-google", tools: ["Gemini", "Google Flow"], legacyKeys: ["Google·Google AI Pro (5TB)", "Google·Google Flow credits"] };

test("Ultra cost resolves for a server-backed row: the stable key first, then the server row, then the seed", () => {
  const seed = (names) => names.includes("Gemini") ? 5 : null;
  const stable = subscriptionStorageKey(GOOGLE_ROW, ULTRA_SUBS[0], ULTRA_TOOLS);
  assert.equal(stable, "subscription:s-google:tools:t-flow+t-gem");
  // The mirror the Settings tab wrote, under the stable key.
  assert.deepEqual(ultraCostConf(GOOGLE_ROW, { [stable]: { price: 22, cadence: "monthly" } }, ultraIndex(), ULTRA_TOOLS, seed), { price: 22, cadence: "monthly" });
  // A mirror written before the effect ran, under the legacy text key.
  assert.deepEqual(ultraCostConf(GOOGLE_ROW, { "Google·Google AI Pro (5TB)": { price: 21 } }, ultraIndex(), ULTRA_TOOLS, seed), { price: 21 });
  // No mirror at all: the server row, never the per-tool seed.
  assert.deepEqual(ultraCostConf(GOOGLE_ROW, {}, ultraIndex(), ULTRA_TOOLS, seed), { cadence: "monthly", price: 20, planId: "pro", label: "Google AI Pro (5TB)" });
  // A fallback row with no server subscription: its own text key, then the seed.
  const runway = { key: "Runway·Standard", subId: null, tools: ["Runway"], legacyKeys: ["Runway·Standard"] };
  assert.deepEqual(ultraCostConf(runway, { "Runway·Standard": { price: 12 } }, ultraIndex(), ULTRA_TOOLS, seed), { price: 12 });
  assert.equal(ultraCostConf(runway, {}, ultraIndex(), ULTRA_TOOLS, (names) => names.includes("Runway") ? 9 : null), 9);
});

test("UltraView receives the subscription tables and builds its rows through ultraCostConf", () => {
  const app = codeOnly(appSource());
  assert.match(app, /function buildUltraValueRows\(\{ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionWindowCost, now \}\)/);
  assert.match(app, /const subIndex = indexSubscriptions\(subscriptions \|\| \[\], subscriptionTools \|\| \[\], tools \|\| \[\]\);/);
  assert.match(app, /costs\[s\.key\] = ultraCostConf\(s, subCosts, subIndex, tools, seedFor, subscriptionWindowCost\);/);
  assert.doesNotMatch(app, /s\.key in subCosts \? subCosts\[s\.key\]/, "the display-key read is gone");
  assert.match(app, /function UltraView\(\{[^)]*subscriptions, subscriptionTools, subscriptionWindowCost, now, onRefresh, renewals, onFocusSubscription, ultraPlacement/);
  assert.match(app, /buildUltraValueRows\(\{ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionWindowCost, now \}\)/);
  assert.match(app, /<\$\{UltraView\}[\s\S]*?subscriptions=\$\{data\.subscriptions\} subscriptionTools=\$\{data\.subscriptionTools\} subscriptionWindowCost=\$\{data\.subscriptionWindowCost\}[\s\S]*?renewals=\$\{data\.renewals\}/);
});

// ---- TT-096 (Sean 2026-10-02): True Cost divides the last 30 days' cost on both surfaces ----
// Settings swapped in tokenburn_subscription_cost_in_window's dollars; Ultra
// divided today's flat price, so a $200 plan read $7.98 / active day in one
// place and $8 in the other.
test("Ultra's cost conf takes the 30-day cost, whether it came from the mirror or the server row", () => {
  const seed = () => null;
  const stable = subscriptionStorageKey(GOOGLE_ROW, ULTRA_SUBS[0], ULTRA_TOOLS);
  const win = { "s-google": 19.95 };
  assert.deepEqual(ultraCostConf(GOOGLE_ROW, { [stable]: { price: 22, cadence: "monthly" } }, ultraIndex(), ULTRA_TOOLS, seed, win),
    { price: 19.95, cadence: "monthly" });
  assert.equal(ultraCostConf(GOOGLE_ROW, {}, ultraIndex(), ULTRA_TOOLS, seed, win).price, 19.95);
  // No 30-day figure for this charge: the conf is left as it was.
  assert.equal(ultraCostConf(GOOGLE_ROW, {}, ultraIndex(), ULTRA_TOOLS, seed, {}).price, 20);
  assert.equal(ultraCostConf(GOOGLE_ROW, {}, ultraIndex(), ULTRA_TOOLS, seed).price, 20);
});

test("the 30-day swap drops an annual price so annual/12 cannot put the flat rate back", () => {
  const server = { id: "s-hey" };
  assert.deepEqual(withWindowCost({ priceYr: 288, cadence: "annual" }, server, { "s-hey": 23.67 }), { price: 23.67, cadence: "annual" });
  // A row with no server charge, or a seed number, is never touched.
  assert.deepEqual(withWindowCost({ price: 12 }, null, { "s-hey": 1 }), { price: 12 });
  assert.equal(withWindowCost(9, server, { "s-hey": 1 }), 9);
});

test("a credit plan's Plan Cost is its price as billed per month, never a 30-day accrual", () => {
  assert.equal(planMonthlyPrice({ price: "8.00", cadence: "monthly" }), 8);
  assert.equal(planMonthlyPrice({ price: "29.00", cadence: "monthly" }), 29);
  assert.equal(planMonthlyPrice({ price: "288.00", cadence: "annual" }), 24);
  assert.equal(planMonthlyPrice({ price: null, cadence: "monthly" }), null);
  assert.equal(planMonthlyPrice(null), null);
});

test("Settings shows True Cost per use for a service plan and the plan price for a credit plan", () => {
  const app = codeOnly(appSource());
  assert.match(app, /const base = withWindowCost\(confFromSubscription\(server\), server, subscriptionWindowCost\);/);
  assert.match(app, /const trueCostLead = perHrEff \?\? perDayEff \?\? null;/);
  assert.match(app, /const planMonthly = server \? planMonthlyPrice\(server\) : s\.cost;/);
  // No monthly fallback under a service plan's True Cost, and no 30-day total in the dial panel.
  assert.doesNotMatch(app, /settingsMoneyWhole\(s\.cost\)\} \/ mo/);
  assert.doesNotMatch(app, /effective 30-day cost/);
});

test("the 30-day cost is asked for over the same local days the activity is counted in", () => {
  const app = codeOnly(appSource());
  assert.match(app, /const days = windowDays\(Date\.now\(\), 30\);\s*const p_start = days\[0\];\s*const p_end = days\[days\.length - 1\];/);
  assert.doesNotMatch(app, /p_end = endDay\.toISOString\(\)/);
  // windowDays is local: at 9pm Central on Oct 2 (02:00 UTC Oct 3) the window still ends Oct 2.
  const prevTz = process.env.TZ;
  try {
    process.env.TZ = "America/Chicago";
    const nineInTheEvening = Date.parse("2026-10-03T02:00:00Z");
    const span = windowDays(nineInTheEvening, 30);
    assert.equal(span.at(-1), "2026-10-02");
    assert.equal(span[0], "2026-09-03");
  } finally {
    if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz;
  }
});

// ---- TT-079 + in-place Ultra layout editing ----
test("the loader reads ultra_placement defensively and Ultra owns in-place layout editing", () => {
  const app = readFileSync(resolve(import.meta.dirname, "../src/app.js"), "utf8");
  assert.match(app, /c\.from\("ultra_placement"\)\.select\("tool_id,surface,position"\)/);
  assert.match(app, /ultraPlacement = r\.error \? null : \(r\.data \|\| \[\]\);/);
  assert.match(app, /const savedPlacement = useMemo\(\(\) => ultraPlacementByName\(ultraPlacement, tools\), \[ultraPlacement, tools\]\);/);
  assert.match(app, /<\$\{UltraView\}[\s\S]*?ultraPlacement=\$\{data\.ultraPlacement\}/);
  assert.match(app, /<\$\{ValueReport\}[\s\S]*?ultraPlacement=\$\{data\.ultraPlacement\}/);
  assert.doesNotMatch(app, /function UltraPlacementSettings\(/, "UltraPlacementSettings is replaced by in-place Ultra Edit layout");
  assert.match(app, /Edit layout<\/button>/);
  assert.match(app, /sb\.rpc\("set_ultra_placement", \{ p_entries: entries \}\)/);
});

test("a rail row ages its own reading, never a sibling bucket's", () => {
  const source = appSource();
  const rail = source.slice(source.indexOf("function UltraCreditRail("), source.indexOf("function UltraAvailabilityBars("));
  // rollup.lastMeasuredAt is the NEWEST measured_at across every bucket a tool
  // owns (derive.js). A rail row is about ONE of them, so a pool that had never
  // been read borrowed a fresh sibling's timestamp and rendered "stale · just
  // now" — found live on ChatGPT's usage-credits dial, whose weekly cap had been
  // read minutes earlier. fmtAge(null) is already "never".
  assert.match(rail, /stale · \$\{fmtAge\(bucket\.measured_at, now\)\}/);
  assert.doesNotMatch(rail, /fmtAge\(rollup\.lastMeasuredAt/);
});

test("the tool-level card header still ages the tool, because that is what it is about", () => {
  // The fix above is about scope, not about fmtAge. A card that names one tool
  // and summarises all its pools is correctly aged by the tool's newest reading.
  const source = appSource();
  assert.match(source, /stale · updated \$\{fmtAge\(g\.lastMeasuredAt, now\)\}/);
});

test("fmtAge answers a missing reading with never, not a number", () => {
  const source = appSource();
  const fn = source.slice(source.indexOf("function fmtAge(iso, now){"));
  assert.match(fn.slice(0, 200), /if \(!iso\) return "never";/);
});

test("gaugeBandModels suppresses dead reconstructed 5-hour ghost when weekly has a fresh measured reading", () => {
  const ghostFive = {
    label: "5-hour window", confidence: "reconstructed", reading_expired: true,
    last_used_percent: 42, used_percent: null, resets_at: "2026-12-08T00:00:00Z",
    reset_kind: "rolling", reset_interval: "5 hours",
  };
  const liveWeek = {
    label: "weekly cap", confidence: "measured", reading_expired: false,
    used_percent: 63, resets_at: new Date(Date.now() + 3 * 86400e3).toISOString(),
    reset_kind: "fixed", reset_interval: "7 days",
  };
  const bands = gaugeBandModels({ tool: "Claude Code", five: ghostFive, week: liveWeek, buckets: [ghostFive, liveWeek] });
  assert.deepEqual(bands.map((b) => b.name), ["week"]);

  // A real measured expired 5-hour reading is still kept as a ghost ring.
  const measuredGhost = { ...ghostFive, confidence: "measured" };
  const bandsWithMeasured = gaugeBandModels({ tool: "Gemini", five: measuredGhost, week: liveWeek, buckets: [measuredGhost, liveWeek] });
  assert.deepEqual(bandsWithMeasured.map((b) => b.name), ["5-hour", "week"]);

  // The focus panel drops the same dead 5-hour row the dial drops, and does not
  // smuggle it back in as an extra unnamed bar.
  const focus = ultraFocusDetailModel({ tool: "Claude Code", five: ghostFive, week: liveWeek, buckets: [ghostFive, liveWeek] }, null);
  assert.deepEqual(focus.windows.map((w) => w.name), ["week"]);

  // A server API reading that omits five_hour drops even a measured leftover.
  const apiWeek = { ...liveWeek, via: "api_endpoint" };
  const apiFocus = ultraFocusDetailModel({ tool: "Claude Code", five: measuredGhost, week: apiWeek, buckets: [measuredGhost, apiWeek] }, null);
  assert.deepEqual(apiFocus.windows.map((w) => w.name), ["week"]);
  assert.equal(hidesStaleFive({ five: measuredGhost, week: apiWeek }), true);
});

test("in-place Ultra layout edit helpers reorder, hide, show, flip, and emit RPC entries", () => {
  const start = { stage: ["Claude Code", "ChatGPT", "Gemini"], rail: ["Google Flow", "HeyGen"] };
  assert.deepEqual(
    ultraEditReorder(start, "stage", "Gemini", "Claude Code"),
    { stage: ["Gemini", "Claude Code", "ChatGPT"], rail: ["Google Flow", "HeyGen"] },
  );
  const hidden = ultraEditHide(start, "Gemini");
  assert.deepEqual(hidden, { stage: ["Claude Code", "ChatGPT"], rail: ["Google Flow", "HeyGen"] });
  assert.deepEqual(
    ultraEditShow(hidden, "Gemini", { canStage: true, canRail: false }),
    { stage: ["Claude Code", "ChatGPT", "Gemini"], rail: ["Google Flow", "HeyGen"] },
  );
  assert.deepEqual(
    ultraEditFlip(start, "Google Flow", { canStage: true, canRail: true }),
    { stage: ["Claude Code", "ChatGPT", "Gemini", "Google Flow"], rail: ["HeyGen"] },
  );
  // Single-surface tool cannot flip.
  assert.deepEqual(
    ultraEditFlip(start, "Claude Code", { canStage: true, canRail: false }),
    start,
  );
  const entries = ultraEditToEntries(
    { stage: ["ChatGPT", "Claude Code"], rail: ["HeyGen"] },
    [{ id: "t-codex", name: "Codex" }, { id: "t-claude", name: "Claude Code" }, { id: "t-hey", name: "HeyGen" }],
  );
  assert.deepEqual(entries, [
    { tool_id: "t-codex", surface: "stage", position: 0 },
    { tool_id: "t-claude", surface: "stage", position: 1 },
    { tool_id: "t-hey", surface: "rail", position: 0 },
  ]);
});

test("worstBandVerdict ranks states in cardVerdict's own order: over pace beats use it or lose it", () => {
  // PR #100 put danger ahead of wasting in cardVerdict, so a dial about to hit
  // a wall stops telling you to burn more. A dial with no 5-hour or weekly
  // band (Windsurf, a custom percent window) is rated here instead, and must
  // agree with it.
  const band = (state) => ({ model: { ps: { state } } });
  assert.equal(worstBandVerdict([band("wasting"), band("danger")]).state, "danger");
  assert.equal(worstBandVerdict([band("danger"), band("behind")]).state, "danger");
  assert.equal(worstBandVerdict([band("wasting"), band("depleted")]).state, "depleted");
  assert.equal(worstBandVerdict([band("behind"), band("wasting")]).state, "wasting");
  assert.equal(worstBandVerdict([band("healthy"), band("behind")]).state, "behind");

  // The same pairs through cardVerdict, on real buckets, give the same answer.
  const bucket = (used, elapsed) => ({ unit: "percent", used_percent: used, remaining_percent: 100 - used,
    pct_window_elapsed: elapsed, reset_kind: "rolling", is_stale: false });
  const overPace = bucket(96, 40), losing = bucket(10, 95);
  assert.equal(paceState(overPace).state, "danger");
  assert.equal(paceState(losing).state, "wasting");
  assert.equal(cardVerdict({ five: overPace, week: losing, buckets: [overPace, losing] }).state, "danger");
  assert.equal(worstBandVerdict([{ model: { ps: paceState(losing) } }, { model: { ps: paceState(overPace) } }]).state, "danger");
});

test("resetCreditsBadgeModel formats available resets, urgent same-day expiry, and filters 0/expired", () => {
  // The badge prints the expiry in the reader's own clock, so the instants are
  // built from local wall-clock parts. Written as fixed -06:00 strings, this test
  // passed only on a machine in US Central time.
  const at = (y, mo, d, h, mi, s) => new Date(y, mo - 1, d, h, mi, s).toISOString();
  const now = Date.parse(at(2026, 12, 12, 10, 0, 0));
  const sameDay = resetCreditsBadgeModel({
    remaining: 2,
    reset_at: at(2026, 12, 12, 16, 26, 35),
  }, now);
  assert.equal(sameDay.count, 2);
  assert.equal(sameDay.shortText, "2 resets");
  assert.equal(sameDay.urgent, true);
  assert.match(sameDay.expiryText, /^exp today 4:26p/);

  const later = resetCreditsBadgeModel({
    remaining: 1,
    reset_at: at(2026, 12, 25, 23, 58, 0),
  }, now);
  assert.equal(later.shortText, "1 reset");
  assert.equal(later.urgent, false);
  assert.match(later.expiryText, /^exp Dec 25/);

  assert.equal(resetCreditsBadgeModel({ remaining: 0, reset_at: at(2026, 12, 25, 23, 58, 0) }, now), null);
  assert.equal(resetCreditsBadgeModel({ remaining: 1, reset_at: at(2026, 12, 11, 10, 0, 0) }, now), null);

  const multi = resetCreditsBadgeModel({
    remaining: 2,
    reset_at: at(2026, 12, 12, 16, 26, 35),
    raw: {
      credits: [
        { id: "c-exp", title: "Old reset", expiresAt: at(2026, 12, 11, 10, 0, 0) },
        { id: "c-2", title: "Full reset", expiresAt: at(2026, 12, 25, 23, 58, 0) },
        { id: "c-1", title: "Full reset", expiresAt: at(2026, 12, 12, 16, 26, 35) },
      ],
    },
  }, now);
  assert.equal(multi.count, 2);
  assert.equal(multi.shortText, "2 resets");
  assert.equal(multi.urgent, true);
  assert.equal(multi.items.length, 2);
  assert.equal(multi.items[0].id, "c-1");
  assert.match(multi.items[0].fullExpiryText, /^Today, 4:26 PM/);
  assert.equal(multi.items[1].id, "c-2");
  assert.match(multi.items[1].fullExpiryText, /^Dec 25, 11:58 PM/);
});

test("reset credits stays off the Ultra credit rail and attaches to rollup.resetCredits", () => {
  const rollups = groupByTool([
    {
      bucket_id: "b-week", tool_id: "t-gpt", tool_name: "ChatGPT", label: "weekly cap",
      kind: "renewing_allotment", reset_kind: "rolling", unit: "percent",
      used_percent: 0, pct_window_elapsed: 10, seconds_left: 500000, is_stale: false,
    },
    {
      bucket_id: "b-reset", tool_id: "t-gpt", tool_name: "ChatGPT", label: "reset credits",
      kind: "prepaid_balance", reset_kind: "none", unit: "credits",
      remaining: 2, resets_at: "2026-12-25T00:00:00Z", is_stale: false,
    },
    {
      bucket_id: "b-cred", tool_id: "t-gpt", tool_name: "ChatGPT", label: "codex credits",
      kind: "prepaid_balance", reset_kind: "none", unit: "credits",
      remaining: 52820, is_stale: false,
    },
  ]);
  assert.equal(rollups.length, 1);
  assert.equal(rollups[0].resetCredits.remaining, 2);
  assert.equal(rollups[0].bonusPool.remaining, 52820);
  const chip = dialCreditChipModel(rollups[0].bonusPool);
  assert.equal(chip.amountText, "52,820 cr");
  assert.equal(chip.numberText, "52,820");
  const usdChip = dialCreditChipModel({ label: "extra allowance", unit: "usd", remaining: 88.87 });
  assert.equal(usdChip.numberText, "$88.87");
  assert.equal(usdChip.amountText, "$88.87");
  const model = ultraLayoutModel(rollups);
  assert.equal(model.credits.length, 0);
});
