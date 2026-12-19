import { test } from "node:test";
import assert from "node:assert/strict";
import { headroom, pushIt, toolRollup, groupByTool, summarize, planFit, valueMetrics, COLORS,
         bucketPace, walletRunway, soonestReset, fmtDur, decisionLine, upcomingResets,
         hintFor, wasteStats, dollarPerActiveDay, planFitAuto, sparkCap,
         paceState, windowRingModel, cardVerdict, fmtDurSec, STATE_META,
         offUltraOverBudget } from "../src/derive.js";
import * as derive from "../src/derive.js";

const B = (o) => ({ reset_kind: "rolling", used_percent: null, remaining: null, allotment: null,
  pct_window_elapsed: null, seconds_left: null, is_stale: false, label: "5-hour window", ...o });

test("headroom from percent / allotment / prepaid", () => {
  assert.equal(headroom(B({ used_percent: 62 })), 38);
  assert.equal(headroom(B({ remaining: 80, allotment: 200 })), 40);
  assert.equal(headroom(B({ reset_kind: "none", used_percent: null, remaining: 12.4 })), null);
});

test("pushIt: lots of headroom, clock running -> true", () => {
  // 94% left, 60% of window elapsed (40% time left): 0.94 > 1.0*0.40 -> push
  assert.equal(pushIt(B({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200 })), true);
});
test("pushIt: on pace -> false", () => {
  // 38% left, 60% elapsed: 0.38 > 0.40? no -> no push
  assert.equal(pushIt(B({ used_percent: 62, pct_window_elapsed: 60, seconds_left: 7200 })), false);
});
test("pushIt: prepaid never pushes", () => {
  assert.equal(pushIt(B({ reset_kind: "none", remaining: 12.4 })), false);
});
test("pushIt: weekly/long window never pushes (sprint only)", () => {
  // 94% left but a 7-day window -> not a sprint -> no push
  assert.equal(pushIt(B({ label: "weekly cap", used_percent: 6, pct_window_elapsed: 5, seconds_left: 400000 })), false);
});

// ---- pace-state machine (locked 2026-07-04; supersedes Decision #13) ----

test("paceState: Codex weekly live case — used 84 vs elapsed 71 = +13 -> healthy", () => {
  const s = paceState(B({ label: "weekly cap", used_percent: 84, pct_window_elapsed: 71 }));
  assert.equal(s.state, "healthy");
  assert.equal(s.delta, 13);
});

test("paceState: Codex 5-hour live case — used 15 vs elapsed 23 = -8, inside deadband -> healthy", () => {
  const s = paceState(B({ used_percent: 15, pct_window_elapsed: 23 }));
  assert.equal(s.state, "healthy");
  assert.equal(s.delta, -8);
});

test("paceState: lots left near reset -> wasting", () => {
  // 92% left with 86% of the window gone is use-it-or-lose-it territory.
  const s = paceState(B({ used_percent: 8, pct_window_elapsed: 86 }));
  assert.equal(s.state, "wasting");
});

test("paceState: under pace with time remaining -> behind", () => {
  const s = paceState(B({ used_percent: 10, pct_window_elapsed: 50 }));
  assert.equal(s.state, "behind");
});

test("paceState: reconstructed confidence still uses the canonical pace ladder", () => {
  const s = paceState(B({ used_percent: 8, pct_window_elapsed: 86, confidence: "reconstructed" }));
  assert.equal(s.state, "wasting");
});

test("paceState: only a fully depleted window is empty", () => {
  const s = paceState(B({ used_percent: 100, pct_window_elapsed: 96 }));
  assert.equal(s.state, "depleted");
});

test("paceState: stale wins over everything", () => {
  const s = paceState(B({ used_percent: 94, pct_window_elapsed: 20, is_stale: true }));
  assert.equal(s.state, "stale");
});

test("paceState: pool without a clock -> null (no pace verdict)", () => {
  assert.equal(paceState(B({ reset_kind: "none", remaining: 60, allotment: 100, pct_window_elapsed: null })), null);
});

test("windowRingModel: fill is used, available is separate, dot uses elapsed", () => {
  const m = windowRingModel(B({ used_percent: 23, remaining: 77, allotment: 100, pct_window_elapsed: 22.1 }));
  assert.equal(m.fillPct, 23);
  assert.equal(m.availablePct, 77);
  assert.equal(m.elapsedPct, 22.1);
});

test("cardVerdict: danger beats behind", () => {
  const g = {
    five: B({ used_percent: 10, pct_window_elapsed: 50 }),
    week: B({ label: "weekly cap", used_percent: 84, pct_window_elapsed: 50 }),
  };
  const v = cardVerdict(g);
  assert.equal(v.state, "danger");
  assert.match(v.why, /weekly/);
});

test("cardVerdict: depleted anywhere beats danger", () => {
  const g = {
    five: B({ used_percent: 100, pct_window_elapsed: 50 }),
    week: B({ label: "weekly cap", used_percent: 84, pct_window_elapsed: 50 }),
  };
  assert.equal(cardVerdict(g).state, "depleted");
});

test("cardVerdict: 5-hour danger beats weekly wasting", () => {
  const g = {
    five: B({ used_percent: 90, pct_window_elapsed: 50 }),
    week: B({ label: "weekly cap", used_percent: 30, pct_window_elapsed: 88 }),
  };
  const v = cardVerdict(g);
  assert.equal(v.state, "danger");
  assert.match(v.why, /5-hour/);
});

test("cardVerdict: on pace -> healthy; under pace -> behind", () => {
  const healthy = { five: B({ used_percent: 70, pct_window_elapsed: 75 }), week: B({ label: "weekly cap", used_percent: 30, pct_window_elapsed: 35 }) };
  assert.equal(cardVerdict(healthy).state, "healthy");
  const behind = { five: B({ used_percent: 30, pct_window_elapsed: 70 }), week: B({ label: "weekly cap", used_percent: 30, pct_window_elapsed: 35 }) };
  assert.equal(cardVerdict(behind).state, "behind");
});

test("cardVerdict: stale rollup short-circuits", () => {
  assert.equal(cardVerdict({ stale: true, five: B({ used_percent: 8, pct_window_elapsed: 86 }) }).state, "stale");
});

// ---- offUltraOverBudget: the pulsing ring for a tool over budget and off the dashboard ----
test("offUltraOverBudget: rings a tool that is off-placement and over pace", () => {
  const rollups = [{ tool: "HeyGen", five: B({ used_percent: 10, pct_window_elapsed: 50 }), week: B({ label: "weekly cap", used_percent: 84, pct_window_elapsed: 50 }) }];
  const placement = new Map([["Claude Code", { surface: "stage", position: 0 }]]); // HeyGen absent -> off
  assert.equal(offUltraOverBudget(["HeyGen"], rollups, placement), true);
});

test("offUltraOverBudget: no ring for a tool that IS on stage or rail, even over budget", () => {
  const rollups = [{ tool: "Claude Code", five: B({ used_percent: 100, pct_window_elapsed: 50 }) }];
  const placement = new Map([["Claude Code", { surface: "stage", position: 0 }]]);
  assert.equal(offUltraOverBudget(["Claude Code"], rollups, placement), false);
});

test("offUltraOverBudget: no ring for an off-placement tool that is merely behind or healthy", () => {
  const rollups = [{ tool: "HeyGen", five: B({ used_percent: 30, pct_window_elapsed: 70 }), week: B({ label: "weekly cap", used_percent: 30, pct_window_elapsed: 35 }) }];
  const placement = new Map([["Claude Code", { surface: "stage", position: 0 }]]);
  assert.equal(offUltraOverBudget(["HeyGen"], rollups, placement), false);
});

test("offUltraOverBudget: automatic layout (no explicit placement list) never rings anything", () => {
  const rollups = [{ tool: "HeyGen", five: B({ used_percent: 100, pct_window_elapsed: 50 }) }];
  assert.equal(offUltraOverBudget(["HeyGen"], rollups, null), false);
});

test("offUltraOverBudget: a shared/multi-tool subscription rings if ANY of its tools is off and over budget", () => {
  const rollups = [
    { tool: "Gemini", five: B({ used_percent: 20, pct_window_elapsed: 60 }) },
    { tool: "Google Flow", five: B({ used_percent: 100, pct_window_elapsed: 50 }) },
  ];
  const placement = new Map([["Gemini", { surface: "rail", position: 0 }]]); // Google Flow is off
  assert.equal(offUltraOverBudget(["Gemini", "Google Flow"], rollups, placement), true);
});

test("offUltraOverBudget: a tool with no rollup data at all is skipped, not a crash", () => {
  const placement = new Map();
  assert.equal(offUltraOverBudget(["Nonexistent Tool"], [], placement), false);
});

test("STATE_META: every canonical state carries label, color, verb, glyph; no yellow", () => {
  for (const k of ["healthy", "behind", "danger", "wasting", "depleted", "stale"]) {
    assert.ok(STATE_META[k].label && STATE_META[k].color && STATE_META[k].verb, k);
    assert.ok("glyph" in STATE_META[k], `${k} must carry a glyph`);
    assert.notEqual(STATE_META[k].color, COLORS.usable, `${k} must not be yellow`);
  }
  assert.equal(STATE_META.behind.glyph, "⚡︎");
  assert.equal(STATE_META.healthy.glyph, "✓");
  assert.equal(STATE_META.danger.glyph, "⚠︎");
  assert.equal(STATE_META.wasting.glyph, "⚠︎");
  assert.equal(STATE_META.depleted.glyph, "✕");
  assert.equal(STATE_META.wasting.label, "USE IT OR LOSE IT");
  assert.equal(STATE_META.healthy.label, "ON PACE");
});

test("fmtDurSec: h/m/s, m/s, s, and junk", () => {
  assert.equal(fmtDurSec(3 * 3600 + 45 * 60 + 12), "3h 45m 12s");
  assert.equal(fmtDurSec(45 * 60 + 5), "45m 05s");
  assert.equal(fmtDurSec(42), "42s");
  assert.equal(fmtDurSec(null), "—");
  assert.equal(fmtDurSec(-5), "—");
});
test("push only fires on ready/usable tools, not conserve", () => {
  const codex = toolRollup("Codex", [
    B({ label: "5-hour window", used_percent: 62, pct_window_elapsed: 60, seconds_left: 7200 }),
    B({ label: "weekly cap",    used_percent: 41, pct_window_elapsed: 30, seconds_left: 400000 }),
  ]);
  assert.equal(codex.status, "conserve");
  assert.equal(codex.push, false); // never push a constrained tool
});

test("toolRollup: effective = lowest quota, correct status", () => {
  const r = toolRollup("Claude Code", [
    B({ label: "5-hour window", used_percent: 6,  pct_window_elapsed: 40, seconds_left: 7200 }),
    B({ label: "weekly cap",    used_percent: 16, pct_window_elapsed: 20, seconds_left: 400000 }),
  ]);
  assert.equal(r.effective, 84);        // min headroom = 100-16
  assert.equal(r.bottleneck, "weekly cap");
  assert.equal(r.status, "ready");      // 84 > 65
});

test("toolRollup: Fable weekly cap surfaces as its own slot, distinct from the all-models weekly", () => {
  const r = toolRollup("Claude Code", [
    B({ label: "weekly cap · Fable", used_percent: 45, pct_window_elapsed: 30, seconds_left: 400000 }),
    B({ label: "5-hour window",      used_percent: 6,  pct_window_elapsed: 40, seconds_left: 7200 }),
    B({ label: "weekly cap",         used_percent: 29, pct_window_elapsed: 30, seconds_left: 400000 }),
  ]);
  assert.equal(r.week.label, "weekly cap");
  assert.equal(r.weekFable.label, "weekly cap · Fable");
});

test("toolRollup: a bucket that has never been fed doesn't poison the tool's staleness (TT-023 Fable regression)", () => {
  const r = toolRollup("Claude Code", [
    B({ label: "5-hour window", used_percent: 20, pct_window_elapsed: 69, seconds_left: 6300, is_stale: false }),
    B({ label: "weekly cap", used_percent: 63, pct_window_elapsed: 31.5, seconds_left: 400000, is_stale: false }),
    B({ label: "weekly cap · Fable", is_stale: true }), // never delivered: null everywhere, per bucket_status
  ]);
  assert.equal(r.stale, false);
  assert.equal(r.weekFable.label, "weekly cap · Fable");
});

test("toolRollup: Codex conserve at low headroom", () => {
  const r = toolRollup("Codex", [
    B({ label: "5-hour window", used_percent: 62, pct_window_elapsed: 60, seconds_left: 7200 }),
    B({ label: "weekly cap",    used_percent: 41, pct_window_elapsed: 30, seconds_left: 400000 }),
  ]);
  assert.equal(r.effective, 38);        // 100-62
  assert.equal(r.status, "conserve");   // <=40
});

test("prepaid tool -> wallet; free -> limited", () => {
  const wallet = toolRollup("DeepSeek API", [B({ reset_kind: "none", unit: "usd", remaining: 12.4, label: "prepaid balance" })]);
  assert.equal(wallet.status, "wallet");
  const limited = toolRollup("Agent Opus", [B({ reset_kind: "none", unit: "credits", remaining: 60, allotment: 60, label: "free credits" })]);
  assert.equal(limited.status, "limited");
});

test("summarize counts + best/constrained", () => {
  const rollups = groupByTool([
    { tool_name:"Claude Code", label:"weekly cap", reset_kind:"rolling", used_percent:16, pct_window_elapsed:20, seconds_left:400000, is_stale:false },
    { tool_name:"Codex",   label:"5-hour window", reset_kind:"rolling", used_percent:62, pct_window_elapsed:60, seconds_left:7200, is_stale:false },
  ]);
  const s = summarize(rollups);
  assert.equal(s.best.tool, "Claude Code");
  assert.equal(s.constrained.tool, "ChatGPT");
});

test("summarize excludes free/wallet tools from best-available", () => {
  const rollups = groupByTool([
    { tool_name:"Agent Opus", label:"free credits", reset_kind:"none", unit:"credits", remaining:60, allotment:60, is_stale:false },
    { tool_name:"Claude Code", label:"weekly cap", reset_kind:"rolling", used_percent:16, pct_window_elapsed:20, seconds_left:400000, is_stale:false },
  ]);
  const s = summarize(rollups);
  assert.equal(s.best.tool, "Claude Code"); // not Agent Opus at 100%
});

