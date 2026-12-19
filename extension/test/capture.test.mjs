// The pure half of "Capture this page": which tool a page belongs to, what the
// store is sent, which tracked numbers become readings, and when a captured
// page with a timer is due to be read again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REFRESH_CHOICES, refreshMinutes, originPattern, pageSource, suggestTool,
  observationRows, readingsFromTracked, recipesDue, recipeForTool,
} from '../src/lib/capture.js';

test('the interval is off by default, one of four choices, never under 30 minutes', () => {
  assert.deepEqual(REFRESH_CHOICES, [30, 60, 120, 240]);
  assert.equal(refreshMinutes(undefined), null);
  assert.equal(refreshMinutes(''), null);
  assert.equal(refreshMinutes('off'), null);
  assert.equal(refreshMinutes(0), null);
  assert.equal(refreshMinutes('60'), 60);
  assert.equal(refreshMinutes(240), 240);
  assert.equal(refreshMinutes(15), 30, 'under the floor rounds up to it');
  assert.equal(refreshMinutes(90), 120, 'between choices rounds up to the next');
  assert.equal(refreshMinutes(1000), 240);
});

test('the permission asked for is that one site, https only', () => {
  assert.equal(originPattern('https://app.lumen.example/billing?tab=plan#top'), 'https://app.lumen.example/*');
  assert.equal(originPattern('http://insecure.example/usage'), null);
  assert.equal(originPattern('chrome://extensions'), null);
  assert.equal(originPattern('not a url'), null);
});

test('the source name is the page host', () => {
  assert.equal(pageSource('lumen.example'), 'page: lumen.example');
});

const TOOLS = [
  { id: 't1', name: 'Lumen Studio', catalog_id: 'c1', is_active: true },
  { id: 't2', name: 'Orbit', catalog_id: null, is_active: true },
  { id: 't3', name: 'Grok', catalog_id: 'c3', is_active: true },
];
const CATALOG = [
  { id: 'c1', slug: 'lumen', name: 'Lumen Studio', docs_url: 'https://lumen.example/docs' },
  { id: 'c3', slug: 'grok', name: 'Grok', docs_url: 'https://x.ai/grok' },
];

test('a page is matched to a tool by a saved page first, then the catalog address, then the name', () => {
  const recipes = [{ tool_id: 't2', url: 'https://orbit.example/usage' }];
  assert.equal(suggestTool('orbit.example', TOOLS, CATALOG, recipes), 't2', 'a page saved before');
  assert.equal(suggestTool('app.lumen.example', TOOLS, CATALOG, []), 't1', 'same site as the catalog docs');
  assert.equal(suggestTool('grok.com', TOOLS, CATALOG, []), 't3', 'the tool name is in the host');
  assert.equal(suggestTool('unknown.example', TOOLS, CATALOG, []), null, 'no guess beats a wrong guess');
  assert.equal(suggestTool('', TOOLS, CATALOG, []), null);
});

test('only path, kind, label and value go to the store', () => {
  const rows = observationRows([{ path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 3 }, extra: 'x' }]);
  assert.deepEqual(rows, [{ path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 3 } }]);
});

test('each tracked number becomes a reading; a found one does not', () => {
  const tracked = [
    { path: 'credits left', kind: 'balance', status: 'tracked', bucket_id: 'b1', value: { amount: 310, role: 'remaining' } },
    { path: 'weekly limit', kind: 'window', status: 'tracked', bucket_id: 'b2', value: { percent: 18, resets_at: '2026-12-21T09:00:00.000Z' } },
    { path: 'plan', kind: 'plan', status: 'found', bucket_id: null, value: { text: 'Creator' } },
    { path: 'gone', kind: 'balance', status: 'tracked', bucket_id: null, value: { amount: 1 } },
  ];
  const rows = readingsFromTracked(tracked, { measuredAt: '2026-12-19T10:00:00.000Z', source: 'page: lumen.example' });
  assert.deepEqual(rows, [
    { bucket_id: 'b1', measured_at: '2026-12-19T10:00:00.000Z', via: 'browser_extension', confidence: 'scraped', raw: { observed: 'credits left' }, remaining_amount: 310 },
    { bucket_id: 'b2', used_percent: 18, resets_at: '2026-12-21T09:00:00.000Z', measured_at: '2026-12-19T10:00:00.000Z', via: 'browser_extension', confidence: 'scraped', raw: { observed: 'weekly limit' } },
  ]);
});

