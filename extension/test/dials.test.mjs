// Popup dial logic — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { bandColor, PACE_COLORS, windowPace, headroom, pushWindow, burnWindow, toolDials } from '../src/lib/dials.js';

test('bandColor: green a lot left, red near the wall, grey when unknown', () => {
  assert.equal(bandColor(80), '#7FBF6A'); // green
  assert.equal(bandColor(45), '#E4C15A'); // yellow
  assert.equal(bandColor(20), '#FF6A00'); // orange
  assert.equal(bandColor(5), '#E05252');  // red
  assert.equal(bandColor(null), '#6B7280'); // grey (stale/no data)
});

test('headroom: from used_percent and from remaining/allotment', () => {
  assert.equal(headroom({ used_percent: 4 }), 96);
  assert.equal(headroom({ remaining: 60, allotment: 60 }), 100);
  assert.equal(headroom({ used_percent: null }), null);
});

test('pushWindow: sprint window with headroom -> true; guards hold', () => {
  const base = { used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, reset_kind: 'rolling', confidence: 'measured' };
  assert.equal(pushWindow(base), true);
  assert.equal(pushWindow({ ...base, is_stale: true }), false);          // never on stale
  assert.equal(pushWindow({ ...base, confidence: 'reconstructed' }), false); // never on a guess
  assert.equal(pushWindow({ ...base, reset_kind: 'none' }), false);      // never a pool
  assert.equal(pushWindow({ ...base, seconds_left: 400000 }), false);    // not a ~5h sprint
});

test('toolDials: groups by tool, 5h + weekly cells, color + push, most-constrained first', () => {
  const rows = [
    { tool_name: 'Claude Code', label: '5-hour window', used_percent: 4, pct_window_elapsed: 20, seconds_left: 14000, reset_kind: 'rolling', confidence: 'scraped', is_stale: false },
    { tool_name: 'Claude Code', label: 'weekly cap', used_percent: 29, reset_kind: 'rolling', confidence: 'scraped', is_stale: false },
    { tool_name: 'Codex', label: '5-hour window', used_percent: 88, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Codex', label: 'weekly cap', used_percent: 70, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Agent Opus', label: 'free credits', remaining: 60, unit: 'credits', reset_kind: 'none', confidence: 'manual', is_stale: true },
  ];
  const dials = toolDials(rows);
  const claude = dials.find((d) => d.tool === 'Claude Code');
  assert.equal(claude.five.pct, 96);
  // 96% left with 80% of a ~5h sprint window left triggers pushWindow -> use_it_or_lose_it
  assert.equal(claude.five.state, 'use_it_or_lose_it');
  assert.equal(claude.five.color, PACE_COLORS.use_it_or_lose_it);
  assert.equal(claude.weekly.pct, 71);
  assert.equal(claude.weekly.state, 'on_pace');
  const opus = dials.find((d) => d.tool === 'Agent Opus');
  assert.equal(opus.prepaid.remaining, 60);
  assert.equal(opus.five, null);
  // ChatGPT (12% left on the 5h, fed by Codex logs) is more constrained than Claude (71% weekly) -> sorts first
  assert.equal(dials[0].tool, 'ChatGPT');
});

test('toolDials: a stale window reads grey, never a confident color', () => {
  const rows = [{ tool_name: 'Gemini', label: '5-hour window', used_percent: 1, reset_kind: 'rolling', confidence: 'scraped', is_stale: true }];
  const g = toolDials(rows)[0];
  assert.equal(g.five.stale, true);
  assert.equal(g.five.color, '#6B7280');
});

test('toolDials: drops inactive rows and picks fixed-cycle credit pools like Google Flow', () => {
  const rows = [
    { tool_name: 'Agent Opus', label: 'recurring credits', remaining: 1530, unit: 'credits', reset_kind: 'fixed', is_active: false },
    { tool_name: 'Google Flow', label: 'monthly credits', remaining: 25050, unit: 'credits', reset_kind: 'fixed', is_active: true },
  ];
  const dials = toolDials(rows);
  assert.equal(dials.length, 1);
  assert.equal(dials[0].tool, 'Google Flow');
  assert.equal(dials[0].prepaid.remaining, 25050);
  assert.equal(dials[0].prepaid.unit, 'credits');
});

test('burnWindow: flags behind-pace resetting windows; guards hold', () => {
  const behindWeekly = { used_percent: 10, pct_window_elapsed: 50, seconds_left: 300000, reset_kind: 'rolling', confidence: 'measured', is_stale: false };
  assert.equal(burnWindow(behindWeekly), true);
  assert.equal(burnWindow({ ...behindWeekly, used_percent: 45 }), false); // on pace
  assert.equal(burnWindow({ ...behindWeekly, is_stale: true }), false);
  assert.equal(burnWindow({ ...behindWeekly, reset_kind: 'none' }), false);
  assert.equal(burnWindow({ ...behindWeekly, used_percent: 100 }), false); // empty
});

