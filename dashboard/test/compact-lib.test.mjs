// Popover panel helpers — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRAY_MODES, validTrayMode, fmtCountdown, agoText, refreshDate,
  nextResetSec, orderRollups, creditsText, hintFor, monogram,
  rowModel, rowModels,
} from '../src/compact-lib.mjs';

const NOW = Date.parse('2026-07-03T12:00:00Z');
const iso = (secFromNow) => new Date(NOW + secFromNow * 1000).toISOString();

// Minimal rollup factory in derive.groupByTool() shape.
const R = (tool, status, effective, extra = {}) => ({
  tool, status, effective,
  bottleneck: null, push: false, buckets: [], lastMeasuredAt: null,
  nextResetSeconds: null, stale: status === 'stale', ...extra,
});
const B = (extra = {}) => ({
  label: 'Weekly cap', reset_kind: 'rolling', unit: 'percent',
  remaining: null, reset_at: iso(4440), ...extra,
});

// ---- tray mode ----
test('validTrayMode: passes known modes, defaults unknown to icons', () => {
  for (const m of TRAY_MODES) assert.equal(validTrayMode(m), m);
  assert.equal(validTrayMode('bogus'), 'icons');
  assert.equal(validTrayMode(null), 'icons');
});

// ---- countdown formatting ----
test('fmtCountdown: d/h, h/m, m/s, s tiers', () => {
  assert.equal(fmtCountdown(null), '—');
  assert.equal(fmtCountdown(0), 'now');
  assert.equal(fmtCountdown(-5), 'now');
  assert.equal(fmtCountdown(42), '42s');
  assert.equal(fmtCountdown(5 * 60 + 3), '5m 03s');
  assert.equal(fmtCountdown(3600 + 14 * 60), '1h 14m');
  assert.equal(fmtCountdown(2 * 86400 + 5 * 3600), '2d 5h');
});

test('agoText: minutes, hours, days; null iso -> null (caller renders "no readings yet")', () => {
  assert.equal(agoText(null, NOW), null);
  assert.equal(agoText(iso(-30), NOW), 'just now');
  assert.equal(agoText(iso(-45 * 60), NOW), '45m ago');
  assert.equal(agoText(iso(-3 * 3600), NOW), '3h ago');
  assert.equal(agoText(iso(-3 * 86400), NOW), '3d ago');
});

test('refreshDate: short month + day', () => {
  // Local noon, so the calendar day is the 28th in every time zone. A fixed
  // UTC instant reads as the 29th east of UTC+12.
  assert.equal(refreshDate(new Date(2026, 6, 28, 12).toISOString()), 'Jul 28');
  assert.equal(refreshDate(null), '—');
});

// ---- live reset seconds ----
test('nextResetSec: soonest positive reset from reset_at, ignores none/past', () => {
  const r = R('X', 'ready', 80, { buckets: [
    B({ reset_at: iso(7200) }),
    B({ reset_at: iso(60) }),
    B({ reset_kind: 'none', reset_at: iso(5) }),   // prepaid: no clock
    B({ reset_at: iso(-100) }),                      // already reset
  ]});
  assert.equal(nextResetSec(r, NOW), 60);
  assert.equal(nextResetSec(R('Y', 'wallet', null), NOW), null);
});

// ---- ordering: CAPS on top, CREDITS at the bottom (Sean 2026-07-09) ----
test('orderRollups: caps band first (headroom DESC, stale last), then pools band', () => {
  const out = orderRollups([
    R('Wallet Tool', 'wallet', null),      // pool, no reading -> pools band, bottom
    R('Ready Tool', 'ready', 90),
    R('Stale Tool', 'stale', null),        // cap that went stale -> end of caps band
    R('Critical Tool', 'critical', 5),
    R('Limited Tool', 'limited', null),    // pool, no reading -> pools band, bottom
    R('Conserve Tool', 'conserve', 30),
  ]).map((r) => r.tool);
  // caps: live by headroom DESC (90,30,5) then the stale cap; then pools alphabetically
  assert.deepEqual(out, ['Ready Tool', 'Conserve Tool', 'Critical Tool', 'Stale Tool',
                         'Limited Tool', 'Wallet Tool']);
});

