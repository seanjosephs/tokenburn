// Menu-bar strip layout — pure geometry, node --test (no canvas, no DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutStrip, HEIGHT, drawStrip, imageKey, markKey, TOKENBURN_MARK } from '../src/strip.js';
import { COLORS, brandOf } from '../src/derive.js';

const T = (tool, status, effective, extra = {}) =>
  ({ tool, status, effective, push: false, is_stale: false, stale: false, ...extra });

const kinds = (l) => l.items.map((i) => i.kind);
const ofKind = (l, k) => l.items.filter((i) => i.kind === k);
const toolOrder = (l) => [...new Set(l.items.map((i) => i.tool).filter(Boolean))];

test('ordering: use-first (most room first, like the drop-down)', () => {
  const l = layoutStrip([
    T('Claude Code', 'ready', 84),
    T('Codex', 'conserve', 35),
    T('Gemini', 'usable', 55),
  ]);
  assert.deepEqual(toolOrder(l), ['Claude Code', 'Gemini', 'ChatGPT']);
});

test('more headroom sorts ahead of less', () => {
  const l = layoutStrip([T('Gemini', 'ready', 70), T('Claude Code', 'ready', 90)]);
  assert.deepEqual(toolOrder(l), ['Claude Code', 'Gemini']);
});

test('per fresh tool: logo, NN% text, state glyph — geometry resolved left to right', () => {
  const l = layoutStrip([T('Claude Code', 'ready', 84)]);
  assert.deepEqual(kinds(l), ['logo', 'text', 'glyph']);
  const [logo, text, glyph] = l.items;
  assert.equal(text.value, '84%');
  // Brand-colored logo, pace-colored % and state glyph
  assert.equal(logo.color, brandOf('Claude Code'));
  assert.equal(text.color, COLORS.ready);
  assert.equal(glyph.value, '✓');
  assert.equal(glyph.color, COLORS.ready);
  assert.ok(logo.x < text.x && text.x < glyph.x, 'items advance left to right');
  assert.ok(l.items.every((i) => i.x >= 0 && i.y >= 0 && i.w > 0 && i.h > 0));
  assert.ok(l.width > glyph.x + glyph.w, 'width covers the last item plus padding');
});

test('state glyphs + colors come from the unified ladder', () => {
  const metric = (tool, used, elapsed) => ofKind(layoutStrip([
    T(tool, 'ready', 100 - used, {
      five: { reset_kind: 'rolling', used_percent: used, pct_window_elapsed: elapsed },
    }),
  ]), 'glyph')[0];
  const glyphs = [
    metric('Behind', 10, 50),
    metric('Healthy', 45, 45),
    metric('Danger', 75, 45),
    metric('Wasting', 10, 80),
    metric('Depleted', 100, 80),
  ];
  assert.deepEqual(glyphs.map((g) => g.value), ['⚡︎', '✓', '⚠︎', '⚠︎', '✕']);
  // Wasting reads COLORS.heat (the logo orange), not COLORS.critical — that
  // red is reserved for genuine failures like a load error.
  assert.deepEqual(glyphs.map((g) => g.color),
    [COLORS.ignite, COLORS.ready, COLORS.conserve, COLORS.heat, '#ef4444']);
  assert.notEqual(COLORS.heat, COLORS.critical);
});

test('depleted state shows the ✕ glyph in red', () => {
  const l = layoutStrip([T('Claude Code', 'critical', 0, {
    five: { reset_kind: 'rolling', used_percent: 100, pct_window_elapsed: 80 },
  })]);
  const g = ofKind(l, 'glyph')[0];
  assert.equal(g.value, '✕');
  assert.equal(g.color, '#ef4444');
});

test('stale tools at the end: BRIGHT logo (opacity 1), dimmed last-known %, hollow ring', () => {
  const l = layoutStrip([
    T('Gemini', 'stale', 62, { is_stale: true, stale: true }),
    T('Claude Code', 'ready', 84),
  ]);
  assert.deepEqual(toolOrder(l), ['Claude Code', 'Gemini'], 'stale rides at the end');
  const staleItems = l.items.filter((i) => i.tool === 'Gemini');
  assert.deepEqual(staleItems.map((i) => i.kind), ['logo', 'text', 'ring']);
  const [logo, text, ring] = staleItems;
  assert.equal(logo.opacity, 1, 'stale logo stays bright — identity always visible');
  assert.equal(text.value, '62%', 'last-known percent shown');
  assert.equal(text.opacity, 0.45, 'staleness reads from the DIMMED percent');
  assert.equal(text.color, COLORS.ink);
  assert.ok(ring.opacity < 1, 'hollow ring stays dimmed');
  assert.equal(ofKind(l, 'ring').length, 1);
});

