import { test } from "node:test";
import assert from "node:assert/strict";
import { ledgerSpend, rowCashCost, ledgerWalletRunway } from "../src/derive.js";
import * as derive from "../src/derive.js";

// ledgerSpend turns a subscription's dated money-movement entries into the two
// cost numbers the Value page needs (TT-036): rolling-30-day CASH (the honest
// "what did I actually spend", which must include mid-cycle top-ups) and a
// TYPICAL run-rate (recurring baseline, one-time spikes excluded). This is the
// fix for the old single-price field that literally couldn't hold plan + $500.

const NOW = Date.parse("2026-07-09T12:00:00Z");
const daysAgo = (n) => NOW - n * 86_400_000;

test("cash30d sums the plan charge AND a mid-cycle top-up in the window", () => {
  const entries = [
    { kind: "subscription", amountUSD: 200, cadence: "monthly", occurredAt: daysAgo(5) },
    { kind: "topup", amountUSD: 500, cadence: "one_time", occurredAt: daysAgo(4) },
  ];
  assert.equal(ledgerSpend(entries, NOW).cash30d, 700);
});

test("entries older than 30 days fall out of cash30d", () => {
  const entries = [
    { kind: "subscription", amountUSD: 200, cadence: "monthly", occurredAt: daysAgo(5) },
    { kind: "pack", amountUSD: 99, cadence: "one_time", occurredAt: daysAgo(40) },
  ];
  assert.equal(ledgerSpend(entries, NOW).cash30d, 200);
});

test("runRateMonthly amortizes an annual subscription to a monthly figure", () => {
  const entries = [{ kind: "subscription", amountUSD: 240, cadence: "annual", occurredAt: daysAgo(3) }];
  assert.equal(ledgerSpend(entries, NOW).runRateMonthly, 20);
});

test("runRateMonthly excludes a one-time top-up — typical stays the plan baseline", () => {
  const entries = [
    { kind: "subscription", amountUSD: 200, cadence: "monthly", occurredAt: daysAgo(6) },
    { kind: "topup", amountUSD: 500, cadence: "one_time", occurredAt: daysAgo(2) },
  ];
  const r = ledgerSpend(entries, NOW);
  assert.equal(r.runRateMonthly, 200);
  assert.equal(r.cash30d, 700);
  assert.equal(r.oneTime30d, 500);
});

test("a monthly subscription's run-rate is its amount", () => {
  const entries = [{ kind: "subscription", amountUSD: 129, cadence: "monthly", occurredAt: daysAgo(1) }];
  assert.equal(ledgerSpend(entries, NOW).runRateMonthly, 129);
});

test("the latest subscription entry wins the run-rate after a plan change", () => {
  const entries = [
    { kind: "subscription", amountUSD: 100, cadence: "monthly", occurredAt: daysAgo(40) },
    { kind: "subscription", amountUSD: 200, cadence: "monthly", occurredAt: daysAgo(2) },
  ];
  assert.equal(ledgerSpend(entries, NOW).runRateMonthly, 200);
});

test("empty ledger → zero cash, null run-rate", () => {
  const r = ledgerSpend([], NOW);
  assert.equal(r.cash30d, 0);
  assert.equal(r.runRateMonthly, null);
});

test("ISO-string occurredAt is accepted alongside epoch-ms", () => {
  const entries = [{ kind: "subscription", amountUSD: 20, cadence: "monthly", occurredAt: "2026-07-07T00:00:00Z" }];
  assert.equal(ledgerSpend(entries, NOW).cash30d, 20);
});

// rowCashCost combines a plan's monthly cost with money re-ups logged in the UI
// ledger (the {add, qty, paidUSD, date, rollover} shape the Value editor stores)
// within the rolling window — the honest "what am I actually paying lately" that
// moves true cost when Sean logs a Claude API re-up.

test("rowCashCost: no entries → total equals the plan cost", () => {
  assert.deepEqual(rowCashCost(200, [], NOW), { base: 200, extra: 0, total: 200 });
});

test("rowCashCost: a money re-up in the window adds to the total", () => {
  const entries = [{ add: "money", paidUSD: "80", date: "2026-07-04" }];
  const r = rowCashCost(200, entries, NOW);
  assert.equal(r.extra, 80);
  assert.equal(r.total, 280);
});