test('orderRollups: a credit pool sinks below caps regardless of its headroom', () => {
  const out = orderRollups([
    R('Rate Dial', 'ready', 40),
    R('Fat Pool', 'wallet', 94),   // 94% but it's credits -> bottom
    R('Rate Dial 2', 'conserve', 12),
  ]).map((r) => r.tool);
  assert.deepEqual(out, ['Rate Dial', 'Rate Dial 2', 'Fat Pool']); // caps (40,12) then the pool
});

test('orderRollups: within the caps band, higher effective (more headroom) first', () => {
  const out = orderRollups([
    R('B', 'usable', 60), R('A', 'usable', 45),
  ]).map((r) => r.tool);
  assert.deepEqual(out, ['B', 'A']); // 60% room ranks above 45%
});

test('orderRollups: stale caps sort above prepaid pools; alpha within each band', () => {
  const out = orderRollups([
    R('Zeta', 'stale', null), R('Alpha', 'stale', null),
    R('Zed Wallet', 'wallet', null), R('Ape Wallet', 'wallet', null),
  ]).map((r) => r.tool);
  assert.deepEqual(out, ['Alpha', 'Zeta', 'Ape Wallet', 'Zed Wallet']);
});

// ---- row text pieces ----
test('creditsText: usd as $, integers plain, missing as no reading', () => {
  assert.equal(creditsText({ remaining: 12.3456, unit: 'usd' }), '$12.35');
  assert.equal(creditsText({ remaining: 740, unit: 'credits' }), '740 credits');
  assert.equal(creditsText({ remaining: 99.6, unit: 'credits' }), '100 credits');
  assert.equal(creditsText({ remaining: null, unit: 'credits' }), 'no reading');
  assert.equal(creditsText(null), 'no reading');
});

test('hintFor: known tools point at their surface, unknown at the helper', () => {
  assert.equal(hintFor('Gemini'), 'visit gemini.google.com/usage');
  assert.equal(hintFor('Totally New Tool'), 'run the helper');
});

test('monogram: first two chars of the first word, uppercased', () => {
  assert.equal(monogram('Claude Code'), 'CL');
  assert.equal(monogram('x'), 'X');
  assert.equal(monogram(''), '?');
});

// ---- row models ----
test('rowModel: fresh resetting tool -> bottleneck label + live countdown', () => {
  const r = R('Claude Code', 'conserve', 34, {
    bottleneck: 'Weekly cap',
    buckets: [B({ reset_at: iso(3600 + 14 * 60), used_percent: 66 })], // headroom 34
  });
  const m = rowModel(r, NOW);
  assert.equal(m.sub, 'weekly cap · resets 1h 14m');
  assert.equal(m.line1, 'weekly cap');
  assert.equal(m.line2, 'resets 1h 14m');
  assert.equal(m.pct, 34);
  assert.equal(m.live, true);
  assert.equal(m.dim, false);
  assert.equal(m.hollow, false);
});

test('rowModel: defaults to the 5-hour cap; state always tracks the shown window', () => {
  // Claude with a wide-open 5-hour and a MAXED weekly·Fable.
  const r = R('Claude Code', 'critical', 0, {
    buckets: [
      B({ label: '5-hour window', used_percent: 2, pct_window_elapsed: 66, reset_at: iso(7200) }),
      B({ label: 'weekly cap · Fable', used_percent: 100, pct_window_elapsed: 86, reset_at: iso(4440) }),
    ],
  });
  // Default leads with the 5-hour cap (98% left) — blue BURN, never blanked.
  const def = rowModel(r, NOW);
  assert.equal(def.line1, '5-hour window');
  assert.equal(def.pct, 98);
  assert.equal(def.stateLabel, 'BURN');
  // Cycle to the maxed weekly·Fable: 0% left must read EMPTY ✕, never "0% ⚡".
  const fable = rowModel(r, NOW, { windowLabel: 'weekly cap · Fable' });
  assert.equal(fable.pct, 0);
  assert.equal(fable.stateLabel, 'EMPTY');
  assert.equal(fable.glyph, '✕');
  assert.equal(fable.push, false);
});