test("COLORS.ignite exported (app.js brand accent depends on it)", () => {
  assert.match(COLORS.ignite ?? "", /^#[0-9A-Fa-f]{6}$/);
});

test("pushIt: stale reading never pushes", () => {
  // Same numbers as the passing push case — staleness alone must kill it.
  assert.equal(pushIt(B({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, is_stale: true })), false);
});

test("pushIt: reconstructed estimate never pushes (the Claude JSONL guess drifts too far)", () => {
  // Same numbers as the passing push case — an inferred number must not tell you to sprint.
  assert.equal(pushIt(B({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, confidence: "reconstructed" })), false);
  // measured with the same shape still pushes — the guard is confidence-specific.
  assert.equal(pushIt(B({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, confidence: "measured" })), true);
});

test("stale-with-data rollup: stale surfaced, push suppressed, last reading exposed", () => {
  const r = toolRollup("Codex", [
    B({ used_percent: 20, pct_window_elapsed: 50, seconds_left: 9000, is_stale: true,
        measured_at: "2026-07-01T00:00:00Z" }),
  ]);
  assert.equal(r.stale, true);
  assert.equal(r.push, false);                              // no SPRINT call on dead data
  assert.equal(r.lastMeasuredAt, "2026-07-01T00:00:00Z");
});

test("wasteRisk: ready monthly pool on day 1 is NOT waste risk", () => {
  const r = toolRollup("Gemini", [
    B({ label: "monthly credits", reset_kind: "fixed", used_percent: 5,
        pct_window_elapsed: 3, seconds_left: 2500000, alert_level: "ok" }),
  ]);
  assert.equal(r.status, "ready");
  assert.equal(valueMetrics([], {}, [r]).wasteRisk, 0);
});

test("wasteRisk: counts genuinely late (underutilized) pools and push tools", () => {
  const late = toolRollup("Gemini", [
    B({ label: "monthly credits", reset_kind: "fixed", used_percent: 10,
        pct_window_elapsed: 90, seconds_left: 250000, alert_level: "underutilized" }),
  ]);
  const pusher = toolRollup("Claude Code", [
    B({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, alert_level: "ok" }),
  ]);
  assert.equal(pusher.push, true);
  assert.equal(valueMetrics([], {}, [late, pusher]).wasteRisk, 2);
});

// ---- pace vs expected ----

test("bucketPace: maximize under-pace = waste risk, quantified in clock time", () => {
  // 60% elapsed with 7200s left -> window L = 7200/0.4 = 5h, 3h in
  const p = bucketPace(B({ used_percent: 10, pct_window_elapsed: 60, seconds_left: 7200, intent: "maximize" }));
  assert.equal(p.band, "under");
  assert.equal(p.tone, "warn");
  assert.equal(p.detail, "90% left · 3h into the 5h window");
});
test("bucketPace: >=95% elapsed switches to a reset countdown (never '100% gone')", () => {
  const p = bucketPace(B({ used_percent: 39, pct_window_elapsed: 96, seconds_left: 3120 }));
  assert.equal(p.detail, "61% left · resets in 52m");
  const done = bucketPace(B({ used_percent: 39, pct_window_elapsed: 100, seconds_left: 0 }));
  assert.equal(done.detail, "61% left · resets now");
  assert.ok(!done.detail.includes("100%"));
});
test("bucketPace: no seconds_left -> guarded percent fallback, still no >=100% phrasing", () => {
  const p = bucketPace(B({ used_percent: 10, pct_window_elapsed: 60 }));
  assert.equal(p.detail, "90% left · 60% of window elapsed");
  const late = bucketPace(B({ used_percent: 39, pct_window_elapsed: 100 }));
  assert.equal(late.detail, "61% left · window ends soon");
});
test("bucketPace: maximize on-pace inside tolerance", () => {
  const p = bucketPace(B({ used_percent: 55, pct_window_elapsed: 60, intent: "maximize" }));
  assert.equal(p.band, "on");
  assert.equal(p.tone, "ok");
});
test("bucketPace: maximize over-pace is fine — that's the point", () => {
  const p = bucketPace(B({ used_percent: 80, pct_window_elapsed: 40, intent: "maximize" }));
  assert.equal(p.band, "over");
  assert.equal(p.tone, "good");
});
test("bucketPace: conserve over-pace = warning", () => {
  const p = bucketPace(B({ used_percent: 80, pct_window_elapsed: 40, intent: "conserve" }));
  assert.equal(p.band, "over");
  assert.equal(p.tone, "warn");
});
test("bucketPace: conserve under-pace is healthy", () => {
  const p = bucketPace(B({ used_percent: 10, pct_window_elapsed: 60, intent: "conserve" }));
  assert.equal(p.band, "under");
  assert.equal(p.tone, "good");
});
test("bucketPace: no verdict on stale / non-resetting / missing fields", () => {
  assert.equal(bucketPace(B({ used_percent: 10, pct_window_elapsed: 60, is_stale: true })), null);
  assert.equal(bucketPace(B({ reset_kind: "none", remaining: 12.4 })), null);
  assert.equal(bucketPace(B({ used_percent: 10 })), null);                    // no window %
  assert.equal(bucketPace(B({ pct_window_elapsed: 60 })), null);              // no usage %
});
test("bucketPace: edge of window — 0% used at 8% elapsed is still on pace", () => {
  const p = bucketPace(B({ used_percent: 0, pct_window_elapsed: 8, intent: "maximize" }));
  assert.equal(p.band, "on");
  assert.equal(p.tone, "ok");
});
test("toolRollup exposes paces, skipping stale buckets", () => {
  const r = toolRollup("Claude Code", [
    B({ label: "5-hour window", used_percent: 10, pct_window_elapsed: 60, seconds_left: 7200 }),
    B({ label: "weekly cap", used_percent: 20, pct_window_elapsed: 50, seconds_left: 400000, is_stale: true }),
  ]);
  assert.equal(r.paces.length, 1);
  assert.equal(r.paces[0].label, "5-hour window");
});

// ---- prepaid runway from daily_burn rows ----

test("walletRunway: no burn history yet", () => {
  const r = walletRunway(12.4, []);
  assert.equal(r.days, null);
  assert.equal(r.sampleDays, 0);
});
test("walletRunway: single day of history", () => {
  const r = walletRunway(30, [{ day: "2026-07-01", units_burned: 3 }]);
  assert.equal(r.days, 10);
  assert.equal(r.sampleDays, 1);
});
test("walletRunway: averages only the most recent 7 days with data", () => {
  const rows = [];
  for (let d = 1; d <= 7; d++) rows.push({ day: `2026-06-2${d}`, units_burned: 1 });
  rows.push({ day: "2026-06-10", units_burned: 700 }); // old spike must be ignored
  const r = walletRunway(14, rows);
  assert.equal(r.sampleDays, 7);
  assert.equal(r.avgPerDay, 1);
  assert.equal(r.days, 14);
});
test("walletRunway: zero burn days -> no runway estimate (never Infinity)", () => {
  const r = walletRunway(12.4, [{ day: "2026-07-01", units_burned: 0 }]);
  assert.equal(r.days, null);
  assert.equal(r.avgPerDay, 0);
});
test("walletRunway: unknown balance -> null", () => {
  assert.equal(walletRunway(null, [{ day: "2026-07-01", units_burned: 3 }]), null);
});

// ---- soonest reset (sticky header countdown) ----

test("soonestReset: picks nearest non-stale future reset, excludes stale", () => {
  const now = Date.parse("2026-07-01T00:00:00Z");
  const s = soonestReset([
    { tool_name: "Codex", reset_at: "2026-07-01T01:00:00Z", is_stale: false },
    { tool_name: "Claude Code", reset_at: "2026-07-01T00:10:00Z", is_stale: true },  // stale — skip
    { tool_name: "Gemini", reset_at: "2026-06-30T23:00:00Z", is_stale: false },  // past — skip
  ], now);
  assert.equal(s.seconds, 3600);
  assert.deepEqual(s.tools, ["Codex"]);
});
test("soonestReset: groups tools resetting within the same minute", () => {
  const now = Date.parse("2026-07-01T00:00:00Z");
  const s = soonestReset([
    { tool_name: "Codex", reset_at: "2026-07-01T01:00:00Z", is_stale: false },
    { tool_name: "Claude Code", reset_at: "2026-07-01T01:00:30Z", is_stale: false },
  ], now);
  assert.deepEqual(s.tools, ["Codex", "Claude Code"]);
});
test("soonestReset: null when nothing fresh is coming up", () => {
  assert.equal(soonestReset([{ tool_name: "X", reset_at: "2026-07-01T01:00:00Z", is_stale: true }],
    Date.parse("2026-07-01T00:00:00Z")), null);
  assert.equal(soonestReset([], Date.now()), null);
});

// ---- status-rank ordering ----

test("groupByTool: tools needing decisions sort first, prepaid stays last", () => {
  const rollups = groupByTool([
    { tool_name: "Alpha", label: "weekly cap", reset_kind: "rolling", used_percent: 16, pct_window_elapsed: 20, seconds_left: 400000, is_stale: false },   // ready
    { tool_name: "Beta wallet", label: "prepaid balance", reset_kind: "none", unit: "usd", remaining: 12.4, is_stale: false },                              // wallet
    { tool_name: "Zeta", label: "5-hour window", reset_kind: "rolling", used_percent: 95, pct_window_elapsed: 60, seconds_left: 7200, is_stale: false },    // critical
  ]);
  assert.deepEqual(rollups.map(r => r.tool), ["Zeta", "Alpha", "Beta wallet"]);
});
test("groupByTool: alphabetical within the same rank", () => {
  const mk = (name) => ({ tool_name: name, label: "weekly cap", reset_kind: "rolling", used_percent: 16, pct_window_elapsed: 20, seconds_left: 400000, is_stale: false });
  const rollups = groupByTool([mk("Zed"), mk("Ada")]);
  assert.deepEqual(rollups.map(r => r.tool), ["Ada", "Zed"]);
});

// ---- fmtDur (clock-time durations everywhere) ----

test("fmtDur: compact human durations", () => {
  assert.equal(fmtDur(null), "—");
  assert.equal(fmtDur(0), "now");
  assert.equal(fmtDur(45), "45s");
  assert.equal(fmtDur(3120), "52m");
  assert.equal(fmtDur(8100), "2h 15m");
  assert.equal(fmtDur(18000), "5h");       // zero minutes omitted
  assert.equal(fmtDur(90000), "1d 1h");
  assert.equal(fmtDur(604800), "7d");      // zero hours omitted
});

// ---- decisionLine (the one-sentence summary card) ----

const R = (tool, o) => toolRollup(tool, [B(o)]);

test("decisionLine: names the tool to use, who to conserve, and stale count", () => {
  const rollups = [
    R("Claude Code", { used_percent: 16, pct_window_elapsed: 20, seconds_left: 400000, label: "weekly cap" }),   // ready
    R("Codex",   { used_percent: 62, pct_window_elapsed: 60, seconds_left: 7200 }),                          // conserve
    R("Gemini",  { used_percent: 20, pct_window_elapsed: 50, seconds_left: 9000, is_stale: true }),          // stale
    R("Google Flow", { used_percent: 20, pct_window_elapsed: 50, seconds_left: 9000, is_stale: true }),          // stale
  ];
  assert.equal(decisionLine(rollups), "Use Claude Code now · conserve Codex · 2 waiting on feeds");
});
test("decisionLine: critical tools are named as avoid", () => {
  const rollups = [
    R("Claude Code", { used_percent: 50, pct_window_elapsed: 50, seconds_left: 9000 }),  // usable
    R("Codex",   { used_percent: 95, pct_window_elapsed: 60, seconds_left: 7200 }),  // critical
  ];
  assert.equal(decisionLine(rollups), "Use Claude Code now · avoid Codex");
});
test("decisionLine: pools are ignored; only-stale collapses to waiting", () => {
  const wallet = R("DeepSeek API", { reset_kind: "none", unit: "usd", remaining: 12.4 });
  const stale = R("Gemini", { used_percent: 20, pct_window_elapsed: 50, seconds_left: 9000, is_stale: true });
  assert.equal(decisionLine([wallet, stale]), "1 waiting on feeds");
  assert.equal(decisionLine([wallet]), "no tools yet");
  assert.equal(decisionLine([]), "no tools yet");
});
test("decisionLine: ready beats usable; higher headroom breaks ties", () => {
  const rollups = [
    R("Beta", { used_percent: 50, pct_window_elapsed: 50, seconds_left: 9000 }),   // usable 50%
    R("Alpha", { used_percent: 20, pct_window_elapsed: 20, seconds_left: 9000 }),  // ready 80%
    R("Gamma", { used_percent: 25, pct_window_elapsed: 20, seconds_left: 9000 }),  // ready 75%
  ];
  assert.match(decisionLine(rollups), /^Use Alpha now/);
});

// ---- upcomingResets (the NEXT RESETS card) ----

test("upcomingResets: fresh windows sorted soonest-first with wall-clock ms", () => {
  const now = Date.parse("2026-07-01T00:00:00Z");
  const claude = toolRollup("Claude Code", [
    B({ label: "weekly cap", used_percent: 16, pct_window_elapsed: 20, seconds_left: 3120, reset_at: "2026-07-01T00:52:00Z" }),
    B({ label: "5-hour window", used_percent: 6, pct_window_elapsed: 40, seconds_left: 600, reset_at: "2026-07-01T00:10:00Z" }),
  ]);
  const list = upcomingResets([claude], now);
  assert.deepEqual(list.map(x => [x.tool, x.label, x.seconds]), [
    ["Claude Code", "5-hour window", 600],
    ["Claude Code", "weekly cap", 3120],
  ]);
  assert.equal(list[0].atMs, Date.parse("2026-07-01T00:10:00Z"));
});
test("upcomingResets: skips stale buckets, pools, and past resets", () => {
  const now = Date.parse("2026-07-01T00:00:00Z");
  const stale = toolRollup("Gemini", [
    B({ label: "monthly credits", used_percent: 5, pct_window_elapsed: 3, seconds_left: 250000, reset_at: "2026-07-03T00:00:00Z", is_stale: true })]);
  const wallet = toolRollup("DeepSeek API", [
    B({ reset_kind: "none", unit: "usd", remaining: 12.4, label: "prepaid balance" })]);
  const past = toolRollup("Codex", [
    B({ used_percent: 10, pct_window_elapsed: 90, seconds_left: 0, reset_at: "2026-06-30T23:00:00Z" })]);
  assert.deepEqual(upcomingResets([stale, wallet, past], now), []);
});

// ---- hintFor lives in derive now (table ACTION column + popover share it) ----

test("hintFor: known tools point at their surface, unknown at the helper", () => {
  assert.equal(hintFor("Gemini"), "visit gemini.google.com/usage");
  assert.equal(hintFor("Totally New Tool"), "run the helper");
});

// ---- wasteStats (cycle_waste rows -> expiring-capacity report) ----

test("wasteStats: per-tool averages sorted worst-first, plus overall", () => {
  const s = wasteStats([
    { tool_name: "Claude Code", label: "weekly cap", expired_percent: 40 },
    { tool_name: "Claude Code", label: "weekly cap", expired_percent: 20 },
    { tool_name: "Gemini", label: "monthly credits", expired_percent: 80 },
  ]);
  assert.deepEqual(s.tools, [
    { tool: "Gemini", cycles: 1, avgExpiredPct: 80 },
    { tool: "Claude Code", cycles: 2, avgExpiredPct: 30 },
  ]);
  assert.equal(s.overall.cycles, 3);
  assert.equal(s.overall.avgExpiredPct, 47); // 140/3 rounded
});
test("wasteStats: empty / null-percent rows -> honest zero state", () => {
  assert.deepEqual(wasteStats([]), { tools: [], overall: { cycles: 0, avgExpiredPct: null } });
  assert.deepEqual(wasteStats([{ tool_name: "X", expired_percent: null }]).tools, []);
});

// ---- sparkCap (overflow-on-spark, TT-036) ----

test("sparkCap: p90 index on a clean ramp — the top ~10% legitimately sits above the cap even with no true outlier", () => {
  const days = Array.from({ length: 30 }, (_, i) => i + 1); // 1..30, evenly spread
  assert.equal(sparkCap(days), 27); // floor(0.9*29)=26 (0-indexed) -> the 27th value
});
test("sparkCap: one outlier day among many quiet ones -> capped well under the outlier", () => {
  const days = [ ...Array(29).fill(20), 600 ]; // one 10-hour day among 20-minute days
  const cap = sparkCap(days);
  assert.ok(cap < 600, "the outlier must not set the scale");
  assert.ok(cap >= 20, "typical days must still be visible, not clipped to 0");
});
test("sparkCap: all-zero days -> floor of 1, never divides by zero", () => {
  assert.equal(sparkCap(Array(30).fill(0)), 1);
  assert.equal(sparkCap([]), 1);
});
test("sparkCap: fewer than 10 samples -> falls back to the plain max (percentile too noisy)", () => {
  assert.equal(sparkCap([5, 50, 10]), 50);
});
test("sparkCap: nullish/negative entries are ignored, not treated as zero-crushing outliers", () => {
  assert.equal(sparkCap([10, null, 20, undefined, NaN, 30, 15, 25, 12, 18, 22]), sparkCap([10, 20, 30, 15, 25, 12, 18, 22]));
});

// ---- dollarPerActiveDay (daily_burn rows pre-joined with tool_name) ----

test("dollarPerActiveDay: cost / distinct burn days inside the window", () => {
  const now = Date.parse("2026-07-30T12:00:00Z");
  const rows = [
    { tool_name: "Claude Code", day: "2026-07-28", units_burned: 3 },
    { tool_name: "Claude Code", day: "2026-07-29", units_burned: 1 },
    { tool_name: "Claude Code", day: "2026-07-29", units_burned: 2 },  // same day, counts once
    { tool_name: "Claude Code", day: "2026-07-27", units_burned: 0 },  // zero burn: not active
    { tool_name: "Claude Code", day: "2026-05-01", units_burned: 9 },  // outside 30d window
    { tool_name: "Codex",   day: "2026-07-29", units_burned: 5 },  // no cost configured
  ];
  const r = dollarPerActiveDay({ "Claude Code": { monthly_cost: 200 } }, rows, now, { days: 30 });
  assert.equal(r["Claude Code"].activeDays, 2);
  assert.equal(r["Claude Code"].costPerActiveDay, 100);
  assert.equal(r["Codex"].activeDays, 1);
  assert.equal(r["Codex"].costPerActiveDay, null);
});
test("dollarPerActiveDay: paying tool with zero burn days shows up with activeDays 0", () => {
  const r = dollarPerActiveDay({ "HeyGen": { monthly_cost: 29 } }, [], Date.now(), {});
  assert.equal(r["HeyGen"].activeDays, 0);
  assert.equal(r["HeyGen"].costPerActiveDay, null);
});

// ---- planFitAuto (no tagging required — utilization + waste based) ----

test("planFitAuto: free tool", () => {
  const r = R("Agent Opus", { reset_kind: "none", unit: "credits", remaining: 60, allotment: 60, label: "free credits" });
  assert.equal(planFitAuto(r, {}, null, null).verdict, "free");
});
test("planFitAuto: critical caps -> keep (fully used)", () => {
  const r = R("Codex", { used_percent: 95, pct_window_elapsed: 60, seconds_left: 7200 });
  const f = planFitAuto(r, { "Codex": { monthly_cost: 20 } }, null, null);
  assert.equal(f.verdict, "keep");
});
test("planFitAuto: chronic waste -> downgrade-candidate with quantified reason", () => {
  const r = R("Gemini", { used_percent: 30, pct_window_elapsed: 50, seconds_left: 9000 });
  const f = planFitAuto(r, { "Gemini": { monthly_cost: 20 } }, { cycles: 4, avgExpiredPct: 70 }, null);
  assert.equal(f.verdict, "downgrade-candidate");
  assert.match(f.reason, /70%/);
});
test("planFitAuto: moderate waste -> watch; zero active days -> watch", () => {
  const r = R("Gemini", { used_percent: 30, pct_window_elapsed: 50, seconds_left: 9000 });
  const s = { "Gemini": { monthly_cost: 20 } };
  assert.equal(planFitAuto(r, s, { cycles: 3, avgExpiredPct: 40 }, null).verdict, "watch");
  assert.equal(planFitAuto(r, s, null, { activeDays: 0, costPerActiveDay: null }).verdict, "watch");
});
test("planFitAuto: engaged tool -> keep; reason never mentions tagging", () => {
  const r = R("Claude Code", { used_percent: 30, pct_window_elapsed: 50, seconds_left: 9000 });
  const f = planFitAuto(r, { "Claude Code": { monthly_cost: 200 } }, null, { activeDays: 25, costPerActiveDay: 8 });
  assert.equal(f.verdict, "keep");
  assert.doesNotMatch(f.reason, /accepted/i);
});
test("planFitAuto: no history yet -> keep, collecting-style reason (no fake numbers)", () => {
  const r = R("Claude Code", { used_percent: 30, pct_window_elapsed: 50, seconds_left: 9000 });
  const f = planFitAuto(r, { "Claude Code": { monthly_cost: 200 } }, null, null);
  assert.equal(f.verdict, "keep");
  assert.doesNotMatch(f.reason, /accepted/i);
});

test("planFit: free tool, paying-but-unaccepted, earning", () => {
  const rc = { tool:"Claude Code", status:"ready", effective:84, monthly:{} };
  assert.equal(planFit(rc, { "Claude Code": {} }, {}).verdict, "free");                       // no cost
  assert.equal(planFit(rc, { "Claude Code": { monthly_cost: 200 } }, {}).verdict, "watch");    // paying, 0 accepted
  assert.equal(planFit(rc, { "Claude Code": { monthly_cost: 200 } }, { "Claude Code": { accepted: 5 } }).verdict, "keep");
});

test('visitUrlFor: deep-link overrides, https domain default, null when unknown', async () => {
  const { visitUrlFor } = await import('../src/derive.js');
  assert.equal(visitUrlFor('Google Flow'), 'https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0'); // full deep link (bare /ai/activity bounces to a dead landing)
  assert.equal(visitUrlFor('Gemini'), 'https://gemini.google.com/usage');
  // Claude Code has no deep link since TT-073: it's helper-fed (get_usage), not
  // visit-fed, so this falls back to the bare DOMAIN entry (kept for logos) —
  // informational only ("go look"), not a refresh mechanism.
  assert.equal(visitUrlFor('Claude Code'), 'https://claude.ai');
  assert.equal(visitUrlFor('Totally Unknown'), null);
});

// ---- subscription scorecard (Value v3) ----
import { subscriptionsOf, subscriptionVerdict, creditsAtRisk, creditStaleLabel, ledgerCreditsAtRisk, subscriptionKey, subscriptionPlan, subscriptionMetaForRollup,
         legacySubscriptionKey, activityBySubscription as activityBySub } from "../src/derive.js";
import { indexSubscriptions } from "../src/subs.js";

// TT-058 (Sean 2026-09-15): the ledger keys on the subscription id. This index
// mirrors the live server shape: one Google charge over Gemini (primary) and
// Google Flow, ChatGPT and Codex both under the one OpenAI charge.
const ID_TOOLS = [
  { id: "t-claude", name: "Claude Code" }, { id: "t-gem", name: "Gemini" }, { id: "t-flow", name: "Google Flow" },
  { id: "t-gpt", name: "ChatGPT" }, { id: "t-codex", name: "Codex" },
];
const ID_SUBS = [
  { id: "s-anthropic", label: "Claude Max 20x", provider: "Anthropic", price: 200, cadence: "monthly" },
  { id: "s-google", label: "Google AI Pro (5TB)", provider: "Google", price: 20, cadence: "monthly" },
  { id: "s-openai", label: "ChatGPT Pro", provider: "OpenAI", price: 200, cadence: "monthly" },
];
const ID_LINKS = [
  { subscription_id: "s-anthropic", tool_id: "t-claude", is_primary: true },
  { subscription_id: "s-google", tool_id: "t-flow", is_primary: false },
  { subscription_id: "s-google", tool_id: "t-gem", is_primary: true },
  { subscription_id: "s-openai", tool_id: "t-gpt", is_primary: true },
  { subscription_id: "s-openai", tool_id: "t-codex", is_primary: false },
];
const idIndex = () => indexSubscriptions(ID_SUBS, ID_LINKS, ID_TOOLS);

test("subscriptionVerdict: free / keep-by-use / keep-by-ceiling / review / collecting", () => {
  assert.equal(subscriptionVerdict({ cost: 0 }).verdict, "free");
  assert.equal(subscriptionVerdict({ cost: 200, activeDays: 12 }).verdict, "keep");
  assert.equal(subscriptionVerdict({ cost: 200, activeDays: 2, ceilingPct: 92, confidence: "measured", cycles: 3 }).verdict, "keep");
  // idle + low ceiling at trustworthy confidence -> the ONLY downgrade path
  assert.equal(subscriptionVerdict({ cost: 20, activeDays: 1, ceilingPct: 40, confidence: "scraped", cycles: 3 }).verdict, "review");
  // idle but only a reconstructed guess -> collecting, NEVER review
  assert.equal(subscriptionVerdict({ cost: 20, activeDays: 1, ceilingPct: 40, confidence: "reconstructed", cycles: 3 }).verdict, "collecting");
  assert.equal(subscriptionVerdict({ cost: 20, activeDays: 0, confidence: null }).verdict, "collecting");
  // engagement not trustworthy (activity feed off): never "review" on a 0 that
  // just means we can't see it — a paid tool reads "collecting", not a downgrade.
  assert.equal(subscriptionVerdict({ cost: 200, activeDays: 0, ceilingPct: 40, confidence: "scraped", cycles: 3, engagementReliable: false }).verdict, "collecting");
  // ...but a tool pushing its ceiling is still a confident keep without the feed.
  assert.equal(subscriptionVerdict({ cost: 200, activeDays: 0, ceilingPct: 92, confidence: "measured", cycles: 3, engagementReliable: false }).verdict, "keep");
});

test("subscriptionsOf: Gemini and Flow are ONE Google row keyed by the subscription id, cost once, primary first (TT-058)", () => {
  // Flow's rollup arrives first on purpose: the row is still named by Gemini,
  // the primary, and Flow's plan text is grouped like any other, no special case.
  const rollups = [
    { tool: "Google Flow", provider: "Google", plan: "Google AI Pro", buckets: [{ confidence: "scraped", is_stale: true }] },
    { tool: "Gemini", provider: "Google", plan: "Google AI Pro", buckets: [{ confidence: "scraped", is_stale: false }] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [{ confidence: "measured", is_stale: false }] },
  ];
  const subs = subscriptionsOf(rollups, { subIndex: idIndex(),
    costs: { "subscription:s-google": 20, "subscription:s-anthropic": 200 },
    engagement: { "Claude Code": { activeDays: 12 } }, waste: {} });
  assert.equal(subs.length, 2);
  const g = subs.find((s) => s.key === "subscription:s-google");
  assert.deepEqual(g.tools, ["Gemini", "Google Flow"]);
  assert.equal(g.rollups[0].tool, "Gemini");
  assert.equal(g.subId, "s-google");
  assert.equal(g.label, "Google AI Pro (5TB)");
  assert.equal(g.plan, "Google AI Pro");                     // informational text, not the key
  assert.equal(g.cost, 20);                                   // read once for the shared charge
  assert.equal(subs.find((s) => s.plan === "Google Flow credits"), undefined);
  // Every text key the row's rollups used to group under, for the re-key effect.
  assert.deepEqual([...g.legacyKeys].sort(), ["Google·Google AI Pro"]);
  assert.equal(subscriptionMetaForRollup(rollups[0], idIndex()).key, "subscription:s-google");
  assert.equal(subscriptionMetaForRollup(rollups[0], idIndex()).legacyKey, "Google·Google AI Pro");
  assert.equal(subs.find((s) => s.key === "subscription:s-anthropic").verdict, "keep"); // 12 active days
  // Activity groups on the same key, so the Google row finds its own bars.
  const now = Date.parse("2026-09-15T12:00:00");
  const by = activityBySub([{ tool_slug: "gemini-app", day: "2026-09-15", sessions: 1, turns: 2, active_minutes: 5, projects: 1 }],
    rollups, now, { days: 7, subIndex: idIndex() });
  assert.equal(by["subscription:s-google"].totals.minutes, 5);
  assert.equal(by["Google·Google AI Pro"], undefined);
});

test("subscriptionsOf: a tool the index cannot place keeps the provider·plan text key (TT-058 fallback)", () => {
  const rollups = [
    { tool: "Runway", provider: "Runway", plan: "Standard", buckets: [{ confidence: "manual", is_stale: false }] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [{ confidence: "measured", is_stale: false }] },
  ];
  const subs = subscriptionsOf(rollups, { subIndex: idIndex(), costs: { "Runway·Standard": 12 } });
  const r = subs.find((s) => s.tools.includes("Runway"));
  assert.equal(r.key, "Runway·Standard");
  assert.equal(r.subId, null);
  assert.equal(r.label, "Standard");
  assert.equal(r.cost, 12);
  // No index at all (the table unavailable): every row is a text-keyed row.
  const off = subscriptionsOf(rollups, {});
  assert.deepEqual(off.map((s) => s.key).sort(), ["Anthropic·Max", "Runway·Standard"]);
  assert.equal(legacySubscriptionKey("Runway", "Standard"), "Runway·Standard");
  assert.equal(subscriptionKey("Runway", "Standard"), legacySubscriptionKey("Runway", "Standard"));
});

test("subscriptionsOf: a label rename changes s.label, never s.key (TT-058)", () => {
  const rollups = [{ tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] }];
  const before = subscriptionsOf(rollups, { subIndex: idIndex() })[0];
  const renamed = indexSubscriptions(ID_SUBS.map((x) => x.id === "s-anthropic" ? { ...x, label: "My Claude seat" } : x), ID_LINKS, ID_TOOLS);
  const after = subscriptionsOf(rollups, { subIndex: renamed })[0];
  assert.equal(before.key, after.key);
  assert.equal(before.label, "Claude Max 20x");
  assert.equal(after.label, "My Claude seat");
});