test('stale with no last-known %: bright logo + ring only, no text', () => {
  const l = layoutStrip([T('Gemini', 'stale', null, { is_stale: true, stale: true })]);
  assert.deepEqual(kinds(l), ['logo', 'ring']);
  assert.equal(ofKind(l, 'logo')[0].opacity, 1, 'logo never dims');
});

test('rollups flagged via derive\'s `stale` field (no is_stale) are treated stale too', () => {
  const l = layoutStrip([T('Gemini', 'ready', 80, { stale: true })]);
  assert.deepEqual(kinds(l), ['logo', 'text', 'ring']);
  assert.equal(ofKind(l, 'text')[0].opacity, 0.45);
});

test('wallet and limited pools are excluded entirely', () => {
  const l = layoutStrip([
    T('Claude Code', 'ready', 84),
    T('DeepSeek API', 'wallet', null),
    T('Agent Opus', 'limited', null),
  ]);
  assert.deepEqual(toolOrder(l), ['Claude Code']);
});

test('degradation 1a: STALE percents drop before fresh percents', () => {
  const rollups = [
    T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'stale', 62, { is_stale: true }),
  ];
  const wide = layoutStrip(rollups, { maxWidth: 10000 });
  assert.equal(ofKind(wide, 'text').length, 3, 'roomy strip keeps all percents incl. stale');
  // full = 341 (2 fresh groups @95 + stale-with-pct @95 + gaps + pads);
  // dropping only the stale pct = 294 — a 340 budget lands exactly there
  // just under full width drops exactly the stale pct (ladder step 1)
  const l = layoutStrip(rollups, { maxWidth: wide.width - 1 });
  const texts = ofKind(l, 'text');
  assert.equal(texts.length, 2, 'fresh percents survive');
  assert.ok(texts.every((t) => t.tool !== 'Gemini'), 'stale percent dropped first');
  assert.equal(ofKind(l, 'logo').length, 3, 'stale logo still bright and present');
  assert.equal(ofKind(l, 'ring').length, 1);
  assert.ok(l.width <= wide.width - 1);
});

test('degradation 1: percentages dropped when over maxWidth', () => {
  const rollups = [
    T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'usable', 55), T('Google Flow', 'ready', 91),
  ];
  const wide = layoutStrip(rollups, { maxWidth: 10000 });
  assert.equal(ofKind(wide, 'text').length, 4, 'roomy strip keeps percentages');
  const tight = layoutStrip(rollups, { maxWidth: wide.width - 1 });
  assert.equal(ofKind(tight, 'text').length, 0, 'over budget: percentages go first');
  assert.equal(ofKind(tight, 'logo').length, 4, 'logos and glyphs survive');
  assert.equal(ofKind(tight, 'glyph').length, 4);
  assert.ok(tight.width <= wide.width - 1);
});

test('degradation 2: stale tools collapse to rings only (logo dropped, still visible)', () => {
  const rollups = [
    T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'stale', null, { is_stale: true }),
    T('HeyGen', 'stale', null, { is_stale: true }),
  ];
  const noPct = layoutStrip(rollups, { maxWidth: 10000 });
  // a 300px budget forces past full-stale into rings-only (logos of stale dropped)
  const step2Budget = layoutStrip(rollups, { maxWidth: 300 });
  assert.equal(ofKind(step2Budget, 'ring').length, 2, 'both stale tools still shown as rings');
  assert.equal(ofKind(step2Budget, 'logo').length, 2, 'only fresh tools keep logos');
  assert.ok(step2Budget.width <= 300);
  assert.ok(noPct.width > step2Budget.width);
});

test('degradation 3: +N collapse keeps the roomiest fresh tools', () => {
  const rollups = [
    T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'usable', 55), T('Google Flow', 'ready', 91),
    T('HeyGen', 'stale', null, { is_stale: true }),
  ];
  // collapse to a single fresh tool (the roomiest, use-first) + a '+4' count
  const l = layoutStrip(rollups, { maxWidth: 170 });
  assert.deepEqual(toolOrder(l), ['Google Flow'], 'the roomiest dial survives');
  const plus = l.items.find((i) => i.kind === 'text' && i.tool == null);
  assert.ok(plus, 'a +N item is present');
  assert.equal(plus.value, '+4', 'counts every hidden tool (3 fresh + 1 stale)');
  assert.equal(ofKind(l, 'ring').length, 0, 'stale rings dropped at this stage');
  assert.ok(l.width <= 170);
});