test('rowModel: idle 5-hour stays the default as "no reading" + a visit URL to reset it', () => {
  // Gemini's 5-hour has no current reading; its weekly is live (84% left).
  const r = R('Gemini', 'ready', 84, {
    buckets: [
      B({ label: '5-hour window', reset_at: iso(3600) }),                       // idle: no reading
      B({ label: 'weekly cap', reset_at: iso(50 * 3600), used_percent: 16 }),   // live 84%
    ],
  });
  const m = rowModel(r, NOW);
  assert.equal(m.line1, '5-hour window');   // default stays on the 5-hour even when idle
  assert.equal(m.pct, null);                 // no reading -> "—", not the weekly's number
  assert.equal(m.glyph, '');                 // neutral, no misleading burn/redline glyph
  assert.equal(m.visit, 'https://gemini.google.com/usage'); // icon click opens the page to reset
});

test('rowModel: monthly credit pool -> credits + refresh date, not a countdown', () => {
  const resetAt = new Date(2026, 6, 28, 15).toISOString(); // local time: ~25 days out, > 48h threshold
  const r = R('Google Flow', 'ready', 74, {
    bottleneck: 'Monthly credits',
    buckets: [B({ label: 'Monthly credits', unit: 'credits', remaining: 740, reset_at: resetAt })],
  });
  const m = rowModel(r, NOW);
  assert.equal(m.sub, '740 credits · refreshes Jul 28');
  assert.equal(m.live, false);
});

test('rowModel: credits on a short window still counts down', () => {
  const r = R('Some Tool', 'usable', 50, {
    bottleneck: '5-hour window',
    buckets: [B({ label: '5-hour window', unit: 'credits', remaining: 12, reset_at: iso(2 * 3600) })],
  });
  const m = rowModel(r, NOW);
  assert.match(m.sub, /^5-hour window · resets /);
  assert.equal(m.live, true);
});

test('rowModel: stale -> dim, hollow dot, age + visit hint, no push', () => {
  const r = R('Gemini', 'stale', null, {
    lastMeasuredAt: iso(-3 * 3600), push: false,
  });
  const m = rowModel(r, NOW);
  assert.equal(m.line1, 'stale · 3h ago');
  assert.equal(m.line2, 'visit gemini.google.com/usage');
  assert.equal(m.hint, 'visit gemini.google.com/usage');
  assert.equal(m.dim, true);
  assert.equal(m.hollow, true);
  assert.equal(m.pct, null);
});

test('rowModel: wallet -> remaining balance, no countdown', () => {
  const r = R('DeepSeek API', 'wallet', null, {
    buckets: [B({ reset_kind: 'none', unit: 'usd', remaining: 8.12, reset_at: null })],
  });
  const m = rowModel(r, NOW);
  assert.equal(m.sub, '$8.12');
  assert.equal(m.live, false);
});

test('rowModel: limited -> credit count', () => {
  const r = R('Agent Opus', 'limited', null, {
    buckets: [B({ reset_kind: 'none', unit: 'credits', remaining: 118, reset_at: null })],
  });
  assert.equal(rowModel(r, NOW).sub, '118 credits');
});

test('rowModel: push flag set when the shown window is burning', () => {
  // push now reflects the SHOWN window's burn state (glyph ⚡), not a raw flag:
  // 5-hour used 8% vs 70% elapsed = way under pace = burn.
  const r = R('Codex', 'ready', 92, {
    push: true, bottleneck: '5-hour window',
    buckets: [B({ label: '5-hour window', reset_at: iso(9000), used_percent: 8, pct_window_elapsed: 70 })],
  });
  assert.equal(rowModel(r, NOW).push, true);
});

test('rowModels: ordered and paired with their rollups', () => {
  const rollups = [
    R('Wallet Tool', 'wallet', null, { buckets: [B({ reset_kind: 'none', unit: 'usd', remaining: 5 })] }),
    R('Hot Tool', 'critical', 4, { bottleneck: 'Weekly cap', buckets: [B()] }),
  ];
  const out = rowModels(rollups, NOW);
  assert.equal(out.length, 2);
  assert.equal(out[0].m.tool, 'Hot Tool');
  assert.equal(out[0].r, rollups[1]);
  assert.equal(out[1].m.sub, '$5.00');
});