test("rowCashCost: a re-up older than the window is excluded", () => {
  const entries = [{ add: "money", paidUSD: "80", date: "2026-05-20" }];
  assert.equal(rowCashCost(200, entries, NOW).total, 200);
});

test("rowCashCost: an undated re-up counts as recent (in-window)", () => {
  const entries = [{ add: "money", paidUSD: "80" }];
  assert.equal(rowCashCost(200, entries, NOW).total, 280);
});

test("rowCashCost: a credit grant with no price adds no dollars", () => {
  const entries = [{ add: "credits", qty: "1500" }];
  assert.equal(rowCashCost(129, entries, NOW).total, 129);
});

test("rowCashCost: null plan cost with a re-up → base 0, total is the re-up", () => {
  const entries = [{ add: "money", paidUSD: "80", date: "2026-07-08" }];
  assert.deepEqual(rowCashCost(null, entries, NOW), { base: 0, extra: 80, total: 80 });
});

// ledgerWalletRunway (TT-036, "manual burn/runway derive"): the deferred half
// of ledgerCreditsAtRisk. Credit-only tools (Agent Opus, HeyGen, Flow, ...)
// have no daily_burn rows, so walletRunway always returns null for them —
// this derives the same {days, avgPerDay, sampleDays} shape from the pool's
// own ledger: the most recent rollover credits/tokens grant vs. the balance
// now implies a burn rate over the days since that grant.

test("ledgerWalletRunway: a rollover grant 10 days ago, half burned -> ~20 days left at that pace", () => {
  const entries = [{ add: "credits", qty: "1000", date: new Date(daysAgo(10)).toISOString(), rollover: true }];
  const r = ledgerWalletRunway(500, entries, NOW);
  assert.equal(r.avgPerDay, 50); // (1000-500)/10
  assert.equal(r.days, 10); // 500/50
});
test("ledgerWalletRunway: picks the MOST RECENT grant when several are logged", () => {
  const entries = [
    { add: "credits", qty: "1000", date: new Date(daysAgo(40)).toISOString(), rollover: true },
    { add: "credits", qty: "1500", date: new Date(daysAgo(5)).toISOString(), rollover: true },
  ];
  const r = ledgerWalletRunway(1000, entries, NOW);
  assert.equal(r.avgPerDay, 100); // (1500-1000)/5, the 40-day-old grant is ignored
});
test("ledgerWalletRunway: non-rollover entries are cost/spend, not a pool grant — ignored", () => {
  const entries = [{ add: "credits", qty: "1000", date: new Date(daysAgo(10)).toISOString(), rollover: false }];
  assert.equal(ledgerWalletRunway(500, entries, NOW), null);
});
test("ledgerWalletRunway: money entries never feed a credits/tokens runway", () => {
  const entries = [{ add: "money", paidUSD: "80", qty: "1000", date: new Date(daysAgo(10)).toISOString(), rollover: true }];
  assert.equal(ledgerWalletRunway(500, entries, NOW), null);
});
test("ledgerWalletRunway: balance at or above the last grant -> no burn to project (never Infinity)", () => {
  const entries = [{ add: "tokens", qty: "1000", date: new Date(daysAgo(10)).toISOString(), rollover: true }];
  const r = ledgerWalletRunway(1000, entries, NOW);
  assert.deepEqual(r, { days: null, avgPerDay: 0, sampleDays: 1 });
});
test("ledgerWalletRunway: no rollover grants logged -> null, not a guess", () => {
  assert.equal(ledgerWalletRunway(500, [], NOW), null);
  assert.equal(ledgerWalletRunway(500, null, NOW), null);
});
test("ledgerWalletRunway: null remaining -> null", () => {
  const entries = [{ add: "credits", qty: "1000", date: new Date(daysAgo(10)).toISOString(), rollover: true }];
  assert.equal(ledgerWalletRunway(null, entries, NOW), null);
});