// The strip IS the menu bar item. An empty strip once painted a 1px transparent
// image and cleared the title, so a first run with nothing tracked had nothing
// in the menu bar to click (found on a clean VM, 2026-09-24).
test('nothing to show -> the Tokenburn mark alone, never an empty strip', () => {
  const allHidden = { stripHidden: { 'Codex': true } };
  for (const [input, opts] of [[[], {}], [null, {}], [undefined, {}],
    [[T('DeepSeek API', 'wallet', null)], {}],
    [[T('Codex', 'ready', 70)], { settings: allHidden }]]) {
    const l = layoutStrip(input, opts);
    assert.equal(l.height, 44);
    assert.equal(l.flashing, false);
    assert.equal(l.items.length, 1);
    const [m] = l.items;
    assert.equal(m.kind, 'mark');
    assert.equal(m.mark, TOKENBURN_MARK);
    assert.equal(imageKey(m), markKey(TOKENBURN_MARK));
    assert.ok(l.width > 0 && m.x > 0 && m.x + m.w < l.width, 'padded on both sides');
    assert.ok(m.y >= 0 && m.y + m.h <= 44, 'fits the bar');
  }
});

test('the idle mark paints: the mark image when loaded, a dot when it is not', () => {
  const l = layoutStrip([]);
  const calls = [];
  const ctx = new Proxy({}, { get: (_, k) => (k === 'canvas' ? null : (...a) => calls.push(k)), set: () => true });
  globalThis.OffscreenCanvas ??= class { constructor() {} getContext() { return ctx; } };
  drawStrip(ctx, l, { logoImages: { [markKey(TOKENBURN_MARK)]: {} } });
  assert.ok(calls.includes('drawImage'), 'the mark image is drawn');
  calls.length = 0;
  drawStrip(ctx, l, { logoImages: {} });
  assert.ok(calls.includes('arc') && calls.includes('fill'), 'no image: a dot, still something to click');
});

test('height is always 44 (@2x for the 22pt menu bar), items fit inside it', () => {
  const cases = [
    [T('Claude Code', 'ready', 84, { push: true })],
    [T('A', 'critical', 2), T('B', 'stale', null, { is_stale: true })],
    Array.from({ length: 9 }, (_, i) => T(`Tool ${i}`, 'ready', 90 - i)),
  ];
  for (const rollups of cases) {
    const l = layoutStrip(rollups, { maxWidth: 300 });
    assert.equal(l.height, HEIGHT);
    assert.equal(l.height, 44);
    for (const it of l.items) {
      assert.ok(it.y >= 0 && it.y + it.h <= 44, `${it.kind} vertically inside the strip`);
    }
  }
});

test('fresh and stale logos keep their brand color; monogram is the fallback text', () => {
  const fresh = ofKind(layoutStrip([T('Claude Code', 'ready', 84)]), 'logo')[0];
  assert.equal(fresh.value, 'CL', 'monogram fallback text');
  assert.equal(fresh.color, brandOf('Claude Code'), 'fresh logo keeps its brand color');
  const stale = ofKind(layoutStrip([T('Gemini', 'stale', 62, { is_stale: true })]), 'logo')[0];
  assert.equal(stale.color, brandOf('Gemini'), 'stale logo stays bright in brand color');
  assert.equal(stale.opacity, 1);
});

test('null effective: percent omitted and no glyph (nothing to say) — just the logo', () => {
  const l = layoutStrip([T('Claude Code', 'ready', null)]);
  assert.deepEqual(kinds(l), ['logo']); // no reading -> stale state has an empty glyph
});

test('F1 regression: logoURL resolves through the manifest (colored brand marks), not slugified names', async () => {
  const { logoURL } = await import('../src/strip.js');
  const { LOGOS } = await import('../vendor/logos/manifest.mjs');
  for (const tool of ['Claude Code', 'Claude Enterprise', 'Antigravity', 'Gemini', 'Google Flow', 'Agent Opus'])
    assert.equal(logoURL(tool), `./vendor/logos/${LOGOS[tool]}`, `${tool} must resolve via the manifest`);
  assert.equal(logoURL('Codex'), `./vendor/logos/${LOGOS['ChatGPT']}`); // alias folds to ChatGPT
  assert.equal(logoURL('Some Unknown Tool'), null); // monogram fallback
});

test('F3 regression: wallet/limited pools never appear in the strip, even stale', async () => {
  const { layoutStrip } = await import('../src/strip.js');
  const rollups = [
    { tool: 'Claude Code', status: 'ready', effective: 68, push: false, stale: false },
    { tool: 'Agent Opus', status: 'limited', effective: 100, push: false, stale: true },
    { tool: 'DeepSeek', status: 'wallet', effective: 50, push: false, stale: false },
  ];
  const layout = layoutStrip(rollups);
  const tools = new Set(layout.items.map((i) => i.tool).filter(Boolean));
  assert.ok(tools.has('Claude Code'));
  assert.ok(!tools.has('Agent Opus'), 'limited pool leaked into the strip');
  assert.ok(!tools.has('DeepSeek'), 'wallet pool leaked into the strip');
});