test('F2 regression: stale work tool (status conserve, stale flag) dims + sections as stale', () => {
  const r = R('Codex', 'conserve', 35, { stale: true, lastMeasuredAt: iso(-3 * 3600) });
  const fresh = R('Claude Code', 'ready', 68);
  const rows = rowModels(orderRollups([r, fresh]), NOW);
  assert.equal(rows[0].m.tool, 'Claude Code'); // fresh first, stale sectioned after
  const codex = rows.find((x) => x.m.tool === 'Codex').m;
  assert.equal(codex.dim, true);
  assert.equal(codex.hollow, true);
  assert.match(codex.line1, /stale · 3h ago/);
});

test('F4 regression: stale with no readings reads "no readings yet", never "unknown age"', () => {
  const r = R('Gemini', 'stale', null, { lastMeasuredAt: null });
  const [row] = rowModels([r], NOW);
  assert.match(row.m.sub, /no readings yet/);
  assert.ok(!/unknown age/.test(row.m.sub));
});

// ---- window cycling (click a row to swap weekly cap <-> 5-hour) ----
import { windowsOf, nextWindowLabel } from '../src/compact-lib.mjs';

const claudeish = () => R('Claude Code', 'usable', 61, {
  bottleneck: 'Weekly cap',
  buckets: [
    B({ label: '5-hour window', reset_at: iso(3600), used_percent: 12 }),
    B({ label: 'Weekly cap', reset_at: iso(50 * 3600), used_percent: 39 }),
  ],
});

test('windowsOf: binding window first, prepaid excluded, then soonest reset', () => {
  const r = claudeish();
  assert.deepEqual(windowsOf(r).map((b) => b.label), ['Weekly cap', '5-hour window']);
  const single = R('Google Flow', 'ready', 80, { buckets: [B({ label: 'Monthly credits' })] });
  assert.equal(windowsOf(single).length, 1);
  const pool = R('Agent Opus', 'limited', null, { buckets: [B({ reset_kind: 'none' })] });
  assert.equal(windowsOf(pool).length, 0);
});

test('nextWindowLabel: cycles with wraparound; null when nothing to cycle', () => {
  const r = claudeish();
  assert.equal(nextWindowLabel(r, 'Weekly cap'), '5-hour window');
  assert.equal(nextWindowLabel(r, '5-hour window'), 'Weekly cap'); // wraps
  assert.equal(nextWindowLabel(R('X', 'ready', 50, { buckets: [B()] }), 'Weekly cap'), null);
});

test('rowModel with windowLabel: default leads with the 5-hour cap; cycling follows the selection', () => {
  const r = claudeish();
  const def = rowModel(r, NOW);
  assert.equal(def.line1, '5-hour window');       // default = 5-hour cap (Sean 2026-07-09)
  assert.equal(def.line2, 'resets 1h 00m');
  assert.equal(def.pct, 88);                       // the 5-hour window's headroom
  assert.equal(def.windows, 2);
  assert.equal(def.windowIdx, 1);                  // 5-hour's position in windowsOf
  const weekly = rowModel(r, NOW, { windowLabel: 'Weekly cap' });
  assert.equal(weekly.line1, 'weekly cap');
  assert.equal(weekly.pct, 61);                    // that window's headroom, not tool effective
  assert.equal(weekly.windowIdx, 0);
});

test('rowModel: selection ignored for stale rows and pools', () => {
  const stale = R('Gemini', 'stale', null, { lastMeasuredAt: null });
  const m = rowModel(stale, NOW, { windowLabel: 'Weekly cap' });
  assert.match(m.line1, /stale/);
  assert.equal(m.windows, 0);
});

test('stale rows carry a visit URL (click opens the site to re-feed); fresh/pools do not', () => {
  const stale = rowModel(R('Gemini', 'stale', null, { lastMeasuredAt: null }), NOW);
  assert.equal(stale.visit, 'https://gemini.google.com/usage');
  // local-file-fed tools (Codex) re-feed from the HELPER, not a page visit:
  // no visit URL, and the hint points at refresh instead of a useless website
  const codex = rowModel(R('Codex', 'conserve', 35, {
    stale: true, lastMeasuredAt: iso(-3600),
    buckets: [B({ label: '5-hour window', via: 'local_file' }), B({ via: 'local_file' })],
  }), NOW);
  assert.equal(codex.visit, null);
  assert.match(codex.line2, /refresh/);
  const fresh = rowModel(claudeish(), NOW);
  assert.equal(fresh.visit, undefined);
  const pool = rowModel(R('Agent Opus', 'limited', null, {
    buckets: [B({ reset_kind: 'none', unit: 'credits', remaining: 60, reset_at: null })] }), NOW);
  assert.equal(pool.visit, undefined);
});