// ---- usd overflow wallets (TT-078) ----
// Claude Code's `usage credits` is an overflow wallet: money drawn only once a
// plan cap is hit, never expiring. Its balance renders nowhere; the dollars
// actually drawn from it enter True Cost on the day drawn, at the effective
// purchase rate, IN PLACE OF the purchase that funded it. Live figures: two $250
// packs at $213.20 each (0.8528), and $23.74 face burned on 2026-08-27 when the
// Fable weekly cap hit 100%.
const WALLET = "e9cba941-9952-4319-94d3-4d626c6e815e";
const HEYGEN = "hey-bucket";
const GRANTS = [
  { bucket_id: WALLET, origin: "purchase", amount: "250.0000", unit: "usd", cost: "213.20", granted_on: "2026-07-05" },
  { bucket_id: WALLET, origin: "purchase", amount: "250.0000", unit: "usd", cost: "213.20", granted_on: "2026-07-07" },
];
const BURN = [
  { bucket_id: WALLET, day: "2026-08-27", units_burned: "23.7400" },
  { bucket_id: WALLET, day: "2026-08-28", units_burned: "0" },
  { bucket_id: HEYGEN, day: "2026-08-27", units_burned: "40" },
];
const T = Date.parse("2026-09-02T12:00:00Z");

test("walletPurchaseRate: sum(cost)/sum(amount) over costed purchases; 1 when none", () => {
  assert.equal(+derive.walletPurchaseRate(WALLET, GRANTS).toFixed(4), 0.8528);
  assert.equal(derive.walletPurchaseRate(WALLET, []), 1);
  assert.equal(derive.walletPurchaseRate(WALLET, [{ bucket_id: WALLET, origin: "plan_grant", amount: 250, cost: null }]), 1);
  assert.equal(derive.walletPurchaseRate("other", GRANTS), 1);
});

test("usdWalletSpendEntries: a burned day becomes a dated cost entry at the effective rate", () => {
  const out = derive.usdWalletSpendEntries([{ bucket_id: WALLET, unit: "usd" }], BURN, GRANTS);
  assert.deepEqual(out, [{ add: "spend", bucket_id: WALLET, faceUSD: 23.74, paidUSD: 20.25, date: "2026-08-27" }]);
});

test("usdWalletSpendEntries: zero-burn days, credits-unit buckets, and a missing view yield nothing", () => {
  assert.deepEqual(derive.usdWalletSpendEntries([{ bucket_id: HEYGEN, unit: "credits" }], BURN, []), []);
  assert.deepEqual(derive.usdWalletSpendEntries([{ bucket_id: WALLET, unit: "usd" }], null, GRANTS), []);
  assert.deepEqual(derive.usdWalletSpendEntries([], BURN, GRANTS), []);
});

test("walletAwareCashEntries: on a wallet row, spend replaces the purchase (no double count)", () => {
  const ledger = [{ add: "money", paidUSD: 213.2, date: "2026-08-20" }];
  const entries = derive.walletAwareCashEntries({
    buckets: [{ bucket_id: WALLET, unit: "usd" }], ledgerEntries: ledger, grants: GRANTS, burn: BURN,
  });
  assert.deepEqual(entries.map((e) => e.add), ["spend"]);
  assert.equal(derive.rowCashCost(200, entries, T).extra, 20.25, "not 426.40, not 233.45");
  assert.equal(derive.walletSpendInWindow(entries, T), 20.25);
});

test("walletAwareCashEntries: a credits-unit pool still costs what its grants cost — even a grant stored as unit usd", () => {
  // HeyGen with a blank Value stores the purchase as unit 'usd' on a credits
  // bucket. The filter keys on the BUCKET's unit, so this must keep counting.
  const grants = [{ bucket_id: HEYGEN, origin: "purchase", amount: null, unit: "usd", cost: "40", granted_on: "2026-08-25" }];
  const ledger = [{ add: "money", paidUSD: 15, date: "2026-08-26" }];
  const entries = derive.walletAwareCashEntries({
    buckets: [{ bucket_id: HEYGEN, unit: "credits" }], ledgerEntries: ledger, grants, burn: BURN,
  });
  assert.equal(derive.rowCashCost(0, entries, T).extra, 55, "grant 40 + ledger 15; burn is credits, not dollars");
  assert.equal(derive.walletSpendInWindow(entries, T), 0);
});