test('F2 regression: derive-shaped stale flag (stale:true, work status) dims in the strip', async () => {
  const { layoutStrip } = await import('../src/strip.js');
  const rollups = [{ tool: 'Codex', status: 'conserve', effective: 35, push: false, stale: true }];
  const layout = layoutStrip(rollups);
  assert.ok(layout.items.some((i) => i.kind === 'ring' && i.tool === 'ChatGPT'),
    'stale work tool must render as a hollow ring');
});

test('strip % follows the per-tool window setting (default 5-hour, not the bottleneck)', () => {
  const rollups = [{
    tool: 'Codex', status: 'conserve', effective: 32, push: false, stale: false,
    five: { reset_kind: 'rolling', used_percent: 15, pct_window_elapsed: 50 },
    week: { reset_kind: 'rolling', used_percent: 68, pct_window_elapsed: 50 },
  }];
  const textOf = (L) => L.items.find(i => i.tool === 'ChatGPT' && i.kind === 'text')?.value;
  const glyphOf = (L) => L.items.find(i => i.tool === 'ChatGPT' && i.kind === 'glyph')?.color;

  const def = layoutStrip(rollups, { settings: {} });
  assert.equal(textOf(def), '85%', 'default must show the 5-hour headroom');
  assert.equal(glyphOf(def), COLORS.ignite, 'behind-pace glyph is blue');

  const wk = layoutStrip(rollups, { settings: { stripWindow: { 'Codex': 'week' } } });
  assert.equal(textOf(wk), '32%', 'weekly override shows the weekly headroom');

  const eff = layoutStrip(rollups, { settings: { stripWindow: { 'Codex': 'effective' } } });
  assert.equal(textOf(eff), '32%', 'most-constrained = the bottleneck');
});

test('stale dimmed % follows the per-tool window setting too (5-hour default, not the bottleneck)', () => {
  const rollups = [{
    tool: 'Codex', status: 'conserve', effective: 32, push: false, stale: true,
    five: { used_percent: 15 },   // 85% left
    week: { used_percent: 68 },   // 32% left
  }];
  const l = layoutStrip(rollups, { settings: {} });
  const text = l.items.find((i) => i.tool === 'ChatGPT' && i.kind === 'text');
  assert.equal(text.value, '85%', 'stale dimmed % uses the same 5-hour window as fresh tools');
  assert.equal(text.opacity, 0.45, 'value still renders dimmed');
  const ring = l.items.find((i) => i.kind === 'ring');
  assert.equal(ring.tool, 'ChatGPT', 'hollow ring unchanged');
  assert.equal(ring.color, COLORS.stale, 'ring color unchanged');

  const wk = layoutStrip(rollups, { settings: { stripWindow: { 'Codex': 'week' } } });
  assert.equal(wk.items.find((i) => i.kind === 'text').value, '32%',
    'weekly override applies to the stale dimmed % as well');
});

test('strip respects the hidden setting (tool vanishes from the bar, still in the popover)', () => {
  const rollups = [
    { tool: 'Codex', status: 'ready', effective: 80, five: { used_percent: 20 } },
    { tool: 'Claude Code', status: 'ready', effective: 70, five: { used_percent: 30 } },
  ];
  const L = layoutStrip(rollups, { settings: { stripHidden: { 'Codex': true } } });
  const logos = new Set(L.items.filter(i => i.kind === 'logo').map(i => i.tool));
  assert.ok(!logos.has('ChatGPT'));
  assert.ok(logos.has('Claude Code'));
});

// ---- interruptions (owner 2026-09-12, Bible #46): overflow mark + renewal badge ----
// alerts = { [tool]: { overflow, renewal, overdue } }, the strip_alerts shape.

const strip = (rollups, alerts, extra = {}) => layoutStrip(rollups, { alerts, ...extra });
const sansOpacity = (l) => l.items.map(({ opacity, ...rest }) => rest);

test('no alerts: the layout is exactly what it was, no mark, no badge, flashing false', () => {
  const rollups = [T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'stale', 62, { is_stale: true })];
  const plain = layoutStrip(rollups);
  assert.equal(plain.flashing, false);
  assert.ok(plain.items.every((i) => i.mark === undefined && i.kind !== 'badge'));
  for (const opts of [
    { alerts: {} }, { alerts: null }, { phase: 'lit' }, { alerts: {}, phase: 'rest' },
    { alerts: { 'Claude Code': { overflow: false, renewal: false, overdue: false } } },
    { alerts: { 'Claude Code': null } },
  ]) assert.deepEqual(layoutStrip(rollups, opts), plain, JSON.stringify(opts));
});

