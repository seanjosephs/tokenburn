// "Capture this page", through the real service worker under a chrome.* stub,
// against the saved fixture pages. What this pins: the page is read only on
// the click, a signed-out page writes no reading, only tracked numbers become
// readings, a timer is off until someone turns it on and then reads the page
// in a background tab, and nothing goes anywhere but the loopback store.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

let storage = {};
const listeners = {};
let alarms = {};
let page = null;              // what executeScript reads from the tab
let granted = new Set();      // origins the person allowed
let opened = [];
let removed = [];
const updatedListeners = new Set();

globalThis.chrome = {
  storage: { local: {
    async get(key) { return key in storage ? { [key]: storage[key] } : {}; },
    async set(obj) { Object.assign(storage, structuredClone(obj)); },
    async remove(keys) { for (const k of [].concat(keys)) delete storage[k]; },
  } },
  action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
  alarms: {
    async create(name, info) { alarms[name] = info; },
    async clear(name) { delete alarms[name]; },
    onAlarm: { addListener(fn) { listeners.alarm = fn; } },
  },
  tabs: {
    async create({ url }) {
      const id = 100 + opened.length;
      opened.push({ id, url });
      // The page finishes loading a moment later.
      setTimeout(() => { for (const fn of [...updatedListeners]) fn(id, { status: 'complete' }, { id, url }); }, 1);
      return { id, url };
    },
    async remove(id) { removed.push(id); },
    onUpdated: {
      addListener(fn) { updatedListeners.add(fn); },
      removeListener(fn) { updatedListeners.delete(fn); },
    },
  },
  scripting: {
    async executeScript({ target }) {
      if (!page) throw new Error('Cannot access contents of the page');
      return [{ result: { ...page, tabId: target.tabId } }];
    },
  },
  permissions: {
    async contains({ origins }) { return origins.every((o) => granted.has(o)); },
    async remove({ origins }) { for (const o of origins) granted.delete(o); return true; },
    onAdded: { addListener(fn) { listeners.permissionsAdded = fn; } },
  },
  runtime: {
    onMessage: { addListener(fn) { listeners.message = fn; } },
    onInstalled: { addListener(fn) { listeners.installed = fn; } },
  },
};

// A small stand-in for the store's REST surface: tools, catalog, recipes,
// record_observations, readings. Every call is kept to check where it went.
let calls = [];
let db;
const json = (body, status = 200) => ({ status, body });
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url, init });
  const u = new URL(url);
  const body = init.body ? JSON.parse(init.body) : null;
  let r;
  if (u.pathname === '/rest/v1/tools') r = json(db.tools);
  else if (u.pathname === '/rest/v1/tool_catalog') r = json(db.catalog);
  else if (u.pathname === '/rest/v1/page_recipes' && (init.method ?? 'GET') === 'GET') r = json(db.recipes);
  else if (u.pathname === '/rest/v1/page_recipes' && init.method === 'DELETE') {
    const id = u.searchParams.get('id').replace(/^eq\./, '');
    db.recipes = db.recipes.filter((x) => x.id !== id);
    r = json([]);
  } else if (u.pathname === '/rest/v1/rpc/save_page_recipe') {
    let rec = db.recipes.find((x) => x.tool_id === body.p_tool_id);
    const clean = body.p_url.split(/[?#]/)[0];
    if (!rec) { rec = { id: `r${db.recipes.length + 1}`, tool_id: body.p_tool_id, last_run_at: null, last_status: null }; db.recipes.push(rec); }
    Object.assign(rec, { url: clean, refresh_minutes: body.p_refresh_minutes });
    r = json([rec]);
  } else if (u.pathname === '/rest/v1/rpc/mark_page_recipe_run') {
    const rec = db.recipes.find((x) => x.id === body.p_id);
    Object.assign(rec, { last_run_at: new Date().toISOString(), last_status: body.p_status });
    r = json([rec]);
  } else if (u.pathname === '/rest/v1/rpc/record_observations') {
    db.observed.push(body);
    r = json(db.tracked.filter((t) => body.p_rows.some((row) => row.path === t.path))
      .map((t) => ({ ...t, value: body.p_rows.find((row) => row.path === t.path).value })));
  } else if (u.pathname === '/rest/v1/readings') {
    db.readings.push(...body);
    r = json(body);
  } else r = json([]);
  return { ok: r.status < 400, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) };
};

await import('../src/background/service-worker.js');
const send = (msg) => new Promise((resolve) => listeners.message(msg, {}, resolve));

const CREDITS = { text: fixture('page-credits.txt'), title: 'Billing · Lumen Studio', url: 'https://app.lumen.example/billing?tab=plan#top' };
const SIGNED_OUT = { text: fixture('page-signed-out.html'), title: 'Sign in · Orbit', url: 'https://orbit.example/usage' };