test('windowPace: maps all 4 pace states plus empty, stale, and missing elapsed', () => {
  assert.deepEqual(windowPace(null), { state: null, color: PACE_COLORS.stale });
  assert.deepEqual(windowPace({ used_percent: 10, pct_window_elapsed: 50, is_stale: true }), { state: 'stale', color: PACE_COLORS.stale });
  assert.deepEqual(windowPace({ used_percent: 100, pct_window_elapsed: 50, reset_kind: 'rolling' }), { state: 'empty', color: PACE_COLORS.empty });
  // No elapsed clock -> defaults to green on_pace
  assert.deepEqual(windowPace({ used_percent: 30, reset_kind: 'rolling' }), { state: 'on_pace', color: PACE_COLORS.on_pace });
  // Within 20pts -> green on_pace
  assert.deepEqual(windowPace({ used_percent: 45, pct_window_elapsed: 50, reset_kind: 'rolling' }), { state: 'on_pace', color: PACE_COLORS.on_pace });
  // 20+ pts behind -> cyan burn
  assert.deepEqual(windowPace({ used_percent: 10, pct_window_elapsed: 55, seconds_left: 250000, reset_kind: 'rolling' }), { state: 'burn', color: PACE_COLORS.burn });
  // 20+ pts ahead -> purple over_pace
  assert.deepEqual(windowPace({ used_percent: 75, pct_window_elapsed: 40, reset_kind: 'rolling' }), { state: 'over_pace', color: PACE_COLORS.over_pace });
  // >=75% elapsed & >50% left -> orange use_it_or_lose_it
  assert.deepEqual(windowPace({ used_percent: 20, pct_window_elapsed: 80, seconds_left: 100000, reset_kind: 'rolling' }), { state: 'use_it_or_lose_it', color: PACE_COLORS.use_it_or_lose_it });
  // Sprint 5-hour push window -> orange use_it_or_lose_it
  assert.deepEqual(windowPace({ used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, reset_kind: 'rolling', confidence: 'measured' }), { state: 'use_it_or_lose_it', color: PACE_COLORS.use_it_or_lose_it });
});

test('toolDials: separates orange use_it_or_lose_it, blue burn, and purple over_pace', () => {
  const rows = [
    { tool_name: 'Claude Code', label: '5-hour window', used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Claude Code', label: 'weekly cap', used_percent: 10, pct_window_elapsed: 55, seconds_left: 250000, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Gemini', label: 'weekly cap', used_percent: 80, pct_window_elapsed: 40, seconds_left: 250000, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
  ];
  const dials = toolDials(rows);
  const claude = dials.find((d) => d.tool === 'Claude Code');
  const gemini = dials.find((d) => d.tool === 'Gemini');
  assert.equal(claude.five.state, 'use_it_or_lose_it');
  assert.equal(claude.five.push, true);
  assert.equal(claude.five.burn, false);
  assert.equal(claude.weekly.state, 'burn');
  assert.equal(claude.weekly.push, false);
  assert.equal(claude.weekly.burn, true);
  assert.equal(gemini.weekly.state, 'over_pace');
  assert.equal(gemini.weekly.overPace, true);
  assert.equal(gemini.weekly.color, PACE_COLORS.over_pace);
});

test('toolDials: prefers non-Fable weekly bucket with a reading over an unfed Fable bucket', () => {
  const rows = [
    { tool_name: 'Claude Enterprise', label: '5-hour window', used_percent: 12, pct_window_elapsed: 40, seconds_left: 10800, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Claude Enterprise', label: 'weekly cap · Fable', used_percent: null, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Claude Enterprise', label: 'weekly cap', used_percent: 46, pct_window_elapsed: 50, seconds_left: 300000, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
  ];
  const [ent] = toolDials(rows);
  assert.equal(ent.five.pct, 88);
  assert.equal(ent.weekly.pct, 54);
  assert.equal(ent.weekly.state, 'on_pace');
});

test('popup.html uses unified 4-state pace legend and drops legacy shorthand', () => {
  const html = readFileSync(resolve('extension/src/popup/popup.html'), 'utf8');
  assert.ok(html.includes('on pace'));
  assert.ok(html.includes('burn'));
  assert.ok(html.includes('over pace'));
  assert.ok(html.includes('use it or lose it'));
  assert.ok(!html.includes('green = lots left'));
  assert.ok(!html.includes('push it'));
  assert.match(html, /\.recipe \.who small\{[^}]*text-overflow:ellipsis/);
});

test('popup ICON map references only icon files vendored in extension/src/popup/icons', () => {
  const popupJs = readFileSync(resolve('extension/src/popup/popup.js'), 'utf8');
  const m = popupJs.match(/const ICON = \{([\s\S]*?)\};/);
  assert.ok(m, 'ICON map found in popup.js');
  const files = [...m[1].matchAll(/:\s*'([^']+)'/g)].map((x) => x[1]);
  assert.ok(files.includes('antigravity-color.svg'));
  assert.ok(files.includes('heygen-color.svg'));
  assert.ok(files.includes('claude-enterprise-color.svg'));
  for (const file of new Set(files)) {
    assert.ok(existsSync(resolve('extension/src/popup/icons', file)), `missing popup icon: ${file}`);
  }
});