test('overflow: the logo becomes the Tokenburn mark in the state colour, % and glyph unchanged, strip flashes', () => {
  const rollups = [T('Claude Code', 'ready', 84), T('Gemini', 'usable', 55)];
  const l = strip(rollups, { 'Claude Code': { overflow: true } });
  assert.equal(l.flashing, true);
  const cc = l.items.filter((i) => i.tool === 'Claude Code');
  assert.deepEqual(cc.map((i) => i.kind), ['logo', 'text', 'glyph'], 'percent and glyph stay');
  const [logo, text, glyph] = cc;
  assert.equal(logo.mark, 'tokenburn');
  assert.equal(logo.color, COLORS.ready, 'the mark wears the colour the logo would have worn');
  assert.equal(logo.w, 36); assert.equal(logo.h, 36);
  assert.equal(text.value, '84%'); assert.equal(text.opacity, 1); assert.equal(text.color, COLORS.ready);
  assert.equal(glyph.value, '✓'); assert.equal(glyph.opacity, 1);
  const gem = l.items.find((i) => i.tool === 'Gemini' && i.kind === 'logo');
  assert.equal(gem.mark, undefined, 'other tools keep their vendored logo');
  assert.equal(gem.opacity, 1);
});

test('rest vs lit: identical geometry and width, only the overflow mark changes opacity (0.25 -> 1)', () => {
  const rollups = [T('Claude Code', 'ready', 84), T('Gemini', 'usable', 55),
    T('HeyGen', 'stale', 40, { is_stale: true })];
  const alerts = { 'Claude Code': { overflow: true }, Gemini: { renewal: true } };
  const rest = strip(rollups, alerts, { phase: 'rest' });
  const lit = strip(rollups, alerts, { phase: 'lit' });
  assert.deepEqual(strip(rollups, alerts), rest, 'phase defaults to rest (what renderStripPNG returns)');
  assert.equal(rest.width, lit.width, 'frame widths match by construction');
  assert.equal(rest.items.length, lit.items.length);
  assert.deepEqual(sansOpacity(rest), sansOpacity(lit), 'nothing but opacity may differ');
  const diffs = rest.items.map((it, i) => [it, lit.items[i]]).filter(([a, b]) => a.opacity !== b.opacity);
  assert.equal(diffs.length, 1, 'exactly one item differs between frames');
  const [[a, b]] = diffs;
  assert.equal(a.kind, 'logo'); assert.equal(a.mark, 'tokenburn'); assert.equal(a.tool, 'Claude Code');
  assert.equal(a.opacity, 0.25, 'rest frame dims the mark');
  assert.equal(b.opacity, 1, 'lit frame paints it full');
  assert.equal(rest.flashing, true); assert.equal(lit.flashing, true);
});

test('renewal: a 14px brand-orange badge inside the bottom-right of the logo box, identical in both frames', () => {
  const rollups = [T('Claude Code', 'ready', 84)];
  const alerts = { 'Claude Code': { renewal: true, overdue: true } };
  const rest = strip(rollups, alerts, { phase: 'rest' });
  const lit = strip(rollups, alerts, { phase: 'lit' });
  assert.equal(rest.flashing, false, 'a badge never flashes');
  assert.deepEqual(rest, lit, 'badge frames are identical');
  assert.deepEqual(kinds(rest), ['logo', 'badge', 'text', 'glyph'], 'badge paints right after its logo, on top');
  const [logo, badge] = rest.items;
  assert.equal(logo.mark, undefined, 'renewal alone keeps the vendored logo');
  assert.equal(logo.opacity, 1);
  assert.equal(badge.mark, 'tokenburn');
  assert.equal(badge.tool, 'Claude Code');
  assert.equal(badge.w, 14); assert.equal(badge.h, 14);
  assert.equal(badge.color, COLORS.heat, 'the mark wears the brand orange, never a pace colour (owner 2026-09-13)');
  assert.equal(badge.opacity, 1);
  assert.equal(badge.overdue, true);
  assert.equal(badge.x + badge.w, logo.x + logo.w, 'flush with the logo box right edge');
  assert.equal(badge.y + badge.h, logo.y + logo.h, 'flush with the logo box bottom edge');
  assert.ok(badge.x > logo.x && badge.y > logo.y, 'inside the box');
  assert.equal(rest.width, layoutStrip(rollups).width, 'a pinned badge adds no width');
});