beforeEach(() => {
  storage = { config: { url: 'http://127.0.0.1:6601' } };
  alarms = {}; page = null; granted = new Set(); opened = []; removed = []; calls = [];
  db = {
    tools: [
      { id: 't1', name: 'Lumen Studio', provider: 'Lumen', is_active: true, catalog_id: null },
      { id: 't2', name: 'Orbit', provider: 'Orbit', is_active: true, catalog_id: null },
    ],
    catalog: [],
    recipes: [],
    tracked: [],
    observed: [],
    readings: [],
  };
});

test('reading the open page proposes what it shows, names the likely tool, and stores nothing yet', async () => {
  page = CREDITS;
  const r = await send({ type: 'tokentool:capture-read', tabId: 7 });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.host, 'app.lumen.example');
  assert.equal(r.url, CREDITS.url);
  assert.deepEqual(r.proposals.map((p) => p.path), ['credits left', 'plan', 'price per month', 'renews']);
  assert.equal(r.suggested, 't1');
  assert.deepEqual(r.tools.map((t) => t.id), ['t1', 't2']);
  assert.equal(db.recipes.length, 0);
  assert.equal(db.observed.length, 0);
  assert.equal(db.readings.length, 0);
  // The page text never leaves the worker: not in the answer, not in a request.
  assert.ok(!JSON.stringify(r).includes('jane'), 'no name or address in the answer');
  assert.ok(!calls.some((c) => String(c.init.body ?? '').includes('Jane')));
});

test('a page Chrome will not let us read says so', async () => {
  page = null;
  const r = await send({ type: 'tokentool:capture-read', tabId: 7 });
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot be read/i);
});

test('not connected: the read says so and nothing is sent', async () => {
  storage = {};
  page = CREDITS;
  const r = await send({ type: 'tokentool:capture-read', tabId: 7 });
  assert.equal(r.notConnected, true);
  assert.equal(calls.length, 0);
});

test('first capture saves the page on manual refresh and keeps the numbers as found', async () => {
  page = CREDITS;
  const read = await send({ type: 'tokentool:capture-read', tabId: 7 });
  const r = await send({ type: 'tokentool:capture-save', toolId: 't1', url: read.url, read });
  assert.equal(r.ok, true);
  assert.equal(r.wrote, 0, 'nothing is tracked yet, so no reading');
  assert.equal(r.found, 4);
  assert.deepEqual(db.recipes.map(({ tool_id, url, refresh_minutes, last_status }) => ({ tool_id, url, refresh_minutes, last_status })),
    [{ tool_id: 't1', url: 'https://app.lumen.example/billing', refresh_minutes: null, last_status: 'ok' }]);
  assert.equal(db.observed[0].p_source, 'page: app.lumen.example');
  assert.equal(db.observed[0].p_tool_id, 't1');
  assert.deepEqual(Object.keys(db.observed[0].p_rows[0]).sort(), ['kind', 'label', 'path', 'value']);
  assert.equal(alarms['tokentool-page-recipes'], undefined, 'no timer unless asked');
});

test('once a number is tracked, capturing again writes it as a reading', async () => {
  page = CREDITS;
  db.tracked = [{ path: 'credits left', kind: 'balance', status: 'tracked', bucket_id: 'b-credits' }];
  const read = await send({ type: 'tokentool:capture-read', tabId: 7 });
  const r = await send({ type: 'tokentool:capture-save', toolId: 't1', url: read.url, read });
  assert.equal(r.wrote, 1);
  assert.equal(db.readings[0].bucket_id, 'b-credits');
  assert.equal(db.readings[0].remaining_amount, 310);
  assert.equal(db.readings[0].via, 'browser_extension');
  assert.equal(db.readings[0].confidence, 'scraped');
});

test('a signed-out page writes no reading and saves no page', async () => {
  page = SIGNED_OUT;
  const read = await send({ type: 'tokentool:capture-read', tabId: 7 });
  assert.equal(read.status, 'signed_out');
  assert.deepEqual(read.proposals, []);
  const r = await send({ type: 'tokentool:capture-save', toolId: 't2', url: read.url, read });
  assert.equal(r.ok, true);
  assert.equal(r.signedOut, true);
  assert.equal(db.recipes.length, 0);
  assert.equal(db.observed.length, 0);
  assert.equal(db.readings.length, 0);
});

test('the captured pages list carries the tool name', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: null, last_run_at: null, last_status: null }];
  const r = await send({ type: 'tokentool:recipes' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.recipes.map((x) => [x.id, x.toolName, x.host]), [['r1', 'Orbit', 'orbit.example']]);
});

