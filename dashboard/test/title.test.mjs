// Tray-title grammar — pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trayTitle, MAX_LEN } from '../src/title.js';

const T = (tool, status, effective, extra = {}) => ({ tool, status, effective, is_stale: false, nextReset: null, ...extra });

test('icons mode: code + availability emoji, most-constrained first', () => {
  const rollups = [
    T('Claude Code', 'ready', 84),
    T('Codex', 'conserve', 35),
    T('Gemini', 'usable', 55),
  ];
  // order: conserve(1) -> usable(2) -> ready(3)
  assert.equal(trayTitle(rollups, { mode: 'icons' }), 'GP🟠 GM🟡 CC🟢');
});

test('non-work pools (wallet/limited/stale) are excluded from the bar', () => {
  const rollups = [
    T('Claude Code', 'ready', 84),
    T('Agent Opus', 'limited', null),
    T('DeepSeek', 'wallet', null),
    T('Gemini', 'stale', null, { is_stale: true }),
  ];
  assert.equal(trayTitle(rollups, { mode: 'icons' }), 'CC🟢');
});

test('percent mode: code + %left', () => {
  const rollups = [T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35)];
  assert.equal(trayTitle(rollups, { mode: 'percent' }), 'GP 35 · CC 84');
});

test('constrained mode: binding tool + reset countdown', () => {
  const rollups = [
    T('Codex', 'conserve', 35, { nextReset: 4460 }), // ~74 min -> 1h14
    T('Claude Code', 'ready', 84, { nextReset: 8000 }),
  ];
  assert.equal(trayTitle(rollups, { mode: 'constrained' }), 'GP 35% ⟳1h14');
});

test('constrained mode: no reset -> just the tool', () => {
  assert.equal(trayTitle([T('Codex', 'conserve', 35)], { mode: 'constrained' }), 'GP 35%');
});

test('icon-only mode returns null (clears the title)', () => {
  assert.equal(trayTitle([T('Claude Code', 'ready', 84)], { mode: 'icon-only' }), null);
});

test('no fresh data -> "tt —"; all stale -> "tt stale"', () => {
  assert.equal(trayTitle([], { mode: 'icons' }), 'tt —');
  assert.equal(trayTitle([T('Gemini', 'stale', null, { is_stale: true })], { mode: 'icons' }), 'tt stale');
  assert.equal(trayTitle(null, { mode: 'icons' }), 'tt —');
});

test('code fallback + dedupe for unknown tools', () => {
  // two tools that both want "PE" -> second gets bumped
  const rollups = [T('Perplexity', 'ready', 90), T('Pega AI', 'ready', 80)];
  const out = trayTitle(rollups, { mode: 'icons' });
  const codes = out.split(' ').map((s) => s.slice(0, 2));
  assert.equal(new Set(codes).size, 2, `codes must be unique: ${out}`);
});

test('degradation ladder keeps the title within MAX_LEN', () => {
  const many = ['Claude Code', 'Codex', 'Gemini', 'Google Flow', 'ChatGPT']
    .map((n, i) => T(n, 'ready', 90 - i, { nextReset: 3600 }));
  const out = trayTitle(many, { mode: 'percent' });
  assert.ok(out.length <= MAX_LEN, `"${out}" is ${out.length} chars (> ${MAX_LEN})`);
});