test('overflow and renewal on one tool: mark swap plus badge', () => {
  const l = strip([T('Claude Code', 'ready', 84)],
    { 'Claude Code': { overflow: true, renewal: true } }, { phase: 'lit' });
  assert.deepEqual(kinds(l), ['logo', 'badge', 'text', 'glyph']);
  assert.equal(l.items[0].mark, 'tokenburn');
  assert.equal(l.items[0].opacity, 1);
  assert.equal(l.items[1].overdue, false);
  assert.equal(l.flashing, true);
});

test('renewal on a hidden tool or a pool: a standalone badge rides at the end, after stale tools', () => {
  const rollups = [
    T('Claude Code', 'ready', 84),
    T('Codex', 'ready', 70),                       // hidden by settings below
    T('Agent Opus', 'limited', null),              // pool: never rides the strip
    T('Gemini', 'stale', 62, { is_stale: true }),  // stale rides before the loose badges
  ];
  const alerts = { Codex: { renewal: true }, 'Agent Opus': { renewal: true, overdue: true } };
  const l = strip(rollups, alerts, { settings: { stripHidden: { Codex: true } } });
  const badges = ofKind(l, 'badge');
  assert.deepEqual(badges.map((b) => b.tool), ['Agent Opus', 'ChatGPT'],
    'one mark per tool, alias folded, name order');
  assert.ok(!ofKind(l, 'logo').some((i) => i.tool === 'ChatGPT' || i.tool === 'Agent Opus'),
    'neither tool got a logo');
  const last = l.items.filter((i) => i.kind !== 'badge').at(-1);
  assert.equal(last.kind, 'ring', 'the stale ring is the last non-badge item');
  assert.ok(badges.every((b) => b.x > last.x + last.w), 'badges ride after the stale ring');
  assert.ok(badges[1].x >= badges[0].x + badges[0].w, 'standalone badges do not overlap');
  for (const b of badges) {
    assert.equal(b.w, 14); assert.equal(b.h, 14);
    assert.equal(b.color, COLORS.heat); assert.equal(b.mark, 'tokenburn');
    assert.equal(b.y, Math.round((44 - 14) / 2), 'standalone badge is vertically centred');
  }
  assert.equal(badges[0].overdue, true); assert.equal(badges[1].overdue, false);
  assert.ok(l.width > badges[1].x + badges[1].w, 'width covers the badges plus padding');
  assert.equal(l.flashing, false);
});

test('every tool hidden: a due review still yields a badge-only strip; a hidden overflow draws nothing', () => {
  const rollups = [T('Claude Code', 'ready', 84)];
  const hidden = { settings: { stripHidden: { 'Claude Code': true } } };
  const l = strip(rollups, { 'Claude Code': { renewal: true } }, hidden);
  assert.deepEqual(kinds(l), ['badge']);
  assert.equal(l.items[0].tool, 'Claude Code');
  assert.ok(l.width > 0);
  assert.equal(l.height, 44);
  // TT-086 (Sean 2026-09-19): an overflow survives a display preference too.
  // The hidden tool rides as the standalone flashing Tokenburn mark, dim in the
  // rest frame and full in the lit one, same width in both.
  const rest = strip(rollups, { 'Claude Code': { overflow: true } }, hidden);
  assert.deepEqual(kinds(rest), ['logo']);
  assert.equal(rest.items[0].tool, 'Claude Code');
  assert.equal(rest.items[0].mark, 'tokenburn');
  assert.equal(rest.items[0].opacity, 0.25);
  assert.equal(rest.flashing, true);
  const lit = strip(rollups, { 'Claude Code': { overflow: true } }, { ...hidden, phase: 'lit' });
  assert.equal(lit.items[0].opacity, 1);
  assert.equal(lit.width, rest.width, 'the flash never changes the width');
  // Both alerts on one hidden tool: one mark with the badge pinned in its corner, not two marks.
  const both = strip(rollups, { 'Claude Code': { overflow: true, renewal: true } }, hidden);
  assert.deepEqual(kinds(both), ['logo', 'badge']);
  assert.equal(both.items[1].x, both.items[0].x + 36 - 14);
});

test('alert keys fold through the display alias like rollups do (Codex and ChatGPT are one tool)', () => {
  const rollups = [T('Codex', 'ready', 70)];
  for (const key of ['Codex', 'ChatGPT']) {
    const l = strip(rollups, { [key]: { overflow: true } });
    assert.equal(l.items[0].tool, 'ChatGPT');
    assert.equal(l.items[0].mark, 'tokenburn', `${key} must reach the ChatGPT logo`);
  }
  const both = strip(rollups, { Codex: { overflow: true }, ChatGPT: { renewal: true } });
  assert.equal(both.items[0].mark, 'tokenburn');
  assert.equal(both.items[1].kind, 'badge');
  assert.equal(ofKind(both, 'badge').length, 1, 'two names, one tool, one badge');
});