test('turning a timer on needs the site allowed first, then starts the alarm; off stops it', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: null, last_run_at: null, last_status: null }];
  let r = await send({ type: 'tokentool:recipe-refresh', recipeId: 'r1', minutes: 60 });
  assert.equal(r.ok, false);
  assert.match(r.error, /allow/i);
  assert.equal(db.recipes[0].refresh_minutes, null);

  granted.add('https://orbit.example/*');
  r = await send({ type: 'tokentool:recipe-refresh', recipeId: 'r1', minutes: 60 });
  assert.equal(r.ok, true);
  assert.equal(db.recipes[0].refresh_minutes, 60);
  assert.deepEqual(alarms['tokentool-page-recipes'], { periodInMinutes: 30 });

  r = await send({ type: 'tokentool:recipe-refresh', recipeId: 'r1', minutes: null });
  assert.equal(db.recipes[0].refresh_minutes, null);
  assert.equal(alarms['tokentool-page-recipes'], undefined, 'no page has a timer, so no alarm');
});

test('a due page is read in a background tab that closes, and its tracked number is written', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't1', url: 'https://app.lumen.example/billing', refresh_minutes: 60, last_run_at: null, last_status: null }];
  db.tracked = [{ path: 'credits left', kind: 'balance', status: 'tracked', bucket_id: 'b-credits' }];
  granted.add('https://app.lumen.example/*');
  page = CREDITS;
  const r = await send({ type: 'tokentool:recipes-run-due' });
  assert.equal(r.ok, true);
  assert.deepEqual(opened.map((o) => o.url), ['https://app.lumen.example/billing']);
  assert.deepEqual(removed, [opened[0].id], 'the tab is closed once read');
  assert.equal(db.readings.length, 1);
  assert.equal(db.recipes[0].last_status, 'ok');
  assert.ok(storage.scheduledWakeLog.some((e) => e.tool === 'Lumen Studio' && e.ok));
});

test('a due page that comes back signed out is marked so and writes nothing', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: 30, last_run_at: null, last_status: 'ok' }];
  db.tracked = [{ path: 'credits left', kind: 'balance', status: 'tracked', bucket_id: 'b' }];
  granted.add('https://orbit.example/*');
  page = SIGNED_OUT;
  await send({ type: 'tokentool:recipes-run-due' });
  assert.equal(db.recipes[0].last_status, 'signed_out');
  assert.equal(db.readings.length, 0);
  assert.equal(db.observed.length, 0, 'a signed-out read does not touch what was found before');
});

test('a due page whose site permission was taken back is not opened', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: 30, last_run_at: null, last_status: null }];
  page = CREDITS;
  await send({ type: 'tokentool:recipes-run-due' });
  assert.equal(opened.length, 0);
  assert.ok(storage.scheduledWakeLog.some((e) => e.ok === false && /allow/i.test(e.note)));
});

test('forgetting a page removes it and gives back its site permission', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: 60, last_run_at: null, last_status: null }];
  granted.add('https://orbit.example/*');
  alarms['tokentool-page-recipes'] = { periodInMinutes: 30 };
  const r = await send({ type: 'tokentool:recipe-forget', recipeId: 'r1' });
  assert.equal(r.ok, true);
  assert.equal(db.recipes.length, 0);
  assert.equal(granted.size, 0);
  assert.equal(alarms['tokentool-page-recipes'], undefined);
});

test('every request goes to the loopback store and nowhere else', async () => {
  page = CREDITS;
  db.recipes = [{ id: 'r1', tool_id: 't1', url: 'https://app.lumen.example/billing', refresh_minutes: 60, last_run_at: null, last_status: null }];
  granted.add('https://app.lumen.example/*');
  const read = await send({ type: 'tokentool:capture-read', tabId: 7 });
  await send({ type: 'tokentool:capture-save', toolId: 't1', url: read.url, read });
  await send({ type: 'tokentool:recipes-run-due' });
  assert.ok(calls.length > 0);
  for (const c of calls) assert.ok(c.url.startsWith('http://127.0.0.1:6601/'), c.url);
});

test('if Chrome closes the popup while asking, the timer still starts once the site is allowed', async () => {
  db.recipes = [{ id: 'r1', tool_id: 't2', url: 'https://orbit.example/usage', refresh_minutes: null, last_run_at: null, last_status: null }];
  const r = await send({ type: 'tokentool:recipe-refresh', recipeId: 'r1', minutes: 120 });
  assert.equal(r.needsPermission, 'https://orbit.example/*');
  // The popup is gone; Chrome reports the grant to the worker.
  granted.add('https://orbit.example/*');
  await listeners.permissionsAdded({ origins: ['https://orbit.example/*'] });
  assert.equal(db.recipes[0].refresh_minutes, 120);
  assert.deepEqual(alarms['tokentool-page-recipes'], { periodInMinutes: 30 });
  assert.equal(storage.pendingTimer, undefined);
});
