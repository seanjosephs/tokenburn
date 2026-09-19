// menu-bar strip settings/metric — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripMetric, windowPrefFor, stripHidden, STRIP_WINDOWS } from '../src/menubar-lib.mjs';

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
  assert.equal(m.state, 'healthy'); // no elapsed clock: honest balance-only fallback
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
  assert.equal(m.state, 'healthy'); // balance-only fallback does not invent pace
});