// ---- self-healing freshness ----
import { shouldKickHelper, KICK_MIN_INTERVAL_MS } from '../src/compact-lib.mjs';

test('shouldKickHelper: stale work dial -> kick; rate-limited; pools never trigger', () => {
  const staleWork = [R('Codex', 'conserve', 35, { stale: true })];
  assert.equal(shouldKickHelper(staleWork, null, NOW), true);
  assert.equal(shouldKickHelper(staleWork, NOW - KICK_MIN_INTERVAL_MS + 1000, NOW), false); // too soon
  assert.equal(shouldKickHelper(staleWork, NOW - KICK_MIN_INTERVAL_MS - 1000, NOW), true);  // window passed
  assert.equal(shouldKickHelper([R('Claude Code', 'ready', 80)], null, NOW), false);        // nothing stale
  assert.equal(shouldKickHelper([R('Agent Opus', 'limited', null, { stale: true })], null, NOW), false); // pool
  assert.equal(shouldKickHelper([], null, NOW), false);
});

// ---- launch auto-wake (opt-in): which stale web-fed dials get a page visit ----
import { wakeTargets, refreshTargets, AUTOWAKE_KEY, PINNED_KEY, flagOn, pinTitle } from '../src/compact-lib.mjs';

test('wakeTargets: stale web-fed work dials -> visit urls (Gemini, Flow usage)', () => {
  const out = wakeTargets([
    R('Gemini', 'stale', null),
    R('Google Flow', 'stale', null),
  ]);
  assert.deepEqual(out, [
    'https://gemini.google.com/usage',
    'https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0',
  ]);
});

test('wakeTargets: helper-fed (local-file or api_endpoint), pools, and fresh dials are excluded', () => {
  const out = wakeTargets([
    R('Codex', 'conserve', 35, { stale: true,
      buckets: [B({ via: 'local_file' }), B({ label: '5-hour window', via: 'local_file' })] }), // helper-fed
    // Claude Code since TT-073: get_usage is helper-fed too, not a page visit.
    R('Claude Code', 'conserve', 30, { stale: true, buckets: [B({ via: 'api_endpoint' })] }),
    R('Agent Opus', 'limited', null, { stale: true }),   // pool — never woken
    R('DeepSeek API', 'wallet', null, { stale: true }),  // pool — never woken
    R('Google Flow', 'ready', 80),                       // fresh — nothing to wake
  ]);
  assert.deepEqual(out, []);
});

test('wakeTargets: dedupes urls; empty/null input -> []', () => {
  const out = wakeTargets([
    R('Gemini', 'stale', null),
    R('Gemini', 'conserve', 30, { stale: true }), // same url twice
  ]);
  assert.deepEqual(out, ['https://gemini.google.com/usage']);
  assert.deepEqual(wakeTargets([]), []);
  assert.deepEqual(wakeTargets(null), []);
});

test('refreshTargets: manual refresh opens every known visit-fed usage surface', () => {
  const out = refreshTargets([
    // Claude Code since TT-073: helper-fed (get_usage), refreshUrlFor has no
    // entry for it at all — "refresh" means running the helper, not a visit.
    R('Claude Code', 'ready', 80, { buckets: [B({ via: 'api_endpoint' })] }),
    R('Gemini', 'ready', 80),
    R('Google Flow', 'ready', 80),
    R('Codex', 'ready', 80, { buckets: [B({ via: 'local_file' })] }),
    R('Unknown', 'ready', 80),
    R('Agent Opus', 'limited', null),
  ]);
  assert.deepEqual(out, [
    'https://gemini.google.com/usage',
    'https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0',
  ]);
});