test("subscriptionsOf: reliability is per tool — Gemini without an activity feeder reads collecting, not review (TT-057)", () => {
  // Reproduces the live shape on 2026-08-21: activity has Claude/Codex rows
  // (so the global flag is true), Gemini has none, and its weekly cap carries
  // scraped cycle history under 60%. The old global flag judged Google AI Pro
  // on activeDays 0 and printed "review … never above ~40%".
  const rollups = [
    { tool: "Gemini", provider: "Google", plan: "Google AI Pro", buckets: [{ confidence: "scraped", is_stale: false }] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [{ confidence: "measured", is_stale: false }] },
  ];
  const opts = { costs: { "Google·Google AI Pro": 19.99, "Anthropic·Max": 200 },
    engagement: { "Claude Code": { activeDays: 12 } },
    waste: { "Gemini": { avgExpiredPct: 60, cycles: 4 } },
    engagementReliable: true };
  const subs = subscriptionsOf(rollups, opts);
  const g = subs.find((s) => s.plan === "Google AI Pro");
  assert.equal(g.verdict, "collecting");
  assert.equal(g.engagementReliable, false);
  assert.notEqual(g.verdict, "review");
  assert.match(g.reason, /No activity feed covers this plan/);   // not "push migration 13" — it is pushed
  // The plan whose tool IS fed keeps its earned verdict and its flag.
  const max = subs.find((s) => s.plan === "Max");
  assert.equal(max.verdict, "keep");
  assert.equal(max.engagementReliable, true);
  // Once Gemini has its own rows, the same scorer judges it on them — no
  // semantics change, only a truthful boundary.
  const fed = subscriptionsOf(rollups, { ...opts, engagement: { ...opts.engagement, "Gemini": { activeDays: 2 } } });
  assert.equal(fed.find((s) => s.plan === "Google AI Pro").verdict, "review");
  // Global feed off still means everything is collecting, as before.
  const off = subscriptionsOf(rollups, { ...opts, engagementReliable: false });
  assert.ok(off.every((s) => s.engagementReliable === false));
});