test('degradation: a badge whose logo the ladder dropped goes standalone rather than vanishing', () => {
  const rollups = [
    T('Claude Code', 'ready', 84), T('Codex', 'conserve', 35),
    T('Gemini', 'stale', null, { is_stale: true }),
    T('HeyGen', 'stale', null, { is_stale: true }),
  ];
  const alerts = { Gemini: { renewal: true } };
  const roomy = strip(rollups, alerts, { maxWidth: 10000 });
  const pinned = ofKind(roomy, 'badge');
  const gemLogo = roomy.items.find((i) => i.kind === 'logo' && i.tool === 'Gemini');
  assert.equal(pinned.length, 1);
  assert.equal(pinned[0].x + pinned[0].w, gemLogo.x + gemLogo.w, 'roomy: badge pinned to the stale logo');
  // the same 300px budget the ring-only test uses: stale logos are gone
  const rings = strip(rollups, alerts, { maxWidth: 300 });
  assert.equal(ofKind(rings, 'logo').filter((i) => i.tool === 'Gemini').length, 0, 'stale logo dropped');
  const loose = ofKind(rings, 'badge');
  assert.equal(loose.length, 1);
  assert.equal(loose[0].tool, 'Gemini');
  const lastOther = rings.items.filter((i) => i.kind !== 'badge').at(-1);
  assert.ok(loose[0].x > lastOther.x + lastOther.w, 'rides after the last ring');
  assert.ok(rings.width <= 300, 'standalone badge counted in the width budget');
  // +N collapse: a hidden fresh tool's badge also goes standalone, after the +N
  const tight = strip(rollups, { Codex: { renewal: true } }, { maxWidth: 170 });
  const plus = tight.items.find((i) => i.kind === 'text' && i.tool == null);
  const b = ofKind(tight, 'badge');
  assert.ok(plus, '+N still present');
  assert.equal(b.length, 1);
  assert.equal(b[0].tool, 'ChatGPT');
  assert.ok(b[0].x > plus.x + plus.w, 'badge is the last thing on the strip');
});

test('degradation: the +N collapse never cuts an overflowing tool, so its mark keeps flashing', () => {
  // Six fresh tools overrun the default 560px budget by one logo. The
  // overflowing tool reads 0%, so use-first order puts it last: exactly where
  // the collapse cuts. The mark IS the interruption (owner 2026-09-12, Bible
  // #46), so the ladder pins that tool and cuts the next roomiest instead.
  const six = [
    T('Claude Code', 'critical', 0), T('Gemini', 'ready', 90), T('Google Flow', 'ready', 80),
    T('HeyGen', 'ready', 70), T('ChatGPT', 'ready', 60), T('Tool X', 'ready', 50),
  ];
  const plain = layoutStrip(six);
  assert.deepEqual(ofKind(plain, 'logo').map((i) => i.tool),
    ['Gemini', 'Google Flow', 'HeyGen', 'ChatGPT', 'Tool X'], 'with no alert the 0% tool is the one cut');
  assert.equal(plain.flashing, false);

  const alerts = { 'Claude Code': { overflow: true } };
  const l = layoutStrip(six, { alerts });
  assert.ok(l.width <= 560, 'still inside the budget');
  const logos = ofKind(l, 'logo');
  assert.deepEqual(logos.map((i) => i.tool),
    ['Gemini', 'Google Flow', 'HeyGen', 'ChatGPT', 'Claude Code'], 'use-first order kept; the next roomiest tool is cut instead');
  const cc = logos.at(-1);
  assert.equal(cc.mark, 'tokenburn');
  assert.equal(cc.opacity, 0.25);
  assert.ok(ofKind(l, 'glyph').some((g) => g.tool === 'Claude Code'), 'its state glyph rides too');
  assert.equal(l.items.find((i) => i.kind === 'text' && i.tool == null)?.value, '+1');
  assert.equal(l.flashing, true);
  const lit = layoutStrip(six, { alerts, phase: 'lit' });
  assert.equal(lit.width, l.width, 'frames differ only in the mark opacity');
  assert.equal(ofKind(lit, 'logo').at(-1).opacity, 1);

  // an overflowing tool already inside the kept prefix costs no extra slot
  const first = layoutStrip(six, { alerts: { Gemini: { overflow: true } } });
  assert.deepEqual(ofKind(first, 'logo').map((i) => i.tool),
    ['Gemini', 'Google Flow', 'HeyGen', 'ChatGPT', 'Tool X']);
  assert.equal(ofKind(first, 'logo')[0].mark, 'tokenburn');
  assert.equal(first.width, plain.width);
  assert.equal(first.flashing, true);
});