// ---- pin + autowake storage helpers (localStorage keys keep the tokentool prefix) ----
test('flag keys and parsing: tokentool.* prefix unchanged, absent = off', () => {
  assert.equal(PINNED_KEY, 'tokentool.pinned');
  assert.equal(AUTOWAKE_KEY, 'tokentool.autowake');
  assert.equal(flagOn('1'), true);
  assert.equal(flagOn('0'), false);
  assert.equal(flagOn(null), false);   // default absent = off
  assert.equal(flagOn(undefined), false);
});

test('pinTitle: pinned offers unpin, unpinned offers pin', () => {
  assert.match(pinTitle(true), /^unpin: /);
  assert.match(pinTitle(false), /^pin: /);
});

test('idle 5-hour is the default and shows "no reading" (never borrows a sibling countdown)', () => {
  const now = Date.now();
  const r = {
    tool: 'Gemini', status: 'conserve', effective: 32, stale: false,
    bottleneck: 'weekly cap',
    buckets: [
      { label: '5-hour window', reset_kind: 'rolling', reset_at: null, used_percent: null, is_stale: false },
      { label: 'weekly cap', reset_kind: 'rolling', reset_at: new Date(now + 3 * 86400e3).toISOString(), used_percent: 68, is_stale: false },
    ],
  };
  // Default leads with the idle 5-hour: no %, no borrowed countdown, and the
  // icon can open the page to reset it (Gemini is web-fed).
  const def = rowModel(r, now, {});
  assert.equal(def.line1, '5-hour window');
  assert.equal(def.pct, null);
  assert.doesNotMatch(def.line2 || '', /^resets /);
  assert.ok(def.visit);
  // Cycle to the live weekly: it ticks.
  const wk = rowModel(r, now, { windowLabel: 'weekly cap' });
  assert.equal(wk.pct, 32);
  assert.match(wk.line2, /^resets /);
});

// TT-062: the popover drops retired buckets the way the dashboard does.
import { readFileSync as readCompactSource } from "node:fs";
test("the popover filters retired buckets out of bucket_status before grouping", () => {
  const src = readCompactSource(new URL("../src/compact.js", import.meta.url), "utf8");
  assert.match(src, /buckets = \(bs\.data \|\| \[\]\)\.filter\(\(b\) => b\.is_active !== false\);/);
});

test("the popover mirrors active tools and offers only tracked window choices", () => {
  const src = readCompactSource(new URL("../src/compact.js", import.meta.url), "utf8");
  assert.match(src, /sb\.from\("tools"\)\.select\("id,is_active"\)/);
  assert.match(src, /if \(activeToolIds\) buckets = buckets\.filter\(\(b\) => !b\.tool_id \|\| activeToolIds\.has\(b\.tool_id\)\);/);
  assert.match(src, /if \(r\.five\) opts\.push\(\{ key: "five", label: "5-hour" \}\);/);
  assert.match(src, /if \(r\.week\) opts\.push\(\{ key: "week", label: "weekly" \}\);/);
  assert.match(src, /if \(resetCount > 1\) opts\.push\(\{ key: "effective", label: "most constrained" \}\);/);
});

// ---- unified extension-style dropdown model (0.2.3) ----
import { DROPDOWN_PACE_COLORS, fmtDropdownBalance, dropdownCellModel, dropdownRowModel } from '../src/compact-lib.mjs';

test('fmtDropdownBalance: formats USD neatly and adds commas to whole credit counts', () => {
  assert.equal(fmtDropdownBalance(null, 'credits'), '—');
  assert.equal(fmtDropdownBalance(25050, 'credits'), '25,050 credits');
  assert.equal(fmtDropdownBalance(4106.4, 'credits'), '4,106 credits');
  assert.equal(fmtDropdownBalance(12.345, 'usd'), '$12.35');
  assert.equal(fmtDropdownBalance(40, 'usd'), '$40');
});