test("subscriptionsOf: Codex and ChatGPT collapse onto the OpenAI subscription by id, no regex needed (TT-058)", () => {
  // Codex carries a stale plan string and ChatGPT carries none; the index
  // links both tools to s-openai, so neither string is consulted.
  const rollups = [
    { tool: "Codex", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [{ confidence: "measured", is_stale: false }] },
    { tool: "ChatGPT", provider: "OpenAI", plan: null, buckets: [{ confidence: "scraped", is_stale: true }] },
  ];
  const subs = subscriptionsOf(rollups, { subIndex: idIndex(), costs: { "subscription:s-openai": 100 } });
  assert.equal(subs.length, 1);
  assert.equal(subs[0].key, "subscription:s-openai");
  assert.equal(subs[0].label, "ChatGPT Pro");
  assert.equal(subs[0].cost, 100);
  assert.deepEqual(subs[0].tools, ["ChatGPT", "Codex"]);                   // primary first
  // Stage C of TT-058 removed the ChatGPT-canonicalizing regex: the text
  // fallback now reports plan text honestly instead of guessing a tool name.
  assert.equal(subscriptionPlan("OpenAI", "ChatGPT Plus"), "ChatGPT Plus");
  assert.equal(subscriptionKey("OpenAI", null), "OpenAI·—");
});

test("subscriptionMetaForRollup: no tool-name branches remain (TT-058 stage C)", () => {
  // Google Flow, Agent Opus and HeyGen used to get a hardcoded plan/key no
  // matter what subscriptionsOf handed them — stage C deleted those three
  // overrides. With a real provider+plan given, every tool name (including
  // the three that used to be special-cased) must resolve identically.
  const names = ["Google Flow", "Agent Opus", "HeyGen", "Some Other Tool"];
  for (const tool of names) {
    const r = subscriptionMetaForRollup({ tool, provider: "Acme", plan: "Team" });
    assert.equal(r.key, "Acme·Team");
    assert.equal(r.plan, "Team");
    assert.equal(r.legacyKey, "Acme·Team");
    assert.equal("billedThrough" in r, false);
  }
  // Google Flow's override used to fire unconditionally, and Agent Opus/HeyGen's
  // fired on an empty plan — so an empty plan is the other case worth proving.
  for (const tool of names) {
    const r = subscriptionMetaForRollup({ tool, provider: "Acme", plan: null });
    assert.equal(r.key, "Acme·—");
    assert.equal(r.plan, null);
    assert.equal(r.legacyKey, "Acme·—");
  }
});

test("subscriptionsOf: paid credit tools with missing cost are not called free", () => {
  const rollups = [
    { tool: "HeyGen", provider: "HeyGen", plan: null, buckets: [{ unit: "credits", reset_kind: "fixed", confidence: "manual", is_stale: false }] },
    { tool: "Agent Opus", provider: "Opus", plan: "Max plan", buckets: [{ unit: "credits", reset_kind: "fixed", confidence: "manual", is_stale: false }] },
  ];
  const subs = subscriptionsOf(rollups, { costs: { "Opus·Max plan": 0 }, engagement: {}, waste: {} });
  assert.equal(subs.find((s) => s.tools.includes("HeyGen")).verdict, "cost-needed");
  assert.equal(subs.find((s) => s.plan === "Max plan").verdict, "cost-needed");
});

test("creditsAtRisk: fixed monthly pool surfaces with reset before non-expiring wallets", () => {
  const rollups = [
    // A use-it-or-lose-it fixed pool: rollover_periods 0 forfeits at the boundary.
    { tool: "Forfeit Pool", buckets: [{ reset_kind: "fixed", rollover_periods: 0, unit: "credits", remaining: 1410, allotment: 1500, is_stale: false, reset_at: "2026-08-06T00:00:00Z" }] },
    { tool: "Claude Code", buckets: [{ reset_kind: "rolling", unit: "percent", used_percent: 4, is_stale: false }] },
  ];
  const cr = creditsAtRisk(rollups);
  assert.equal(cr.length, 1);
  assert.equal(cr[0].tool, "Forfeit Pool");
  assert.equal(cr[0].remaining, 1410);
  assert.equal(cr[0].neverExpires, false);
  assert.equal(cr[0].resetAt, "2026-08-06T00:00:00Z");
});

test("creditsAtRisk: window-metered tool skips unread auxiliary reset_kind=none pool", () => {
  const rollups = [
    {
      tool: "Claude Code",
      buckets: [
        { reset_kind: "rolling", unit: "percent", used_percent: 42, is_stale: false },
        { reset_kind: "none", unit: "usd", remaining: null, is_stale: false },
        { reset_kind: "none", unit: "credits", remaining: null, is_stale: false },
      ],
    },
    {
      tool: "Claude Code With Balance",
      buckets: [
        { reset_kind: "rolling", unit: "percent", used_percent: 42, is_stale: false },
        { reset_kind: "none", unit: "usd", remaining: 18.5, is_stale: false },
      ],
    },
    {
      tool: "HeyGen",
      buckets: [
        { reset_kind: "none", unit: "credits", remaining: null, is_stale: true },
      ],
    },
  ];
  const cr = creditsAtRisk(rollups);
  assert.deepEqual(cr.map((c) => c.tool), ["Claude Code With Balance", "HeyGen"]);
});

test("creditsAtRisk: never-expires is the rollover rule, not the reset cadence (TT-047)", () => {
  // A pool can reset its spend counter monthly (reset_kind 'fixed') while the
  // balance itself accumulates and never expires — Claude usage credits, Agent
  // Opus. rollover_periods is the real rule: 0 forfeits now (at risk), 1 survives
  // a cycle, null never expires.
  const shape = (rp) => creditsAtRisk([
    { tool: "T", buckets: [{ reset_kind: "fixed", rollover_periods: rp, unit: "usd", remaining: 39.42, allotment: 100, is_stale: false, reset_at: "2026-09-01T00:00:00Z" }] },
  ])[0].neverExpires;
  assert.equal(shape(0), false);      // use-it-or-lose-it: the balance IS at risk at the reset
  assert.equal(shape(1), true);       // accumulates one cycle: not forfeited at the immediate boundary
  assert.equal(shape(null), true);    // never expires: the money is safe regardless of the counter reset
});

test("ledgerCreditsAtRisk: a rollover credits entry surfaces as a never-expiring pool", () => {
  const rows = [{ key: "Anthropic·Claude Code", tools: ["Claude Code"], plan: "Claude Code", provider: "Anthropic" }];
  const ledger = { "Anthropic·Claude Code": [{ id: "e1", add: "credits", qty: 500, paidUSD: 20, rollover: true }] };
  const lc = ledgerCreditsAtRisk(ledger, rows, []);
  assert.equal(lc.length, 1);
  assert.deepEqual(lc[0], { tool: "Claude Code", remaining: 500, unit: "credits", resetAt: null, stale: false, neverExpires: true });
});

test("ledgerCreditsAtRisk: a non-rollover entry stays out of the pool read", () => {
  const rows = [{ key: "Anthropic·Claude Code", tools: ["Claude Code"], plan: "Claude Code", provider: "Anthropic" }];
  const ledger = { "Anthropic·Claude Code": [{ id: "e1", add: "credits", qty: 500, rollover: false }] };
  assert.deepEqual(ledgerCreditsAtRisk(ledger, rows, []), []);
});

test("ledgerCreditsAtRisk: money entries never count as a credit pool, even with rollover set", () => {
  const rows = [{ key: "Anthropic·Claude Code", tools: ["Claude Code"], plan: "Claude Code", provider: "Anthropic" }];
  const ledger = { "Anthropic·Claude Code": [{ id: "e1", add: "money", qty: null, paidUSD: 80, rollover: true }] };
  assert.deepEqual(ledgerCreditsAtRisk(ledger, rows, []), []);
});

test("ledgerCreditsAtRisk: skips a tool already covered by a live DB pool", () => {
  const rows = [{ key: "Opus·Max plan", tools: ["Agent Opus"], plan: "Max plan", provider: "Opus" }];
  const ledger = { "Opus·Max plan": [{ id: "e1", add: "credits", qty: 500, rollover: true }] };
  assert.deepEqual(ledgerCreditsAtRisk(ledger, rows, ["Agent Opus"]), []);
});

test("ledgerCreditsAtRisk: rollover credits and tokens on the same row surface as separate pools", () => {
  // The Google row keys on its subscription id since TT-058; the ledger key
  // is whatever the row's key is, and the entries follow it.
  const rows = [{ key: "subscription:s-google", tools: ["Google Flow"], plan: "Google AI Pro", provider: "Google" }];
  const ledger = { "subscription:s-google": [
    { id: "e1", add: "credits", qty: 100, rollover: true },
    { id: "e2", add: "tokens", qty: 2000, rollover: true },
  ] };
  const lc = ledgerCreditsAtRisk(ledger, rows, []);
  assert.equal(lc.length, 2);
  assert.equal(lc.find(x => x.unit === "credits").remaining, 100);
  assert.equal(lc.find(x => x.unit === "tokens").remaining, 2000);
});

// ---- 5h-first status + cockpit grouping + activity aggregation (redesign) ----
import { gaugeGroups, activityBySubscription, tokenUsageBySubscription, toolForSlug, engagementByTool } from "../src/derive.js";

test("status keys on the current 5-hour block, weekly stays the bottleneck chip", () => {
  // the ChatGPT case that read 'conserve': 5h 88% left, weekly 30% left
  const r = toolRollup("Codex", [
    B({ label: "5-hour window", used_percent: 12, pct_window_elapsed: 30, seconds_left: 12600 }),
    B({ label: "weekly cap",    used_percent: 70, pct_window_elapsed: 49, seconds_left: 300000 }),
  ]);
  assert.equal(r.status, "ready");          // 88% of the block you're IN
  assert.equal(r.effective, 30);            // bottleneck still the weekly
  assert.equal(r.bottleneck, "weekly cap"); // ...and still named
});

test("no live 5h window -> status falls back to the bottleneck", () => {
  const r = toolRollup("Codex", [
    B({ label: "5-hour window", used_percent: null, is_stale: true }),
    B({ label: "weekly cap", used_percent: 70, pct_window_elapsed: 49, seconds_left: 300000 }),
  ]);
  assert.equal(r.status, "conserve"); // 30% left weekly drives it
});

test("gaugeGroups: windowless credit pools keep their own cockpit cards", () => {
  const rollups = [
    toolRollup("Gemini", [
      B({ label: "5-hour window", used_percent: 1, pct_window_elapsed: 20, seconds_left: 14000, provider: "Google", plan: "AI Pro" }),
      B({ label: "weekly cap", used_percent: 5, provider: "Google", plan: "AI Pro" }),
    ]),
    toolRollup("Google Flow", [
      B({ label: "monthly credits", reset_kind: "fixed", unit: "credits", remaining: 825, allotment: 1000, provider: "Google", plan: "AI Pro" }),
    ]),
    toolRollup("Agent Opus", [
      B({ label: "free credits", reset_kind: "none", unit: "credits", remaining: 60, allotment: 60, provider: null, plan: "Free" }),
    ]),
  ];
  const gs = gaugeGroups(rollups);
  const names = gs.map((g) => g.tool);
  assert.ok(names.includes("Google Flow"), "Flow has its own credit card");
  assert.deepEqual(gs.find((g) => g.tool === "Gemini").attached, []);
  assert.ok(names.includes("Agent Opus"), "a pool with no sibling keeps its gauge");
});