test('a tracked number the page did not show this time writes nothing', () => {
  // record_observations hands back tracked rows with their last value; only a
  // path the page showed on this read may be written, or an old number would
  // be stamped as new.
  const tracked = [{ path: 'credits left', kind: 'balance', status: 'tracked', bucket_id: 'b1', value: { amount: 310 } }];
  const rows = readingsFromTracked(tracked, { measuredAt: 'x', source: 'page: a', shownPaths: new Set(['other']) });
  assert.deepEqual(rows, []);
});

test('a page with a timer is due once its interval has passed; a page without one never is', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const recipes = [
    { id: 'r1', url: 'https://a.example/u', refresh_minutes: 60, last_run_at: '2026-12-19T10:59:00Z' },
    { id: 'r2', url: 'https://b.example/u', refresh_minutes: 60, last_run_at: '2026-12-19T11:30:00Z' },
    { id: 'r3', url: 'https://c.example/u', refresh_minutes: null, last_run_at: null },
    { id: 'r4', url: 'https://d.example/u', refresh_minutes: 30, last_run_at: null },
  ];
  assert.deepEqual(recipesDue(recipes, now).map((r) => r.id), ['r1', 'r4']);
});

test('a due check allows a minute of slack so a 60 minute alarm does not skip a turn', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const r = [{ id: 'r', url: 'https://a.example/u', refresh_minutes: 60, last_run_at: '2026-12-19T11:00:30Z' }];
  assert.deepEqual(recipesDue(r, now).map((x) => x.id), ['r']);
});

test('the saved page for a tool, if there is one', () => {
  const recipes = [{ id: 'r1', tool_id: 't1' }, { id: 'r2', tool_id: 't2' }];
  assert.equal(recipeForTool(recipes, 't2').id, 'r2');
  assert.equal(recipeForTool(recipes, 't9'), null);
});

test('the manifest asks for the click-granted tab and nothing wider up front', async () => {
  const { readFileSync } = await import('node:fs');
  const m = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(m.permissions.includes('activeTab'));
  assert.ok(m.permissions.includes('scripting'));
  // Any site is optional: Chrome asks for one site when a timer is turned on.
  assert.ok(m.optional_host_permissions.includes('https://*/*'));
  for (const h of m.host_permissions) assert.ok(!/^\*|<all_urls>|^https:\/\/\*\//.test(h), `no blanket site access: ${h}`);
  assert.ok(!m.permissions.includes('tabs'), 'activeTab is enough; no reading every tab address');
});

test('a proposal reads as a short line in the popup', async () => {
  const { describeProposal, describeRun } = await import('../src/lib/capture.js');
  assert.equal(describeProposal({ kind: 'window', value: { percent: 18 } }), '18% used');
  assert.equal(describeProposal({ kind: 'balance', value: { amount: 310, role: 'remaining' } }), '310 left');
  assert.equal(describeProposal({ kind: 'balance', value: { amount: 12.5, role: 'used', currency: 'USD' } }), '$12.50 used');
  assert.equal(describeProposal({ kind: 'balance', value: { amount: 500, role: 'limit' } }), '500 limit');
  assert.equal(describeProposal({ kind: 'count', value: { amount: 2, role: 'remaining' } }), '2 left');
  assert.equal(describeProposal({ kind: 'plan', value: { text: 'Creator' } }), 'Creator');
  assert.equal(describeProposal({ kind: 'price', value: { amount: 20, currency: 'USD' } }), '$20.00');
  const at = new Date(2027, 0, 3, 12, 0).toISOString();
  assert.equal(describeProposal({ kind: 'renewal', value: { at } }), new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  // The row status in Captured pages.
  const now = Date.parse('2026-12-19T12:00:00Z');
  assert.equal(describeRun({ last_status: null, last_run_at: null }, now), 'not read yet');
  assert.equal(describeRun({ last_status: 'signed_out', last_run_at: '2026-12-19T11:00:00Z' }, now), 'signed out');
  assert.equal(describeRun({ last_status: 'nothing_found', last_run_at: '2026-12-19T11:00:00Z' }, now), 'nothing found');
  assert.equal(describeRun({ last_status: 'ok', last_run_at: '2026-12-19T09:00:00Z' }, now), 'read 3h ago');
});