test('the loader resolves the Tokenburn mark as a fixed entry off the manifest, and the vendored asset is a 72px RGBA PNG', async () => {
  const { logoURL, markKey, TOKENBURN_MARK, imageKey } = await import('../src/strip.js');
  const { LOGOS } = await import('../vendor/logos/manifest.mjs');
  const { readFileSync } = await import('node:fs');
  assert.equal(TOKENBURN_MARK, 'tokenburn');
  const url = logoURL(markKey(TOKENBURN_MARK));
  assert.equal(url, './vendor/brand/tokenburn-mark-white.png');
  assert.ok(!Object.values(LOGOS).includes('tokenburn-mark-white.png'), 'no manifest change');
  assert.equal(logoURL('Claude Code'), `./vendor/logos/${LOGOS['Claude Code']}`, 'tools still go via the manifest');
  // the asset itself: PNG signature, IHDR 72x72, colour type 6 (RGBA) so the tint has alpha to bite on
  const buf = readFileSync(new URL('../' + url.slice(2), import.meta.url));
  assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(buf.readUInt32BE(16), 72, 'width');
  assert.equal(buf.readUInt32BE(20), 72, 'height');
  assert.equal(buf[24], 8, 'bit depth');
  assert.equal(buf[25], 6, 'colour type 6 = RGBA');
  // marked items resolve to the mark key; plain logos to the tool; text to nothing
  const l = layoutStrip([T('Claude Code', 'ready', 84)], { alerts: { 'Claude Code': { overflow: true, renewal: true } } });
  assert.equal(imageKey(l.items[0]), 'mark:tokenburn');
  assert.equal(imageKey(l.items[1]), 'mark:tokenburn');
  assert.equal(imageKey(l.items[2]), null);
  assert.equal(imageKey(layoutStrip([T('Claude Code', 'ready', 84)]).items[0]), 'Claude Code');
});

test('Claude Enterprise renders white-in-orange mark with E tag and pace-colored glyph', async () => {
  const { logoURL } = await import('../src/strip.js');
  assert.equal(logoURL('Claude Enterprise'), './vendor/logos/claude-enterprise-color.svg');
  const l = layoutStrip([T('Claude Enterprise', 'ready', 90)]);
  assert.deepEqual(kinds(l), ['logo', 'tag', 'text', 'glyph']);
  const [logo, tag, text, glyph] = l.items;
  assert.equal(tag.value, 'E');
  assert.equal(logo.color, brandOf('Claude Enterprise'));
  assert.equal(text.color, COLORS.ready);
  assert.equal(glyph.color, COLORS.ready);
  assert.ok(logo.x + logo.w < tag.x && tag.x + tag.w < text.x && text.x < glyph.x);
});

test('brand colors stay distinct across Claude Code, Antigravity, and ChatGPT when all are on pace', () => {
  const l = layoutStrip([
    T('Claude Code', 'ready', 80),
    T('Antigravity', 'ready', 85),
    T('ChatGPT', 'ready', 90),
  ]);
  const logos = ofKind(l, 'logo');
  assert.equal(logos.length, 3);
  const colors = new Set(logos.map((i) => i.color));
  assert.equal(colors.size, 3, 'each service keeps its own distinct brand color');
  for (const g of ofKind(l, 'glyph')) assert.equal(g.color, COLORS.ready);
});

test('drawStrip paints normal product logos natively without source-atop tinting; overflow marks still tint', () => {
  const ops = [];
  const makeCtx = () => new Proxy({}, {
    get: (_, k) => (k === 'canvas' ? null : (...a) => ops.push([k, ...a])),
    set: (_, k, v) => { ops.push(['set', k, v]); return true; },
  });
  const normal = layoutStrip([T('Claude Code', 'ready', 84)]);
  drawStrip(makeCtx(), normal, { logoImages: { 'Claude Code': {} } });
  assert.ok(!ops.some(([k, p, v]) => k === 'set' && p === 'globalCompositeOperation' && v === 'source-atop'));
  ops.length = 0;
  const overflow = layoutStrip([T('Claude Code', 'ready', 84)], { alerts: { 'Claude Code': { overflow: true } } });
  drawStrip(makeCtx(), overflow, { logoImages: { [markKey(TOKENBURN_MARK)]: {} } });
  assert.ok(ops.some(([k, p, v]) => k === 'set' && p === 'globalCompositeOperation' && v === 'source-atop'));
});