test("toolRollup: Agent Opus recurring credits are a fixed monthly pool", () => {
  const r = toolRollup("Agent Opus", [
    B({
      label: "recurring credits",
      reset_kind: "fixed",
      unit: "credits",
      remaining: 1410,
      allotment: 1500,
      reset_at: "2026-08-06T00:00:00Z",
      provider: "Opus",
      plan: "Max plan",
    }),
  ]);
  assert.equal(r.status, "limited");
  assert.equal(r.monthly.remaining, 1410);
  assert.equal(Math.round(r.effective), 94);
});

test("activityBySubscription: codex rolls into the ChatGPT subscription; daily bars line up", () => {
  const rollups = [
    { tool: "Codex", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [] },
    { tool: "ChatGPT", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] },
  ];
  const now = Date.parse("2026-07-03T20:00:00");
  const rows = [
    { tool_slug: "codex", day: "2026-07-03", sessions: 3, turns: 6, active_minutes: 37, projects: 2 },
    { tool_slug: "codex", day: "2026-07-01", sessions: 10, turns: 12, active_minutes: 137, projects: 5 },
    { tool_slug: "claude-code", day: "2026-07-03", sessions: 17, turns: 2941, active_minutes: 548, projects: 19 },
    { tool_slug: "gemini-app", day: "2026-07-03", sessions: 1, turns: 2, active_minutes: 5, projects: 1 }, // no Gemini rollup -> dropped
  ];
  const by = activityBySubscription(rows, rollups, now, { days: 7 });
  const plus = by["OpenAI·ChatGPT Plus"];
  assert.equal(plus.totals.activeDays, 2);
  assert.equal(plus.totals.minutes, 174);
  assert.equal(plus.days.at(-1).minutes, 37);       // today is the last bar
  assert.equal(plus.days.at(-3).minutes, 137);      // Jul 1 two bars back
  assert.equal(by["Anthropic·Max"].totals.turns, 2941);
  assert.equal(toolForSlug("codex", rollups).tool, "ChatGPT");
  assert.equal(by["Google·—"], undefined);
});