test('dropdownCellModel: maps all 4 pace states plus empty, stale, and missing elapsed', () => {
  assert.equal(dropdownCellModel({ used_percent: 10, pct_window_elapsed: 50, is_stale: true }, NOW).state, 'stale');
  assert.equal(dropdownCellModel({ used_percent: 100, pct_window_elapsed: 50, reset_kind: 'rolling' }, NOW).state, 'empty');
  assert.equal(dropdownCellModel({ used_percent: 25, reset_kind: 'rolling' }, NOW).state, 'on_pace');
  assert.equal(dropdownCellModel({ used_percent: 45, pct_window_elapsed: 50, reset_kind: 'rolling' }, NOW).state, 'on_pace');
  assert.equal(dropdownCellModel({ used_percent: 10, pct_window_elapsed: 55, seconds_left: 250000, reset_kind: 'rolling' }, NOW).state, 'burn');
  assert.equal(dropdownCellModel({ used_percent: 78, pct_window_elapsed: 40, reset_kind: 'rolling' }, NOW).state, 'over_pace');
  assert.equal(dropdownCellModel({ used_percent: 15, pct_window_elapsed: 80, seconds_left: 100000, reset_kind: 'rolling' }, NOW).state, 'use_it_or_lose_it');
  // Sprint 5-hour pushIt -> use_it_or_lose_it
  assert.equal(dropdownCellModel({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, reset_kind: 'rolling', confidence: 'measured' }, NOW).state, 'use_it_or_lose_it');
});

test('dropdownRowModel: side-by-side 5-hour and weekly columns, single weekly, balance pools, and stale hint', () => {
  const both = R('Claude Code', 'ready', 72, {
    plan: 'Claude Max 20x',
    five: B({ label: '5-hour window', used_percent: 12, pct_window_elapsed: 20, seconds_left: 14400, reset_at: iso(14400) }),
    week: B({ label: 'weekly cap', used_percent: 28, pct_window_elapsed: 35, seconds_left: 300000, reset_at: iso(300000) }),
  });
  const mBoth = dropdownRowModel(both, NOW);
  assert.equal(mBoth.tool, 'Claude Code');
  assert.equal(mBoth.plan, 'Claude Max 20x');
  assert.equal(mBoth.cells.length, 2);
  assert.equal(mBoth.cells[0].label, '5-hour');
  assert.equal(mBoth.cells[0].pct, 88);
  assert.equal(mBoth.cells[1].label, 'weekly');
  assert.equal(mBoth.cells[1].pct, 72);
  assert.equal(mBoth.cells[1].color, DROPDOWN_PACE_COLORS.on_pace);

  const weeklyOnly = R('ChatGPT', 'ready', 83, {
    plan: 'ChatGPT Pro',
    week: B({ label: 'weekly cap', used_percent: 17, pct_window_elapsed: 50, seconds_left: 200000, reset_at: iso(200000) }),
  });
  const mWeek = dropdownRowModel(weeklyOnly, NOW);
  assert.equal(mWeek.cells.length, 1);
  assert.equal(mWeek.cells[0].label, 'weekly');
  assert.equal(mWeek.cells[0].state, 'burn');
  assert.equal(mWeek.cells[0].color, DROPDOWN_PACE_COLORS.burn);

  const pool = R('Google Flow', 'limited', null, {
    plan: 'Google AI Ultra',
    buckets: [B({ label: 'monthly credits', reset_kind: 'fixed', unit: 'credits', allotment: 25000, remaining: 25050, used_percent: 0, pct_window_elapsed: 40, reset_at: iso(10 * 86400) })],
  });
  const mPool = dropdownRowModel(pool, NOW);
  assert.equal(mPool.cells.length, 1);
  assert.equal(mPool.cells[0].kind, 'balance');
  assert.equal(mPool.cells[0].text, '25,050 credits');
  assert.equal(mPool.cells[0].color, DROPDOWN_PACE_COLORS.on_pace);

  const stale = R('Gemini', 'stale', null, { lastMeasuredAt: iso(-7200) });
  const mStale = dropdownRowModel(stale, NOW);
  assert.equal(mStale.dim, true);
  assert.equal(mStale.staleLine.age, '2h ago');
  assert.equal(mStale.visit, 'https://gemini.google.com/usage');
});

test('compact.html includes the unified 4-state pace legend', () => {
  const html = readCompactSource(new URL('../compact.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="legend"'));
  assert.ok(html.includes('on pace'));
  assert.ok(html.includes('burn'));
  assert.ok(html.includes('over pace'));
  assert.ok(html.includes('use it or lose it'));
});
