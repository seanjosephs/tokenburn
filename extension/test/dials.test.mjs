// Popup dial logic — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { bandColor, headroom, pushWindow, burnWindow, toolDials } from '../src/lib/dials.js';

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
  assert.equal(claude.five.color, '#7FBF6A'); // 96% left -> green
  assert.equal(claude.weekly.pct, 71);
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

test('toolDials: separates orange push it from blue burn it', () => {
  const rows = [
    { tool_name: 'Claude Code', label: '5-hour window', used_percent: 6, pct_window_elapsed: 60, seconds_left: 7200, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
    { tool_name: 'Claude Code', label: 'weekly cap', used_percent: 10, pct_window_elapsed: 55, seconds_left: 250000, reset_kind: 'rolling', confidence: 'measured', is_stale: false },
  ];
  const [claude] = toolDials(rows);
  assert.equal(claude.five.push, true);
  assert.equal(claude.five.burn, false);
  assert.equal(claude.weekly.push, false);
  assert.equal(claude.weekly.burn, true);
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