test("engagementByTool: nowMs bounds the count to 30 calendar days", () => {
  // The counterpart to the activityBySubscription regression. This function
  // feeds subscriptionVerdict, which printed "You lean on it — 31 of the last
  // 30 days" long after the bars had been fixed, because it was a separate copy.
  const rollups = [{ tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] }];
  const now = Date.parse("2026-08-13T18:00:00Z");
  const day = (back) => {
    const d = new Date(now - back * 86_400_000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const rows = [];
  for (let i = 34; i >= 0; i--) rows.push({ tool_slug: "claude-code", day: day(i), turns: 5, active_minutes: 60 });
  assert.equal(engagementByTool(rows, rollups, now, { days: 30 })["Claude Code"].activeDays, 30);
  // and the shared window definition agrees with itself
  assert.equal(derive.windowDays(now, 30).length, 30);
  assert.equal(derive.windowDays(now, 30).at(-1), day(0));
  assert.equal(derive.windowDays(now, 30)[0], day(29));
});

test("activityBySubscription: a 30-day window cannot total 31 days, and ignores future rows", () => {
  // Regression. The Value tab read "a daily driver — 31 of the last 30 days".
  // The totals used to accumulate over EVERY row handed in, trusting the query
  // to have windowed them — but the query asks `day >= today - 30`, which spans
  // 31 calendar days once today is included. ac76 fixed the same class of bug in
  // dollarPerActiveDay, which is only the fallback; this function is what feeds
  // the row whenever the activity feed is live, so the symptom survived it.
  const rollups = [{ tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] }];
  const now = Date.parse("2026-08-13T18:00:00Z");
  const day = (back) => {
    const d = new Date(now - back * 86_400_000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const rows = [];
  for (let i = 34; i >= 0; i--) rows.push({ tool_slug: "claude-code", day: day(i), sessions: 1, turns: 5, active_minutes: 60, projects: 2 });
  rows.push({ tool_slug: "claude-code", day: day(-7), sessions: 1, turns: 5, active_minutes: 60, projects: 2 }); // dated ahead of today
  const by = activityBySubscription(rows, rollups, now, { days: 30 });
  const sub = by["Anthropic·Max"];
  assert.equal(rows.length, 36);                 // deliberately wider than the window
  assert.equal(sub.totals.activeDays, 30);       // never 31
  assert.equal(sub.totals.minutes, 30 * 60);     // hours are windowed too, not just the day count
  assert.equal(sub.days.length, 30);
  assert.ok(sub.days.every((d) => d.minutes === 60));
});

test("tokenUsageBySubscription: daily rows total in-window; snapshots stay separate", () => {
  const rollups = [
    { tool: "Codex", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] },
  ];
  const now = Date.parse("2026-07-07T20:00:00");
  const rows = [
    { tool_slug: "codex", day: "2026-07-07", granularity: "day", total_tokens: 59_100_000 },
    { tool_slug: "codex", day: "2026-06-08", granularity: "day", total_tokens: 2_600_000 },
    { tool_slug: "codex", day: "2026-06-07", granularity: "day", total_tokens: 7_900_000 }, // outside 30d window
    { tool_slug: "claude-code", day: "2026-07-07", granularity: "overview", input_tokens: 21_469_700, output_tokens: 73_059_900, total_tokens: 94_529_600 },
    { tool_slug: "claude-code", day: "2026-07-07", granularity: "model_snapshot", model: "Opus 4.8", input_tokens: 11_000_000, output_tokens: 47_900_000, total_tokens: 58_900_000 },
  ];
  const by = tokenUsageBySubscription(rows, rollups, now, { days: 30 });
  const plus = by["OpenAI·ChatGPT Plus"];
  assert.equal(plus.totals.tokens30, 61_700_000);
  assert.equal(plus.totals.tokenDays, 2);
  assert.equal(plus.days.at(-1).tokens, 59_100_000);
  assert.equal(plus.days.at(0).tokens, 2_600_000);
  const claude = by["Anthropic·Max"].totals;
  assert.equal(claude.overviewTokens, 94_529_600);
  assert.equal(claude.inputTokens, 21_469_700);
  assert.equal(claude.outputTokens, 73_059_900);
  assert.equal(claude.modelRows[0].model, "Opus 4.8");
});

test("tokenUsageBySubscription: an automatic day row replaces a manual one for the same tool and day", () => {
  const rollups = [{ tool: "Codex", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [] }];
  const now = Date.parse("2026-09-19T12:00:00");
  const rows = [
    { tool_slug: "codex", day: "2026-09-18", granularity: "day", total_tokens: 40_000_000, source: "manual_codex_hover" },
    { tool_slug: "codex", day: "2026-09-18", granularity: "day", total_tokens: 52_000_000, source: "codex_rollout" },
    { tool_slug: "codex", day: "2026-09-17", granularity: "day", total_tokens: 9_000_000, source: "manual_codex_hover" },
  ];
  const plus = tokenUsageBySubscription(rows, rollups, now, { days: 30 })["OpenAI·ChatGPT Plus"];
  assert.equal(plus.totals.tokens30, 61_000_000);
  assert.equal(plus.totals.tokenDays, 2);
  assert.equal(plus.days.at(-2).tokens, 52_000_000);
});

test("engagementByTool: per-tool active-day counts, unmapped slugs dropped, missing tool = 0", () => {
  const rollups = [
    { tool: "Codex", provider: "OpenAI", plan: "ChatGPT Plus", buckets: [] },
    { tool: "Claude Code", provider: "Anthropic", plan: "Max", buckets: [] },
  ];
  const rows = [
    { tool_slug: "codex", day: "2026-07-03", turns: 6, active_minutes: 37 },
    { tool_slug: "codex", day: "2026-07-01", turns: 12, active_minutes: 137 },
    { tool_slug: "codex", day: "2026-07-02", turns: 0, active_minutes: 0 }, // logged-but-idle day, not active
    { tool_slug: "claude-code", day: "2026-07-03", turns: 2941, active_minutes: 548 },
    { tool_slug: "gemini-app", day: "2026-07-03", turns: 2, active_minutes: 5 }, // no Gemini rollup here -> dropped
  ];
  const eng = engagementByTool(rows, rollups);
  assert.equal(eng["ChatGPT"].activeDays, 2);
  assert.equal(eng["Claude Code"].activeDays, 1);
  assert.equal(eng["Gemini"], undefined);          // caller treats a missing key as 0 activeDays
  assert.deepEqual(engagementByTool([], rollups), {});
  assert.deepEqual(engagementByTool(null, rollups), {});
});

test("ultraLayoutModel: saved paid active gauges fill one row in order", () => {
  assert.equal(typeof derive.ultraLayoutModel, "function");
  const gauge = (tool) => toolRollup(tool, [
    B({ tool_name: tool, label: "5-hour window", used_percent: 20, provider: tool, plan: "Pro" }),
    B({ tool_name: tool, label: "weekly cap", used_percent: 30, provider: tool, plan: "Pro" }),
  ]);
  const rollups = [gauge("Claude Code"), gauge("ChatGPT"), gauge("Gemini"), gauge("Inactive"), gauge("Free")];
  const model = derive.ultraLayoutModel(rollups, {
    gaugeOrder: ["Gemini", "Claude Code", "ChatGPT", "Inactive", "Free"],
    activeTools: { "Claude Code": true, ChatGPT: true, Gemini: true, Inactive: false, Free: true },
    paidTools: { "Claude Code": true, ChatGPT: true, Gemini: true, Inactive: true, Free: false },
    densityRows: 1,
  });
  assert.equal(model.capacity, 3);
  assert.deepEqual(model.gauges.map((g) => g.tool), ["Gemini", "Claude Code", "ChatGPT"]);
});

test("ultraLayoutModel: two-row boundary raises capacity without changing selection rules", () => {
  assert.equal(typeof derive.ultraLayoutModel, "function");
  const rollups = Array.from({ length: 7 }, (_, i) => toolRollup(`Tool ${i + 1}`, [
    B({ label: "weekly cap", used_percent: i, provider: "Paid", plan: "Pro" }),
  ]));
  const model = derive.ultraLayoutModel(rollups, { densityRows: 2 });
  assert.equal(model.capacity, 6);
  assert.equal(model.gauges.length, 6);
});

// A percent-window tool of the shape Claude Code / ChatGPT / Gemini have always
// had: two named window slots. `fed: false` means NEVER MEASURED — no reading
// has ever landed — which is the population TT-064 is about to create in bulk.
const windowTool = (tool, { fed = true } = {}) => toolRollup(tool, [
  B({ label: "5-hour window", unit: "percent", allotment: 100, provider: tool, plan: "Pro",
      used_percent: fed ? 20 : null, pct_window_elapsed: fed ? 40 : null, is_stale: !fed }),
  B({ label: "weekly cap", unit: "percent", allotment: 100, provider: tool, plan: "Pro",
      used_percent: fed ? 30 : null, pct_window_elapsed: fed ? 50 : null, is_stale: !fed }),
]);

// A credit grant with a stated ceiling and a reset date. These live on the
// credit rail as bare numbers: a balance is not a fraction of a window. TT-072
// briefly made them dials, which is what this fixture's tests now pin against.
const creditGrant = (tool, via, confidence = "manual") => toolRollup(tool, [B({
  label: "monthly credits",
  reset_kind: "fixed",
  unit: "credits",
  remaining: 800,
  allotment: 1000,
  used_percent: 20,
  pct_window_elapsed: 50,
  reset_at: "2026-08-31T05:00:00Z",
  via,
  confidence,
})]);
// The same shape in a unit that IS a share of a window, so a test about stage
// mechanics (ordering, capacity, focus panels) can put a non-catalog tool on the
// stage without depending on the balance-unit rule it is not testing.
const windowGrant = (tool, via = "manual", confidence = "manual") => toolRollup(tool, [B({
  label: "monthly minutes",
  reset_kind: "fixed",
  unit: "minutes",
  remaining: 800,
  allotment: 1000,
  used_percent: 20,
  pct_window_elapsed: 50,
  reset_at: "2026-08-31T05:00:00Z",
  via,
  confidence,
})]);
// $40 of cash with no ceiling: a number, never a fraction. The rail's real job.
const cashWallet = () => toolRollup("Claude API", [B({
  label: "prepaid balance",
  reset_kind: "none",
  unit: "usd",
  remaining: 40,
})]);

test("ultraLayoutModel: a credit grant with an allotment and a reset is a RAIL entry, not a gauge", () => {
  // Agent Opus, HeyGen and Google Flow belong on the credit rail. TT-072 briefly
  // promoted them, and the live board showed why that fails: a carried-forward
  // balance is not a fraction of one period's grant, so Agent Opus drew 1579 of
  // 1500 and Google Flow 1050 of 1000, both clamping to "100% left · 0% used".
  const model = derive.ultraLayoutModel([
    creditGrant("Google Flow", "extension", "scraped"),
    creditGrant("Agent Opus", "manual"),
    creditGrant("HeyGen", "api", "measured"),
    cashWallet(),
  ], { densityRows: 2, creditOrder: ["Agent Opus", "HeyGen", "Google Flow"] });
  assert.deepEqual(model.gauges.map((g) => g.tool), [], "no balance draws a ring");
  // Every one of them is still on screen — this is the partition's guarantee.
  assert.deepEqual(model.credits.map((c) => c.tool),
    ["Agent Opus", "HeyGen", "Google Flow", "Claude API"]);
  assert.ok(model.credits.every((c) => c.isBalance), "all four are balances");
  // The cash wallet has no allotment, so no ring could be drawn for it even if
  // the unit rule allowed one — and it is exactly what the rail is for.
  assert.equal(model.credits.find((c) => c.tool === "Claude API").isBalance, true);
});

test("ultraLayoutModel: rail entries still mark which feeds refresh themselves", () => {
  // Kept verbatim from the pre-TT-072 rail test — the automatic-feed flag is
  // unchanged, it just now describes whatever is left on the rail. Sean's saved
  // gauge order fills all three slots with percent dials, so the promoted grants
  // overflow the stage and keep their numbers on the rail.
  const model = derive.ultraLayoutModel([
    windowTool("Claude Code"), windowTool("ChatGPT"), windowTool("Gemini"),
    creditGrant("Google Flow", "extension", "scraped"),
    creditGrant("Agent Opus", "manual"),
    creditGrant("HeyGen", "api", "measured"),
  ], { densityRows: 1, gaugeOrder: ["Claude Code", "ChatGPT", "Gemini"], creditOrder: ["Agent Opus", "HeyGen", "Google Flow"] });
  assert.deepEqual(model.gauges.map((g) => g.tool), ["Claude Code", "ChatGPT", "Gemini"]);
  assert.deepEqual(model.credits.map((c) => c.tool), ["Agent Opus", "HeyGen", "Google Flow"]);
  assert.equal(model.credits.find((c) => c.tool === "Agent Opus").autoRefreshed, false);
  assert.equal(model.credits.find((c) => c.tool === "HeyGen").autoRefreshed, true);
  assert.equal(model.credits.find((c) => c.tool === "Google Flow").autoRefreshed, true);
});

test("ultraStatusGlyph: stale gauges retain a visible focus trigger", () => {
  assert.equal(derive.ultraStatusGlyph("healthy"), "✓");
  assert.equal(derive.ultraStatusGlyph("behind"), "⚡︎");
  assert.equal(derive.ultraStatusGlyph("stale"), "○");
  assert.equal(derive.ultraStatusGlyph("unknown-state"), "○");
});

test("ultraFocusDetailModel: bars every window the dial draws, and restores effective true cost per hour", () => {
  assert.equal(typeof derive.ultraFocusDetailModel, "function");
  const gauge = {
    five: B({ label: "5-hour window", used_percent: 10 }),
    week: B({ label: "weekly cap", used_percent: 6 }),
    weekFable: B({ label: "Fable weekly cap", used_percent: 20 }),
  };
  const row = {
    cost: 200,
    hours: 164,
    days30: 31,
    convos: 220,
    projects: 22,
    tokenUsage: { overviewTokens: 94_500_000 },
    bars: [{ day: "2026-07-30", minutes: 120, sessions: 4 }],
  };
  const entries = [{ add: "money", paidUSD: 426.4, date: "2026-07-25", rollover: true }];
  const model = derive.ultraFocusDetailModel(gauge, row, entries, Date.parse("2026-07-31T12:00:00Z"));
  assert.deepEqual(model.windows.map((window) => window.name), ["5-hour", "week", "fable"]);
  assert.deepEqual(model.windows.map((window) => window.segments), [5, 7, 7]);
  assert.equal(model.output.trueCostPerHour, 3.82);
  assert.equal(model.output.trueCostPerActiveDay, 20.21);
  assert.deepEqual(model.output.cash, { base: 200, extra: 426.4, total: 626.4 });
  assert.equal(model.output.tokenSnapshot, 94_500_000);
});

test("ultraFocusDetailModel: a usd overflow wallet's burn is the true-cost extra, not its purchase (TT-078)", () => {
  const wallet = B({ label: "usage credits", unit: "usd", bucket_id: "wallet-1" });
  const gauge = {
    five: B({ label: "5-hour window", used_percent: 10 }),
    week: B({ label: "weekly cap", used_percent: 6 }),
    buckets: [wallet],
  };
  const row = { cost: 200, hours: 100, days30: 20, bars: [{ day: "2026-08-30", minutes: 60, sessions: 1 }] };
  const entries = derive.walletAwareCashEntries({
    buckets: gauge.buckets,
    ledgerEntries: [{ add: "money", paidUSD: 426.4, date: "2026-08-20", rollover: true }],
    grants: [
      { bucket_id: "wallet-1", origin: "purchase", amount: 250, cost: 213.2, granted_on: "2026-08-20" },
      { bucket_id: "wallet-1", origin: "purchase", amount: 250, cost: 213.2, granted_on: "2026-08-21" },
    ],
    burn: [{ bucket_id: "wallet-1", day: "2026-08-27", units_burned: 23.74 }],
  });
  const model = derive.ultraFocusDetailModel(gauge, row, entries, Date.parse("2026-09-02T12:00:00Z"));
  assert.deepEqual(model.output.cash, { base: 200, extra: 20.25, total: 220.25 });
  assert.equal(model.output.trueCostPerHour, 2.2);
});

test("ultraFocusDetailModel: a tool with no Fable pool gets no third bar", () => {
  // Only Claude reports a second weekly pool. Everyone else must fall back to
  // two bars rather than render an empty one.
  const model = derive.ultraFocusDetailModel(
    { five: B({ label: "5-hour window", used_percent: 10 }), week: B({ label: "weekly cap", used_percent: 6 }) },
    null, [], Date.parse("2026-07-31T12:00:00Z"),
  );
  assert.deepEqual(model.windows.map((window) => window.name), ["5-hour", "week"]);
});

test("ultraFocusDetailModel: omits the 30-day section when there is no output", () => {
  assert.equal(typeof derive.ultraFocusDetailModel, "function");
  const model = derive.ultraFocusDetailModel(
    { five: B(), week: B() },
    { cost: 20, hours: 0, convos: 0, projects: 0, bars: Array.from({ length: 30 }, () => ({ minutes: 0 })) },
    [],
    Date.parse("2026-07-31T12:00:00Z"),
  );
  assert.equal(model.output, null);
});

// ============================================================================
// TT-072 — credit balances draw rings, and nothing falls off the screen
// ============================================================================

import { LOGOS } from "../vendor/logos/manifest.mjs";

// The predicate exactly as it shipped before TT-072 (derive.js:1188-1192).
// Kept here, not imported, so the regression tests below can prove the new one
// is a SUPERSET on the thing that matters: a tool that has never been fed.
const OLD_GAUGE_CAPABLE = (r) => {
  if (!r || r.status === "wallet" || r.status === "limited") return false;
  if (r.five || r.week || r.weekFable) return true;
  return (r.buckets || []).some((b) => b.reset_kind !== "none"
    && b.unit !== "credits" && b.unit !== "tokens" && b.unit !== "usd");
};

// TT-071's prepaid branch: a balance that never resets, with the typed number
// written as BOTH the allotment and the opening reading. A ring, but no clock.
const prepaidPool = (tool, { allotment = 5000, remaining = 5000 } = {}) => toolRollup(tool, [B({
  label: "prepaid credits", kind: "prepaid_balance", reset_kind: "none",
  unit: "credits", intent: "conserve", allotment, remaining,
})]);

// ---- 1. the never-fed regression: metadata, never readings ----

test("gaugeCapable: a NEVER-FED tool stays on the stage — old predicate and new agree", () => {
  // The trap a bands-based predicate falls into: with no readings, headroom()
  // and lastHeadroom() are BOTH null, so a predicate written as "does this draw
  // a band today" silently deletes every un-fed tool from the stage — the exact
  // population TT-064 creates. The new predicate reads limit_buckets metadata
  // (allotment, unit, reset_kind) and never asks whether a reading exists.
  const fresh = windowTool("ChatGPT", { fed: false });
  for (const b of fresh.buckets) {
    assert.equal(derive.headroom(b), null, "fixture must genuinely have no reading");
    assert.equal(derive.lastHeadroom(b), null, "fixture must genuinely have no reading");
  }
  assert.equal(OLD_GAUGE_CAPABLE(fresh), true);
  assert.equal(derive.gaugeCapable(fresh), true, "a never-fed tool must not vanish from the stage");

  // ... and it must survive the whole layout, not just the predicate.
  const model = derive.ultraLayoutModel([fresh], {});
  assert.deepEqual(model.gauges.map((g) => g.tool), ["ChatGPT"]);
});

test("gaugeCapable: a never-fed CUSTOM tool denominated in credits is a RAIL number", () => {
  // A TT-071 custom tool matches none of the 5-hour / week / fable label slots,
  // so it can only qualify on its bucket metadata — and a credit balance does
  // not qualify. TT-072 put this population on the stage; it belongs on the rail
  // with every other balance, which is where it sat before and sits again.
  const fresh = toolRollup("Freepik", [B({
    label: "monthly credits", reset_kind: "fixed", unit: "credits",
    allotment: 5000, remaining: null, used_percent: null, is_stale: true,
  })]);
  assert.equal(derive.headroom(fresh.buckets[0]), null);
  assert.equal(derive.gaugeCapable(fresh), false);
  assert.equal(OLD_GAUGE_CAPABLE(fresh), false, "the restored predicate agrees with the pre-TT-072 one");

  // ... and it is on the rail, not nowhere. This is the guarantee that matters:
  // narrowing the predicate moves a number between surfaces, never off-screen.
  const model = derive.ultraLayoutModel([fresh], {});
  assert.deepEqual(model.gauges.map((g) => g.tool), []);
  assert.deepEqual(model.credits.map((e) => e.tool), ["Freepik"]);
});

// ---- 2. the predicate itself: a WINDOW's fraction, never a spendable balance ----

test("gaugeCapable: the unit blocklist is a rule — credits, usd and tokens go to the rail", () => {
  // The three balance units never draw. `minutes` and `messages` are shares of a
  // window and always did draw, including before TT-072 — the asymmetry that
  // ticket read as proof the blocklist was an artifact is just the difference
  // between spending a balance and consuming a window.
  for (const unit of ["credits", "usd", "tokens"]) {
    const r = toolRollup(`Tool ${unit}`, [B({
      label: "monthly grant", reset_kind: "fixed", unit, allotment: 1000, remaining: 400,
    })]);
    assert.equal(derive.gaugeCapable(r), false, `${unit} is a balance: rail, not ring`);
    assert.equal(OLD_GAUGE_CAPABLE(r), false, `${unit} did not draw before TT-072 either`);
    assert.deepEqual(derive.ultraLayoutModel([r], {}).credits.map((e) => e.tool), [`Tool ${unit}`],
      `${unit} must still be on the rail`);
  }
  for (const unit of ["minutes", "messages"]) {
    const r = toolRollup(`Tool ${unit}`, [B({
      label: "monthly grant", reset_kind: "fixed", unit, allotment: 1000, remaining: 400,
    })]);
    assert.equal(derive.gaugeCapable(r), true, `${unit} with an allotment and a reset must draw`);
    assert.equal(OLD_GAUGE_CAPABLE(r), true, `${unit} drew before TT-072 too`);
  }
});

test("gaugeCapable: no denominator, or no clock, means no ring", () => {
  // A balance with no stated ceiling is a NUMBER, not a fraction. Inventing a
  // denominator is what migration 41's header refuses to do, and so does this.
  const noCeiling = toolRollup("HeyGen", [B({
    label: "rollover credits", reset_kind: "none", unit: "credits", remaining: 1119,
  })]);
  assert.equal(derive.gaugeCapable(noCeiling), false);
  // A prepaid CREDIT pool has a ceiling and no window — and is still a balance,
  // so it earns no pool ring either. It prints as a bare number on the rail.
  assert.equal(derive.gaugeCapable(prepaidPool("Freepik")), false);
  assert.equal(derive.isPoolGauge(prepaidPool("Freepik").buckets[0]), false);
  assert.deepEqual(derive.ultraLayoutModel([prepaidPool("Freepik")], {}).credits.map((e) => e.tool),
    ["Freepik"], "a prepaid credit pool is a rail number");
  // A non-balance pool — media minutes with a stated ceiling and no reset — is
  // still a fraction with no clock, and still draws its pool ring.
  const minutesPool = toolRollup("Descript", [B({
    label: "transcription minutes", kind: "prepaid_balance", reset_kind: "none",
    unit: "minutes", allotment: 600, remaining: 450,
  })]);
  assert.equal(derive.isPoolGauge(minutesPool.buckets[0]), true);
  // `percent` is its own denominator — Gemini's percent buckets carry
  // allotment null in the live store and have always drawn.
  const gemini = toolRollup("Gemini", [B({ label: "usage window", unit: "percent", used_percent: 0 })]);
  assert.equal(derive.hasDenominator(gemini.buckets[0]), true);
  assert.equal(derive.gaugeCapable(gemini), true);
  assert.equal(derive.hasDenominator(B({ unit: "credits", allotment: 0 })), false, "a zero ceiling is not a ceiling");
});

test("gaugeCapable: the restored predicate and the pre-TT-072 one agree, unit by unit", () => {
  // The revert's whole claim, stated as an equivalence rather than case by case.
  for (const unit of ["credits", "usd", "tokens", "minutes", "messages", "percent", "requests"]) {
    for (const reset_kind of ["fixed", "rolling", "none"]) {
      const r = toolRollup(`T·${unit}·${reset_kind}`, [B({
        label: "grant", reset_kind, unit, allotment: 1000, remaining: 400,
      })]);
      assert.equal(derive.gaugeCapable(r), OLD_GAUGE_CAPABLE(r),
        `${unit} / ${reset_kind}: restored predicate must match the pre-TT-072 rule`);
    }
  }
});

// ---- 3. the partition: exactly one home per bucket, nothing dropped ----

const partitionOf = (model) => {
  const owned = [];
  for (const g of model.gauges) owned.push(...derive.gaugeBuckets(g));
  return { owned, pools: model.pools.map((p) => p.bucket), credits: model.credits.map((c) => c.bucket) };
};

test("ultraLayoutModel: every bucket lands in EXACTLY ONE of gauges / pools / credits", () => {
  const rollups = [
    windowTool("Claude Code"),
    windowTool("ChatGPT"),
    windowTool("Gemini"),
    creditGrant("Google Flow", "extension", "scraped"),
    prepaidPool("Freepik"),
    toolRollup("HeyGen", [
      B({ label: "monthly credits", reset_kind: "fixed", unit: "credits", allotment: 587, remaining: 587 }),
      B({ label: "rollover credits", reset_kind: "none", unit: "credits", remaining: 1119 }),
    ]),
    cashWallet(),
  ];
  const all = rollups.flatMap((r) => r.buckets);
  for (const rows of [1, 2]) {
    const model = derive.ultraLayoutModel(rollups, { densityRows: rows, gaugeOrder: ["Claude Code", "ChatGPT", "Gemini"] });
    const { owned, pools, credits } = partitionOf(model);
    const seen = [...owned, ...pools, ...credits];
    // no bucket in two arrays
    assert.equal(new Set(seen).size, seen.length, `rows=${rows}: a bucket appears twice`);
    // and no bucket dropped: the three arrays cover every bucket there is
    assert.equal(seen.length, all.length, `rows=${rows}: ${all.length - seen.length} bucket(s) drawn nowhere`);
    for (const b of all) assert.ok(seen.includes(b), `rows=${rows}: ${b.label} fell off the screen`);
  }
});

test("ultraLayoutModel: a tool that overflows the stage keeps its balance on the rail", () => {
  // The slice is what makes this reachable: widening the predicate must never
  // take a number OFF the screen, only move it between surfaces.
  const rollups = [
    windowTool("Claude Code"), windowTool("ChatGPT"), windowTool("Gemini"),
    creditGrant("Agent Opus", "manual"),
  ];
  const model = derive.ultraLayoutModel(rollups, { densityRows: 1, gaugeOrder: ["Claude Code", "ChatGPT", "Gemini"] });
  assert.equal(model.gauges.length, 3);
  assert.equal(model.gauges.some((g) => g.tool === "Agent Opus"), false);
  const railed = model.credits.find((c) => c.tool === "Agent Opus");
  assert.ok(railed, "an overflowed tool must land on the rail, not vanish");
  assert.equal(railed.bucket.remaining, 800);
  assert.equal(railed.isBalance, true);
});

test("ultraLayoutModel: inactive tools contribute to no surface at all", () => {
  const model = derive.ultraLayoutModel([windowGrant("Agent Opus"), prepaidPool("Freepik")], {
    activeTools: { "Agent Opus": true, Freepik: false },
  });
  assert.deepEqual(model.pools.map((p) => p.tool), []);
  assert.deepEqual(model.credits.map((c) => c.tool), []);
  assert.deepEqual(model.gauges.map((g) => g.tool), ["Agent Opus"]);
});

// ---- 4. the pool partition ----

test("ultraLayoutModel: a prepaid CREDIT balance with a ceiling is a rail number, not a pool ring", () => {
  // A ceiling makes it arithmetically drawable, but it is still a balance, and a
  // balance is what the rail prints. TT-072 mounted a pool ring for this shape;
  // reverting the gauge promotion reverts that too, on the same rule.
  const model = derive.ultraLayoutModel([prepaidPool("Freepik", { allotment: 5000, remaining: 3200 })], {});
  assert.deepEqual(model.gauges.map((g) => g.tool), []);
  assert.deepEqual(model.pools.map((p) => p.tool), []);
  assert.deepEqual(model.credits.map((c) => c.key), ["Freepik·prepaid credits"]);
  assert.equal(model.credits[0].isBalance, true);
});

test("ultraLayoutModel: a non-balance pool — minutes with a ceiling and no clock — still draws its ring", () => {
  // The pool ring is not deleted, only denied to balances. Media minutes are a
  // share of a window's worth of work, and drew before TT-072 as they do now.
  const minutesPool = toolRollup("Descript", [B({
    label: "transcription minutes", kind: "prepaid_balance", reset_kind: "none",
    unit: "minutes", allotment: 5000, remaining: 3200,
  })]);
  const model = derive.ultraLayoutModel([minutesPool], {});
  assert.deepEqual(model.gauges.map((g) => g.tool), []);
  assert.deepEqual(model.credits.map((c) => c.tool), []);
  assert.deepEqual(model.pools.map((p) => p.tool), ["Descript"]);
  const pool = model.pools[0];
  assert.equal(pool.key, "Descript·transcription minutes");
  assert.equal(pool.isBalance, false, "minutes is not a balance unit");
  // and it is genuinely drawable — a real fraction, no invented denominator
  const ring = derive.windowRingModel(pool.bucket);
  assert.equal(ring.availablePct, 64);
  assert.equal(ring.fillPct, 36);
  assert.equal(ring.elapsedPct, null, "a pool has no clock, so it has no elapsed marker");
  assert.equal(ring.pace, null, "a pool can never earn a pace verdict");
});

test("ultraLayoutModel: a prepaid balance with NO ceiling stays a rail number", () => {
  // HeyGen's rollover pool, live: reset_kind none, allotment null, 1119 credits.
  const model = derive.ultraLayoutModel([toolRollup("HeyGen", [
    B({ label: "rollover credits", reset_kind: "none", unit: "credits", remaining: 1119 }),
  ])], {});
  assert.deepEqual(model.pools.map((p) => p.tool), []);
  assert.deepEqual(model.credits.map((c) => c.key), ["HeyGen·rollover credits"]);
});

test("ultraLayoutModel: one tool can put two numbers on the rail, and they are labelled", () => {
  const model = derive.ultraLayoutModel([toolRollup("HeyGen", [
    B({ label: "monthly credits", reset_kind: "fixed", unit: "credits", remaining: 587 }),
    B({ label: "rollover credits", reset_kind: "none", unit: "credits", remaining: 1119 }),
  ]), cashWallet()], {});
  assert.deepEqual(model.credits.map((c) => c.key),
    ["Claude API·prepaid balance", "HeyGen·monthly credits", "HeyGen·rollover credits"]);
  assert.deepEqual(model.credits.map((c) => c.showLabel), [false, true, true]);
});

// ---- 5. ordering: a name no list knows ----

test("ultraLayoutModel: a custom tool's place on the stage is deterministic, not a coin flip", () => {
  // DEFAULT_ULTRA_GAUGE_ORDER is a list of catalog display names, and a TT-071
  // custom tool is in no list by construction. The rule: saved names first, in
  // saved order; everything else after them, alphabetically. Not source order —
  // bucket_status has no ORDER BY, so source order is not a stable input.
  const rollups = [
    windowGrant("Zeta Labs"),
    windowTool("Claude Code"),
    windowGrant("Freepik"),
    windowGrant("Acme Video"),
  ];
  const opts = { densityRows: 2, gaugeOrder: ["Claude Code"] };
  const order = derive.ultraLayoutModel(rollups, opts).gauges.map((g) => g.tool);
  assert.deepEqual(order, ["Claude Code", "Acme Video", "Freepik", "Zeta Labs"]);
  // same set, different arrival order -> byte-identical stage
  const shuffled = [rollups[3], rollups[1], rollups[0], rollups[2]];
  assert.deepEqual(derive.ultraLayoutModel(shuffled, opts).gauges.map((g) => g.tool), order);
  assert.deepEqual(derive.ultraLayoutModel([...rollups].reverse(), opts).gauges.map((g) => g.tool), order);
});

test("ultraLayoutModel: two rail entries from one tool cannot swap places between loads", () => {
  const heygen = () => toolRollup("HeyGen", [
    B({ label: "rollover credits", reset_kind: "none", unit: "credits", remaining: 1119 }),
    B({ label: "monthly credits", reset_kind: "fixed", unit: "credits", remaining: 587 }),
  ]);
  const a = derive.ultraLayoutModel([heygen()], {}).credits.map((c) => c.key);
  const flipped = toolRollup("HeyGen", [...heygen().buckets].reverse());
  const b = derive.ultraLayoutModel([flipped], {}).credits.map((c) => c.key);
  assert.deepEqual(a, ["HeyGen·monthly credits", "HeyGen·rollover credits"]);
  assert.deepEqual(b, a);
});

test("DEFAULT_ULTRA_CREDIT_ORDER no longer names the tools this change promotes to dials", () => {
  // It used to read ["Agent Opus", "HeyGen", "Google Flow"] — exactly the three
  // tools that now draw rings whenever the stage has room. A constant that
  // describes the old world is a bug waiting to be believed.
  assert.deepEqual(derive.DEFAULT_ULTRA_CREDIT_ORDER, []);
  for (const promoted of ["Agent Opus", "HeyGen", "Google Flow"]) {
    assert.equal(derive.DEFAULT_ULTRA_CREDIT_ORDER.includes(promoted), false);
  }
  // the gauge default is untouched: those three names are still the stage's
  // opening arrangement until Sean saves one of his own
  assert.deepEqual(derive.DEFAULT_ULTRA_GAUGE_ORDER, ["Claude Code", "ChatGPT", "Gemini"]);
});

// ---- 6. brand coverage: the monogram fallback is reachable now ----

test("BRAND covers every tool the logo manifest knows, and greys only genuine unknowns", () => {
  // TT-071 makes the monogram fallback reachable for the first time since
  // TT-052 took logo coverage to 26/26. A catalog tool must never render in the
  // generic grey while a custom one does.
  for (const name of Object.keys(LOGOS)) {
    assert.equal(typeof derive.BRAND[name], "string", `no brand hue for ${name}`);
    assert.match(derive.BRAND[name], /^#[0-9A-F]{6}$/i, `${name} must be a hex hue`);
    assert.notEqual(derive.brandOf(name), "#8A8A84", `${name} must not fall through to the generic grey`);
  }
  // ... and the generic fallback still applies to a name nothing knows
  assert.equal(derive.brandOf("Freepik"), "#8A8A84");
  assert.equal(derive.brandOf(undefined), "#8A8A84");
  // hasOwnProperty, not `in`: Object.prototype keys must not read as catalog tools
  assert.equal(derive.brandOf("constructor"), "#8A8A84");
  assert.equal(derive.isCustomTool("constructor"), true);
  assert.equal(derive.isCustomTool("Claude Code"), false);
  assert.equal(derive.isCustomTool("Cursor"), false);
  assert.equal(derive.isCustomTool("Freepik"), true);
});

// ---- 7. the focus panel of a promoted dial ----

test("ultraFocusDetailModel: a credit bucket contributes NO bar — it is not on this surface", () => {
  // Agent Opus's live shape, which TT-072 promoted to a dial: 1579 remaining
  // against a 1500 ceiling. It draws no ring, so it opens no focus panel, so it
  // owns no bar. The extra-bars filter and the stage predicate must agree —
  // disagreement between them is what produced the blank 440px dial.
  const gauge = toolRollup("Agent Opus", [B({
    label: "recurring credits", reset_kind: "fixed", unit: "credits",
    allotment: 1500, remaining: 1579, used_percent: 0,
    pct_window_elapsed: 67.6, seconds_left: 840000, reset_interval: "1 mon",
  })]);
  assert.equal(derive.gaugeCapable(gauge), false);
  const model = derive.ultraFocusDetailModel(gauge, null, [], Date.parse("2026-08-26T12:00:00Z"));
  assert.deepEqual(model.windows.map((w) => w.name), []);
});

test("ultraFocusDetailModel: a non-balance pool gets a bar, drawn as one continuous band", () => {
  const gauge = toolRollup("Descript", [B({
    label: "transcription minutes", kind: "prepaid_balance", reset_kind: "none",
    unit: "minutes", allotment: 5000, remaining: 3200,
  })]);
  const model = derive.ultraFocusDetailModel(gauge, null, [], Date.parse("2026-08-26T12:00:00Z"));
  assert.deepEqual(model.windows.map((w) => w.name), ["transcription minutes"]);
  assert.deepEqual(model.windows.map((w) => w.segments), [1], "a pool has no sub-units to count");
});

test("ultraFocusDetailModel: the three named slots keep their names, order and segments", () => {
  // The promotion must not disturb the tools that already worked. Claude's own
  // buckets are the named three plus a usd wallet with no ceiling: the wallet
  // is not drawable, so it must not become a fourth bar.
  const gauge = toolRollup("Claude Code", [
    B({ label: "weekly cap · Fable", unit: "percent", used_percent: 53, pct_window_elapsed: 83 }),
    B({ label: "5-hour window", unit: "percent", used_percent: 17, pct_window_elapsed: 27 }),
    B({ label: "weekly cap", unit: "percent", used_percent: 50, pct_window_elapsed: 83 }),
    B({ label: "usage credits", reset_kind: "fixed", unit: "usd", remaining: 39.42 }),
  ]);
  const model = derive.ultraFocusDetailModel(gauge, null, [], Date.parse("2026-08-26T12:00:00Z"));
  assert.deepEqual(model.windows.map((w) => w.name), ["5-hour", "week", "fable"]);
  assert.deepEqual(model.windows.map((w) => w.segments), [5, 7, 7]);
});

test("windowSeconds / bucketSegments: declared interval wins, arithmetic is the fallback", () => {
  // bucket_status does not project reset_interval; the dashboard merges the
  // limit_buckets row on, so the declared value is usually there. Claude's
  // 5-hour window has NO live clock right now (reset_at and seconds_left null),
  // which is exactly why the declared interval has to come first.
  assert.equal(derive.windowSeconds(B({ reset_interval: "05:00:00" })), 18000);
  assert.equal(derive.windowSeconds(B({ reset_interval: "7 days" })), 604800);
  assert.equal(derive.windowSeconds(B({ reset_interval: "1 mon" })), 2592000);
  assert.equal(derive.windowSeconds(B({ reset_interval: { hours: 5 } })), 18000);
  assert.equal(derive.windowSeconds(B({ pct_window_elapsed: 50, seconds_left: 9000 })), 18000);
  assert.equal(derive.windowSeconds(B({ reset_kind: "none", reset_interval: "1 mon" })), null);
  assert.equal(derive.windowSeconds(B({})), null);
  assert.equal(derive.bucketSegments(B({ reset_interval: "05:00:00" })), 5);
  assert.equal(derive.bucketSegments(B({ reset_interval: "7 days" })), 7);
  assert.equal(derive.bucketSegments(B({ reset_interval: "1 mon" })), 4);
  assert.equal(derive.bucketSegments(B({ reset_kind: "none" })), 1);
});

// ---- 8. an honest remedy for a dial nothing can feed ----

test("staleAction: a custom tool is told the truth — the helper cannot feed it", () => {
  // bucket_slugs (20260701000037:32) INNER JOINs tool_catalog, so a custom
  // tool's buckets are invisible to the helper AND the extension. "run the
  // helper" sends the owner to do a thing that provably cannot work.
  const custom = toolRollup("Freepik", [B({
    label: "monthly credits", reset_kind: "fixed", unit: "credits",
    allotment: 5000, remaining: 1200, is_stale: true, via: "manual", confidence: "manual",
  })]);
  const action = derive.staleAction(custom);
  assert.equal(action.text, "enter its balance in Settings");
  assert.equal(action.url, null);
  assert.doesNotMatch(action.text, /helper/);
});

test("staleAction: catalog tools keep the remedy they had", () => {
  const gemini = toolRollup("Gemini", [B({ label: "weekly cap", used_percent: 50, is_stale: true })]);
  assert.deepEqual(derive.staleAction(gemini),
    { text: "visit gemini.google.com/usage", url: "https://gemini.google.com/usage" });
  const codex = toolRollup("Codex", [B({ via: "local_file", is_stale: true })]);
  assert.deepEqual(derive.staleAction(codex), { text: "hit refresh (runs the helper)", url: null });
  // a catalog tool with no deep link still points at the helper, unchanged
  assert.equal(derive.staleAction(toolRollup("Cursor", [B({ is_stale: true })])).text, "run the helper");
});

// ---- mergeBucketRows: the data boundary, and what a retired bucket means ----

test("mergeBucketRows: a RETIRED bucket reaches no surface at all", () => {
  // limit_buckets.is_active existed since migration 1 and nothing read it, so
  // retiring a bucket did nothing. Migration 45 retires HeyGen's emptied rollover
  // pool rather than deleting it (Bible #42), and this filter is what makes that
  // removal actually remove it. An inert filter here resurrects it silently.
  const bs = [
    { bucket_id: "live", tool_id: "t1", label: "credits", is_active: true },
    { bucket_id: "gone", tool_id: "t1", label: "rollover credits", is_active: true },
  ];
  const lb = [
    { id: "live", is_active: true, allotment: null },
    { id: "gone", is_active: false, allotment: null },   // the table's own flag
  ];
  const tools = [{ id: "t1", plan: "Creator annual", provider: "HeyGen", is_active: true }];
  const out = derive.mergeBucketRows(bs, lb, tools);
  assert.deepEqual(out.map((b) => b.bucket_id), ["live"]);
});

test("mergeBucketRows: limit_buckets wins over bucket_status on is_active", () => {
  // The view's copy can lag the table's. Merge order is what decides it, and
  // getting it backwards would make retirement a coin flip on which row is fresher.
  const out = derive.mergeBucketRows(
    [{ bucket_id: "b", tool_id: "t", is_active: true }],
    [{ id: "b", is_active: false }],
    [{ id: "t", is_active: true }]);
  assert.deepEqual(out, [], "the table is the authority");
});

test("mergeBucketRows: a live bucket keeps its meta, plan and provider", () => {
  const out = derive.mergeBucketRows(
    [{ bucket_id: "b", tool_id: "t", provider: "stale", remaining: 1706 }],
    [{ id: "b", allotment: null, reset_interval: null, is_active: true }],
    [{ id: "t", plan: "Creator annual", provider: "HeyGen", is_active: true }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].plan, "Creator annual");
  assert.equal(out[0].provider, "HeyGen", "the tool's provider overrides the view's");
  assert.equal(out[0].remaining, 1706);
  assert.equal(out[0].tool_active, true);
});

test("mergeBucketRows: a bucket with no meta row survives rather than vanishing", () => {
  // bucket_status can return a row whose limit_buckets row did not come back in
  // the same batch. Absent meta must not read as is_active false.
  const out = derive.mergeBucketRows(
    [{ bucket_id: "orphan", tool_id: "t" }], [], [{ id: "t", is_active: true }]);
  assert.deepEqual(out.map((b) => b.bucket_id), ["orphan"]);
});

test("mergeBucketRows: an inactive TOOL keeps its buckets, flagged", () => {
  // Tool-level activity is a different axis and is filtered downstream by
  // ultraLayoutModel's active(); dropping it here would hide it from Settings too.
  const out = derive.mergeBucketRows(
    [{ bucket_id: "b", tool_id: "t" }],
    [{ id: "b", is_active: true }],
    [{ id: "t", is_active: false }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].tool_active, false);
});

// ---- renewalMarks (TT-083): which subscriptions wear the renewal mark ----
import { renewalMarks } from "../src/derive.js";
const RV = (o) => ({ review_id: "r-fixed", status: "pending", is_due: true, is_overdue: false,
  days_until_renewal: 5, subscription_id: "s-1", label: "Claude Max 20x", primary_tool: "Claude Code", renewal_on: "2026-09-19", notified_at: null, ...o });

test("renewalMarks: null or empty queue gives empty maps", () => {
  assert.deepEqual(renewalMarks(null), { bySubscription: {}, byTool: {}, count: 0 });
  assert.deepEqual(renewalMarks([]), { bySubscription: {}, byTool: {}, count: 0 });
});

test("renewalMarks: pending + due marks; pending + not due and acknowledged do not", () => {
  const m = renewalMarks([RV({}), RV({ subscription_id: "s-2", is_due: false, primary_tool: "Gemini" }), RV({ subscription_id: "s-3", status: "acknowledged", is_overdue: true, primary_tool: "ChatGPT" })]);
  assert.equal(m.count, 1);
  assert.ok(m.bySubscription["s-1"]);
  assert.equal(m.byTool["Gemini"], undefined);
  assert.equal(m.byTool["ChatGPT"], undefined);
});

test("renewalMarks: t-7 and t-1 collapse to one entry, the more urgent wins", () => {
  const m = renewalMarks([RV({ review_id: "t7", days_until_renewal: 6 }), RV({ review_id: "t1", days_until_renewal: 1 })]);
  assert.equal(m.count, 1);
  assert.equal(m.bySubscription["s-1"].reviewId, "t1");
  const o = renewalMarks([RV({ review_id: "due", days_until_renewal: 1 }), RV({ review_id: "over", is_overdue: true, days_until_renewal: -3 })]);
  assert.equal(o.bySubscription["s-1"].reviewId, "over");
  assert.equal(o.bySubscription["s-1"].overdue, true);
});

test("renewalMarks: keyed by primary tool and by subscription; a null primary tool lands only in bySubscription", () => {
  const m = renewalMarks([RV({}), RV({ subscription_id: "s-9", primary_tool: null, label: "Orphan" })]);
  assert.equal(m.byTool["Claude Code"].subscriptionId, "s-1");
  assert.equal(m.bySubscription["s-9"].label, "Orphan");
  assert.equal(Object.keys(m.byTool).length, 1);
});

test("renewalMarks: notified_at and opened state never change the mark (Bible #46)", () => {
  const a = renewalMarks([RV({ notified_at: null })]);
  const b = renewalMarks([RV({ notified_at: "2026-09-14T01:32:02Z", opened_at: "2026-09-14T02:00:00Z" })]);
  assert.deepEqual(a, b);
});

// ---- TT-079: Ultra placement chosen in Settings ----
import { ultraStageSlots } from "../src/ultra-lib.mjs";

const minutesPool = (tool) => toolRollup(tool, [B({
  label: "monthly minutes", kind: "prepaid_balance", reset_kind: "none",
  unit: "minutes", allotment: 5000, remaining: 3200,
})]);
const placementOf = (entries) => new Map(entries.map(([tool, surface, position]) => [tool, { surface, position }]));

test("ultraPlacementByName: no rows is automatic; rows map through display names", () => {
  assert.equal(derive.ultraPlacementByName(null, []), null);
  assert.equal(derive.ultraPlacementByName([], []), null);
  const tools = [{ id: "t1", name: "Codex" }, { id: "t2", name: "HeyGen" }];
  const map = derive.ultraPlacementByName([
    { tool_id: "t1", surface: "stage", position: 2 },
    { tool_id: "t2", surface: "rail", position: 0 },
    { tool_id: "gone", surface: "stage", position: 0 },
  ], tools);
  assert.deepEqual([...map.entries()], [["ChatGPT", { surface: "stage", position: 2 }], ["HeyGen", { surface: "rail", position: 0 }]]);
});

test("ultraLayoutModel with a placement: an unlisted tool is off, and the paid filter does not apply", () => {
  const model = derive.ultraLayoutModel(
    [windowTool("Claude Code"), windowTool("ChatGPT"), windowTool("Gemini"), cashWallet()],
    { placement: placementOf([["Gemini", "stage", 0], ["Claude Code", "stage", 1]]), paidTools: { "Claude Code": true } },
  );
  assert.deepEqual(model.gauges.map((g) => g.tool), ["Gemini", "Claude Code"]);
  assert.deepEqual(model.credits, []);
  assert.deepEqual(model.pools, []);
});

test("ultraLayoutModel with a placement: every stage tool draws, nothing overflows to the rail", () => {
  const rollups = [windowTool("Claude Code"), windowTool("ChatGPT"), windowTool("Gemini"),
    minutesPool("Agent Opus"), minutesPool("HeyGen"), minutesPool("Google Flow"), minutesPool("Descript")];
  const placement = placementOf(rollups.map((r, i) => [r.tool, "stage", i]));
  const model = derive.ultraLayoutModel(rollups, { placement, densityRows: 1 });
  const stage = ultraStageSlots(model);
  assert.equal(stage.slots.length, 7);
  assert.deepEqual(stage.railEntries, []);
  assert.equal(model.densityRows, 3);
});

test("ultraLayoutModel with a placement: stage order interleaves dials and pool rings", () => {
  const model = derive.ultraLayoutModel(
    [windowTool("Claude Code"), minutesPool("Agent Opus"), windowTool("Gemini")],
    { placement: placementOf([["Agent Opus", "stage", 0], ["Gemini", "stage", 1], ["Claude Code", "stage", 2]]) },
  );
  assert.deepEqual(ultraStageSlots(model).slots.map((s) => `${s.kind}:${s.tool}`),
    ["pool:Agent Opus", "gauge:Gemini", "gauge:Claude Code"]);
});

test("ultraLayoutModel with a placement: a rail tool prints its pool as a number; a dial's windows never reach the rail", () => {
  const claudeWithWallet = toolRollup("Claude Code", [
    ...windowTool("Claude Code").buckets,
    B({ label: "usage credits", reset_kind: "none", unit: "usd", remaining: 40 }),
  ]);
  const model = derive.ultraLayoutModel([claudeWithWallet, minutesPool("HeyGen")], {
    placement: placementOf([["HeyGen", "rail", 0], ["Claude Code", "rail", 1]]),
  });
  assert.deepEqual(model.gauges, []);
  assert.deepEqual(model.pools, []);
  assert.deepEqual(model.credits.map((c) => c.key), ["HeyGen·monthly minutes", "Claude Code·usage credits"]);
});

test("ultraLayoutModel with a placement: a stage dial keeps one tool, one surface", () => {
  const claudeWithWallet = toolRollup("Claude Code", [
    ...windowTool("Claude Code").buckets,
    B({ label: "usage credits", reset_kind: "none", unit: "usd", remaining: 40 }),
  ]);
  const model = derive.ultraLayoutModel([claudeWithWallet], { placement: placementOf([["Claude Code", "stage", 0]]) });
  assert.deepEqual(model.gauges.map((g) => g.tool), ["Claude Code"]);
  assert.deepEqual(model.credits, []);
});

test("ultraLayoutModel with a placement: an inactive tool stays off even when listed", () => {
  const model = derive.ultraLayoutModel([windowTool("Gemini")], {
    placement: placementOf([["Gemini", "stage", 0]]), activeTools: { Gemini: false },
  });
  assert.deepEqual(ultraStageSlots(model).slots, []);
});

test("ultraPlacementOptions: stage needs a ring, rail needs a non-window number", () => {
  assert.deepEqual(derive.ultraPlacementOptions(windowTool("Gemini")), { canStage: true, canRail: false });
  assert.deepEqual(derive.ultraPlacementOptions(minutesPool("HeyGen")), { canStage: true, canRail: true });
  assert.deepEqual(derive.ultraPlacementOptions(cashWallet()), { canStage: false, canRail: true });
});

test("ultraPlacementFromLayout: the starting list is what the automatic layout shows", () => {
  const rollups = [windowTool("Claude Code"), windowTool("ChatGPT"), windowTool("Gemini"),
    minutesPool("Agent Opus"), cashWallet()];
  const auto = derive.ultraLayoutModel(rollups, { gaugeOrder: ["Claude Code", "ChatGPT", "Gemini"] });
  // Three dials fill the one-row stage the automatic layout sizes, so the pool
  // ring overflows to the rail there, and the starting list says so.
  assert.deepEqual(derive.ultraPlacementFromLayout(auto), {
    stage: ["Claude Code", "ChatGPT", "Gemini"],
    rail: ["Agent Opus", "Claude API"],
  });
});

// ---- TT-090: the extension card decides for itself when to appear ---------
//
// It used to live inside SetupGuide, which stops rendering the moment the three
// steps are done — so the folder path, its copy button and Show in Finder were
// unreachable on exactly the installs whose owners go looking for them.

const NOW = Date.parse("2026-09-21T09:40:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const EXT_DIR = "/Users/x/Library/Application Support/Tokenburn/extension";
const SRC = [
  { bucket_id: "gem", method: "browser_extension" },
  { bucket_id: "cc", method: "local_file" },
];

test("the extension card stays quiet while the extension is feeding", () => {
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: "browser_extension", measured_at: ago(2 * 3600_000) }],
    nowMs: NOW,
  }), false);
});

