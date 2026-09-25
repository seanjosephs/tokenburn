// menu-bar strip settings/metric — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripMetric, windowPrefFor, stripHidden, STRIP_WINDOWS } from '../src/menubar-lib.mjs';
import { groupByTool, cardVerdict } from '../src/derive.js';
import { rowModel } from '../src/compact-lib.mjs';

// rollup shape from derive.toolRollup: five/week buckets carry used_percent.
const R = (extra = {}) => ({
  tool: 'Codex', status: 'conserve', effective: 32,
  five: { reset_kind: 'rolling', used_percent: 15, pct_window_elapsed: 50 },
  week: { reset_kind: 'rolling', used_percent: 68, pct_window_elapsed: 50 },
  ...extra,
});

test('default window is 5-hour (owner: weekly is not what belongs in the menu bar)', () => {
  const m = stripMetric(R(), {});
  assert.equal(m.window, 'five');
  assert.equal(m.pct, 85);          // the 5-hour headroom, NOT the 32% bottleneck
  assert.equal(m.state, 'behind');  // 15% used vs 50% elapsed -> behind (blue ⚡)
  assert.equal(m.glyph, '⚡︎');
});

test('per-tool override: weekly', () => {
  const m = stripMetric(R(), { stripWindow: { 'Codex': 'week' } });
  assert.equal(m.window, 'week');
  assert.equal(m.pct, 32);
  assert.equal(m.state, 'healthy'); // 68% used vs 50% elapsed is inside the ±20 deadband
  assert.equal(m.glyph, '✓');
});

test('most-constrained shows the tool bottleneck on the ladder', () => {
  const m = stripMetric(R(), { stripWindow: { 'Codex': 'effective' } });
  assert.equal(m.window, 'effective');
  assert.equal(m.pct, 32);
  assert.equal(m.state, 'healthy'); // the weekly bottleneck: 68% used vs 50% elapsed, inside the deadband
});

test('most-constrained rates the bottleneck window on its pace, not its balance', () => {
  // 5-hour has room and is behind; the weekly binds and is burning too fast
  const r = R({ effective: 10, week: { reset_kind: 'rolling', used_percent: 90, pct_window_elapsed: 50 } });
  const m = stripMetric(r, { stripWindow: { 'Codex': 'effective' } });
  assert.equal(m.pct, 10);
  assert.equal(m.state, 'danger');
  assert.equal(m.glyph, '⚠︎');
});

test('falls back to effective when the chosen window is absent', () => {
  const flow = { tool: 'Google Flow', status: 'ready', effective: 82, five: undefined, week: undefined };
  const m = stripMetric(flow, {}); // wants 'five' but Flow has none
  assert.equal(m.window, 'effective');
  assert.equal(m.pct, 82);
  assert.equal(m.state, 'healthy'); // no elapsed clock: no pace warning is invented
});

test('canonical pace ladder: behind / healthy / danger / wasting / depleted', () => {
  const at = (used, elapsed) => stripMetric({
    tool: 'X', five: { reset_kind: 'rolling', used_percent: used, pct_window_elapsed: elapsed },
  }, {}).state;
  assert.equal(at(10, 50), 'behind');
  assert.equal(at(45, 45), 'healthy');
  assert.equal(at(75, 45), 'danger');
  assert.equal(at(10, 80), 'wasting');
  assert.equal(at(100, 80), 'depleted');
});

test('windowPrefFor + stripHidden read settings with sane defaults', () => {
  assert.equal(windowPrefFor('Anything', {}), 'five');
  assert.equal(windowPrefFor('Anything', { stripWindowDefault: 'week' }), 'week');
  assert.equal(windowPrefFor('X', { stripWindow: { X: 'effective' } }), 'effective');
  assert.equal(stripHidden('X', {}), false);
  assert.equal(stripHidden('X', { stripHidden: { X: true } }), true);
  assert.equal(STRIP_WINDOWS.length, 3);
});

test('falls back to effective when the chosen window has no current data (idle 5-hour window)', () => {
  // the bucket EXISTS but the view nulled its metrics (window expired, owner
  // idle) — the strip must show the real weekly/effective number, not "—"
  const idle = R({ five: { used_percent: null } });
  const m = stripMetric(idle, {});
  assert.equal(m.window, 'effective');
  assert.equal(m.pct, 32);
  assert.equal(m.state, 'healthy'); // the weekly it falls back to is paced: inside the deadband
});

// ChatGPT since TT-062: a weekly cap and a usd wallet, no 5-hour. The default
// 5-hour preference falls back to the weekly bottleneck, and the strip must
// rate it exactly as the popover row and the desktop card do. Seen 2026-09-25
// on demo-stack.sql: 41% used at 92% elapsed drew "59% ✓" green on the strip,
// "⚠ 59%" orange in the popover, and the flame on the dashboard.
test('fallback to a clocked bottleneck agrees with the popover and desktop (ChatGPT, demo stack)', () => {
  const rows = [
    { tool_name: 'ChatGPT', label: 'weekly cap', unit: 'percent', reset_kind: 'rolling',
      used_percent: '41.000', remaining: '59.0000', allotment: '100.0000',
      pct_window_elapsed: '91.7', seconds_left: 50309, is_stale: false, is_active: true },
    { tool_name: 'ChatGPT', label: 'usage credits', unit: 'usd', reset_kind: 'none',
      used_percent: null, remaining: '6.2500', allotment: null,
      pct_window_elapsed: null, seconds_left: null, is_stale: false, is_active: true },
  ];
  const r = groupByTool(rows).find((x) => x.tool === 'ChatGPT');
  const m = stripMetric(r, {});
  const row = rowModel(r, Date.now());
  assert.equal(m.window, 'effective');
  assert.equal(m.pct, 59);
  assert.equal(m.state, 'wasting');
  assert.equal(row.pct, m.pct);
  assert.equal(row.glyph, m.glyph);
  assert.equal(row.color, m.color);
  assert.equal(cardVerdict(r).state, m.state);
});