test("the extension card appears once the extension has been quiet for a day", () => {
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: "browser_extension", measured_at: ago(25 * 3600_000) }],
    nowMs: NOW,
  }), true);
});

test("a pool the extension expects but has never filled shows the card", () => {
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: null, measured_at: null }],
    nowMs: NOW,
  }), true);
});

test("one working reader is enough — an unaddressable pool cannot hold the card open", () => {
  // A hand-added tool has no catalog slug, so the extension can never address
  // its pool however healthy the extension is. Requiring every extension-fed
  // pool to be fresh would pin the card open forever on a working install.
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: [...SRC, { bucket_id: "opus", method: "browser_extension" }],
    buckets: [
      { bucket_id: "gem", via: "browser_extension", measured_at: ago(60_000) },
      { bucket_id: "opus", via: "manual", measured_at: ago(7 * 86400_000) },
    ],
    nowMs: NOW,
  }), false);
});

test("a store with no extension-fed pool is never nagged about the extension", () => {
  // Only ChatGPT and Claude Code: both helper-fed. The extension is irrelevant
  // here and must never ask to be installed.
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: [{ bucket_id: "cc", method: "local_file" }],
    buckets: [{ bucket_id: "cc", via: "local_file", measured_at: ago(60_000) }],
    nowMs: NOW,
  }), false);
});

test("a checkout publishes no extension folder, so there is nothing to point at", () => {
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: null,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: null, measured_at: null }],
    nowMs: NOW,
  }), false);
});

test("an unreadable ingestion_sources is not evidence the extension is wanted", () => {
  for (const sources of [null, undefined, []]) {
    assert.equal(derive.extensionNeedsSetup({
      extensionDir: EXT_DIR, ingestionSources: sources,
      buckets: [{ bucket_id: "gem", via: null, measured_at: null }], nowMs: NOW,
    }), false, `sources=${JSON.stringify(sources)}`);
  }
});

test("a reading that is not the extension's does not count as the extension feeding", () => {
  // Typing a balance into Settings fills the pool but proves nothing about the
  // extension, which is what the card is asking about.
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: "manual", measured_at: ago(60_000) }],
    nowMs: NOW,
  }), true);
});

test("an unparseable measured_at never reads as fresh", () => {
  assert.equal(derive.extensionNeedsSetup({
    extensionDir: EXT_DIR,
    ingestionSources: SRC,
    buckets: [{ bucket_id: "gem", via: "browser_extension", measured_at: "not a date" }],
    nowMs: NOW,
  }), true);
});
