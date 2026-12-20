// Tokenburn — MV3 service worker (module).
// Receives captured payloads from the content scripts, maps them through the
// pure parsers to reader rows (docs/CONNECTOR-CONTRACT.md), change-detects
// against chrome.storage.local, and writes to Tokenburn's store on this Mac
// over loopback. The store has no account and no key, so there is nothing to
// sign in to: being connected means knowing its loopback address.

import { parseGeminiUsage } from '../lib/gemini.js';
import { parseFlowCredits } from '../lib/flow.js';
import { parseHeyGenCredits } from '../lib/heygen.js';
import { parseOpusCredits } from '../lib/opus.js';
import { buildRow, readingKey, shouldWrite } from '../lib/rows.js';
import {
  bucketMap, insertReadings, bucketStatus, isLoopback, LOCAL_URL,
  listTools, listCatalog, listRecipes, recordObservations, savePageRecipe,
  markPageRecipeRun, deletePageRecipe,
} from '../lib/store.js';
import { readPage } from '../lib/generic.js';
import {
  RECIPE_ALARM_NAME, RECIPE_ALARM_MINUTES, refreshMinutes, originPattern, pageSource,
  suggestTool, observationRows, readingsFromTracked, recipesDue,
} from '../lib/capture.js';
import {
  WAKE_ALARM_NAME, POST_RESET_ALARM_NAME, WAKE_INTERVAL_MINUTES, WAKE_TAB_LIFETIME_MS,
  WAKE_TARGETS, appendWakeLog, postResetWakeTime,
} from '../lib/scheduled-wake.js';

// Half the staleness horizon (views flag is_stale at 3x the 300s default cadence).
const HEARTBEAT_MS = 450_000;
const BUCKET_MAP_TTL_MS = 60 * 60 * 1000;

// chrome.storage.local layout:
//   config             { url } — the store's loopback address; nothing else
//   lastWritten        { [slug::label]: { ...metrics, resets_at, measured_at, writtenAt } }
//   lastSeen           { [slug::label]: { reading fields, seenAt, wrote, note } }
//   bucketCache        { entries: { [slug::label]: uuid }, at }
//   status             { state: 'ok'|'not_configured'|'error', message, at }
//   scheduledWakeEnabled boolean — TT-034, ON by default; opens brief hourly
//                          background tabs on each visit-fed dial's usage page
//                          (Gemini usage, Flow credits) so they stay live
//                          without you visiting. Only an explicit false is off.
//                          Claude Code is fed by the helper's get_usage
//                          reader (TT-073) — no browser involved at all.
//   scheduledWakeLog   [{ at, ok, note? }] — every auto-visit, capped, so the
//                          behavior is always inspectable (options page)

const store = {
  async get(key) { return (await chrome.storage.local.get(key))[key]; },
  async set(obj) { return chrome.storage.local.set(obj); },
  async remove(keys) { return chrome.storage.local.remove(keys); },
};

async function setStatus(state, message = '') {
  await store.set({ status: { state, message, at: Date.now() } });
  const bad = state !== 'ok';
  try {
    await chrome.action.setBadgeText({ text: bad ? '!' : '' });
    if (bad) await chrome.action.setBadgeBackgroundColor({ color: '#FF6A00' });
  } catch { /* action API hiccup is cosmetic */ }
}

// --- the connection: a loopback address, and nothing to prove to it ---

// The store to write to, or a thrown notConnected. A saved address that is not
// on this machine (an older version could be pointed at a hosted project) does
// not count: readings go to Tokenburn on this Mac or nowhere.
async function connection() {
  const cfg = await store.get('config');
  if (!isLoopback(cfg?.url)) {
    await setStatus('not_configured', 'Open options and connect to Tokenburn.');
    throw Object.assign(new Error('not connected'), { notConnected: true });
  }
  return { url: cfg.url };
}

// --- bucket map: cached slug::label -> uuid, refetched on TTL or key miss ---

async function getBucketMap({ forceFresh = false } = {}) {
  const cached = await store.get('bucketCache');
  if (!forceFresh && cached?.entries && Date.now() - (cached.at ?? 0) < BUCKET_MAP_TTL_MS) {
    return new Map(Object.entries(cached.entries));
  }
  const map = await bucketMap(await connection());
  await store.set({ bucketCache: { entries: Object.fromEntries(map), at: Date.now() } });
  return map;
}

// --- the write pipeline (mirrors helper/src/index.mjs runOnce) ---

async function handleReadings(readings) {
  if (!readings.length) return { wrote: 0 };
  let map;
  try {
    map = await getBucketMap();
  } catch (e) {
    if (!e.notConnected) await setStatus('error', e.message);
    return { wrote: 0, error: e.message };
  }

  const lastWritten = (await store.get('lastWritten')) ?? {};
  const lastSeen = (await store.get('lastSeen')) ?? {};
  const nowMs = Date.now();
  const rows = [];
  const keys = [];
  let refreshedMap = false;

  for (const r of readings) {
    const key = readingKey(r);
    let id = map.get(key);
    if (!id && !refreshedMap) {
      // key miss may just mean a stale cache (user instantiated a tool since)
      refreshedMap = true;
      try { map = await getBucketMap({ forceFresh: true }); id = map.get(key); } catch { /* keep stale map */ }
    }
    lastSeen[key] = {
      used_amount: r.used_amount ?? null,
      remaining_amount: r.remaining_amount ?? null,
      used_percent: r.used_percent ?? null,
      resets_at: r.resets_at ?? null,
      measured_at: r.measured_at ?? null,
      confidence: r.confidence,
      seenAt: nowMs,
      wrote: false,
      note: id ? null : `no bucket: instantiate '${r.tool}' first`,
    };
    if (!id) continue;
    const row = buildRow(r, id);
    if (!row) continue;
    if (!shouldWrite(row, lastWritten[key], { nowMs, heartbeatMs: HEARTBEAT_MS })) continue;
    rows.push(row);
    keys.push(key);
  }

  let wrote = 0;
  if (rows.length) {
    try {
      const inserted = await insertReadings(await connection(), rows);
      wrote = inserted.length;
      rows.forEach((row, i) => {
        lastWritten[keys[i]] = {
          used_amount: row.used_amount ?? null,
          remaining_amount: row.remaining_amount ?? null,
          used_percent: row.used_percent ?? null,
          resets_at: row.resets_at ?? null,
          measured_at: row.measured_at ?? null,
          writtenAt: nowMs,
        };
        if (lastSeen[keys[i]]) lastSeen[keys[i]].wrote = true;
      });
      await setStatus('ok');
    } catch (e) {
      if (!e.notConnected) await setStatus('error', e.message);
      await store.set({ lastSeen });
      return { wrote: 0, error: e.message };
    }
  } else {
    // nothing new is still a healthy sync — refresh the status timestamp
    const status = await store.get('status');
    if (!status || status.state === 'ok') await setStatus('ok');
  }
  await store.set({ lastWritten, lastSeen });
  // Schedule a targeted post-reset refresh for Gemini's 5-hour window so it
  // reads the freshly reset window ~60s after resets_at instead of waiting up
  // to an hour for the next periodic wake.
  const wakeEnabled = (await store.get('scheduledWakeEnabled')) !== false;
  if (wakeEnabled) {
    const when = postResetWakeTime(readings, { nowMs });
    if (when != null) {
      try { await chrome.alarms.create(POST_RESET_ALARM_NAME, { when }); } catch { /* alarm hiccup */ }
    }
  }
  return { wrote };
}

// --- scheduled background wake (TT-027 / TT-034, ON by default) ---
// Decision #22 (revised 2026-07-05): the wake no longer types "hi" into a chat.
// It opens each visit-fed dial's USAGE SURFACE (gemini.google.com/usage,
// one.google.com/ai/activity) in a brief background tab; the content scrapers
// read it on render. Nothing is typed, nothing is sent, no chat is saved — so
// it's automatic AND clutter-free, which is why it's now ON by default (Sean:
// "this should be a fully automated app"). Claude Code was a wake target here
// until TT-073 gave the helper a browser-free get_usage reader that covers
// everything the claude.ai usage-panel visit did (and Fable, which the
// scraper's fallback reconstruction can't see at all) — no tab needed anymore.

async function setScheduledWake(enabled) {
  await store.set({ scheduledWakeEnabled: !!enabled });
  if (enabled) {
    await chrome.alarms.create(WAKE_ALARM_NAME, { periodInMinutes: WAKE_INTERVAL_MINUTES });
  } else {
    await chrome.alarms.clear(WAKE_ALARM_NAME);
    await chrome.alarms.clear(POST_RESET_ALARM_NAME);
  }
}

async function logWake(entry) {
  const log = await store.get('scheduledWakeLog');
  await store.set({ scheduledWakeLog: appendWakeLog(log, entry) });
}

// A target is { tool, url } for the built-in pages, whose content scripts read
// the page on render, or { tool, url, read } for a captured page: read(tabId)
// runs once the tab has loaded, then the tab is closed straight away.
async function runScheduledWake(targets = WAKE_TARGETS) {
  for (const target of targets) {
    const at = Date.now();
    let entry;
    try {
      if (target.read) {
        const note = await withBackgroundTab(target.url, target.read);
        entry = { at, ok: true, tool: target.tool, ...(note ? { note } : {}) };
      } else {
        const tab = await chrome.tabs.create({ url: target.url, active: false });
        setTimeout(() => { chrome.tabs.remove(tab.id).catch(() => {}); }, WAKE_TAB_LIFETIME_MS);
        entry = { at, ok: true, tool: target.tool };
      }
    } catch (e) {
      entry = { at, ok: false, tool: target.tool, note: e.message };
    }
    await logWake(entry);
  }
}

// Open a page in a background tab, wait for it to finish loading (at most the
// wake tab lifetime), hand its id to fn, and close it whatever happens.
async function withBackgroundTab(url, fn) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); reject(new Error('the page did not finish loading')); }, WAKE_TAB_LIFETIME_MS);
      function onUpdated(id, info) {
        if (id !== tab.id || info.status !== 'complete') return;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
    return await fn(tab.id);
  } finally {
    chrome.tabs.remove(tab.id).catch?.(() => {});
  }
}

// --- capture this page (migrations 63 and 64) ---
// The click on the popup grants activeTab for the open tab, which is all a
// first capture needs. A timer asks Chrome for that one site (the popup asks,
// since only a click may), and without it a captured page is never opened.

// The visible text of a tab, its title and address. Read here and handed to
// readPage; never stored, never sent.
async function readTab(tabId) {
  let res;
  try {
    [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ text: document.body ? document.body.innerText : '', title: document.title, url: location.href }),
    });
  } catch (e) {
    throw new Error(`This page cannot be read (${e.message}).`);
  }
  if (!res?.result) throw new Error('This page cannot be read.');
  return { ...readPage(res.result, { now: Date.now() }), url: String(res.result.url || '') };
}

// What one read of a page leads to. Signed out: nothing is written and nothing
// found before is touched; only the run is noted. Nothing found: the same, so a
// page that failed to render does not wipe what an earlier read found. Found:
// the numbers are kept as observations, and the tracked ones become readings.
async function applyPageRead(conn, { toolId, recipeId, read }) {
  if (read.status !== 'ok') {
    if (recipeId) await markPageRecipeRun(conn, recipeId, read.status);
    return { wrote: 0, found: 0, status: read.status };
  }
  const source = pageSource(read.host);
  const tracked = await recordObservations(conn, { source, rows: observationRows(read.proposals), toolId });
  const rows = readingsFromTracked(tracked, {
    measuredAt: new Date().toISOString(), source,
    shownPaths: new Set(read.proposals.map((p) => p.path)),
  });
  const inserted = rows.length ? await insertReadings(conn, rows) : [];
  if (recipeId) await markPageRecipeRun(conn, recipeId, 'ok');
  return { wrote: inserted.length, found: read.proposals.length, status: 'ok' };
}

async function syncRecipeAlarm(recipes) {
  if (recipes.some((r) => r.refresh_minutes != null)) {
    await chrome.alarms.create(RECIPE_ALARM_NAME, { periodInMinutes: RECIPE_ALARM_MINUTES });
  } else {
    await chrome.alarms.clear(RECIPE_ALARM_NAME);
  }
}

const hostOfUrl = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

async function runDueRecipes() {
  const conn = await connection();
  const [recipes, tools] = await Promise.all([listRecipes(conn), listTools(conn)]);
  const nameOf = new Map(tools.map((t) => [t.id, t.name]));
  const targets = [];
  for (const r of recipesDue(recipes, Date.now())) {
    const tool = nameOf.get(r.tool_id) ?? hostOfUrl(r.url);
    const origin = originPattern(r.url);
    if (!origin || !(await chrome.permissions.contains({ origins: [origin] }))) {
      await logWake({ at: Date.now(), ok: false, tool, note: `not opened: allow ${hostOfUrl(r.url)} in the popup to read it on a timer` });
      continue;
    }
    targets.push({
      tool, url: r.url,
      read: async (tabId) => {
        const read = await readTab(tabId);
        const res = await applyPageRead(conn, { toolId: r.tool_id, recipeId: r.id, read });
        return res.status === 'ok' ? null : res.status.replace('_', ' ');
      },
    });
  }
  await runScheduledWake(targets);
  return { ok: true, read: targets.length };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WAKE_ALARM_NAME) runScheduledWake();
  if (alarm.name === POST_RESET_ALARM_NAME) {
    runScheduledWake(WAKE_TARGETS.filter((t) => t.tool === 'Gemini'));
  }
  if (alarm.name === RECIPE_ALARM_NAME) runDueRecipes().catch(() => {});
});

// --- message handling ---

async function handleMessage(msg) {
  switch (msg?.type) {
    case 'tokentool:gemini-usage':
      return handleReadings(parseGeminiUsage(msg.text, { capturedAt: msg.capturedAt ?? Date.now() }));
    case 'tokentool:flow-credits':
      return handleReadings(parseFlowCredits(msg.text, { capturedAt: msg.capturedAt ?? Date.now() }));
    case 'tokentool:heygen-credits':
      return handleReadings(parseHeyGenCredits(msg.text, { capturedAt: msg.capturedAt ?? Date.now() }));
    case 'tokentool:opus-credits':
      return handleReadings(parseOpusCredits(msg.text, { capturedAt: msg.capturedAt ?? Date.now() }));

    case 'tokentool:connect': {
      // Nothing to sign in to: connecting is saving the store's loopback
      // address, then proving it answers by reading the bucket map.
      const url = String(msg.url || LOCAL_URL).replace(/\/+$/, '');
      if (!isLoopback(url)) throw new Error('Tokenburn is only ever on this Mac (127.0.0.1 or localhost).');
      await store.set({ config: { url } });
      await store.remove(['bucketCache', 'lastWritten']);
      const map = await getBucketMap({ forceFresh: true });
      await setStatus('ok');
      return { ok: true, buckets: map.size };
    }

    case 'tokentool:disconnect':
      await store.remove(['config', 'bucketCache', 'lastWritten']);
      await setStatus('not_configured', 'Disconnected.');
      return { ok: true };

    case 'tokentool:dials': {
      // Live dials for the popup. Not connected surfaces as an empty list +
      // the status, never an exception the popup has to special-case.
      // Mirror the active board strictly: drop retired buckets and any tool
      // marked inactive in Tokenburn (e.g. archived Agent Opus, hidden Gemini).
      try {
        const conn = await connection();
        const [rawRows, tools] = await Promise.all([
          bucketStatus(conn),
          listTools(conn).catch(() => null),
        ]);
        const activeToolIds = Array.isArray(tools)
          ? new Set(tools.filter((t) => t.is_active !== false).map((t) => t.id))
          : null;
        const rows = (rawRows || []).filter((r) => {
          if (r?.is_active === false) return false;
          if (activeToolIds && r?.tool_id && !activeToolIds.has(r.tool_id)) return false;
          return true;
        });
        return { ok: true, rows };
      } catch (e) {
        return { ok: true, rows: [], error: e.message, notConnected: !!e.notConnected };
      }
    }

    case 'tokentool:get-status': {
      const [config, status, lastSeen, lastWritten, scheduledWakeEnabled, scheduledWakeLog] = await Promise.all([
        store.get('config'), store.get('status'),
        store.get('lastSeen'), store.get('lastWritten'),
        store.get('scheduledWakeEnabled'), store.get('scheduledWakeLog'),
      ]);
      const connected = isLoopback(config?.url);
      let activeSlugs = null;
      let recipes = [];
      if (connected) {
        const conn = { url: config.url };
        try {
          const [tools, catalog, rawRecipes] = await Promise.all([
            listTools(conn), listCatalog(conn).catch(() => []), listRecipes(conn).catch(() => []),
          ]);
          const slugByCatId = new Map(catalog.map((c) => [c.id, c.slug]));
          const nameOf = new Map(tools.map((t) => [t.id, t.name]));
          activeSlugs = tools
            .filter((t) => t.is_active !== false && t.catalog_id && slugByCatId.has(t.catalog_id))
            .map((t) => slugByCatId.get(t.catalog_id));
          recipes = rawRecipes.map((r) => ({ ...r, toolName: nameOf.get(r.tool_id) ?? null, host: hostOfUrl(r.url) }));
        } catch {
          activeSlugs = null;
          recipes = [];
        }
      }
      return {
        ok: true,
        connected,
        url: config?.url ?? null,
        status: status ?? (connected
          ? { state: 'ok', message: 'Connected. No reading saved yet.', at: null }
          : { state: 'not_configured', message: 'Not set up yet.', at: null }),
        lastSeen: lastSeen ?? {},
        lastWritten: lastWritten ?? {},
        scheduledWakeEnabled: scheduledWakeEnabled !== false, // ON by default (TT-034)
        scheduledWakeLog: scheduledWakeLog ?? [],
        activeSlugs,
        recipes,
      };
    }

    case 'tokentool:set-scheduled-wake':
      await setScheduledWake(msg.enabled);
      return { ok: true };

    case 'tokentool:wake-now':
      // On-demand: fire the same background-tab wake immediately (the extension
      // popup's "refresh now"). Fire-and-forget — the readings land async as the
      // scrapers run; the caller just gets the ack.
      runScheduledWake();
      return { ok: true };

    case 'tokentool:capture-read': {
      // The popup's Capture button: read the open tab and propose. Nothing is
      // stored until the person picks the tool and presses Save.
      let conn;
      try { conn = await connection(); } catch (e) {
        return { ok: false, notConnected: !!e.notConnected, error: e.message };
      }
      const read = await readTab(msg.tabId);
      const [tools, catalog, recipes] = await Promise.all([
        listTools(conn), listCatalog(conn).catch(() => []), listRecipes(conn).catch(() => []),
      ]);
      return {
        ok: true, status: read.status, host: read.host, url: read.url,
        proposals: read.proposals,
        tools: tools.map(({ id, name, is_active }) => ({ id, name, is_active })),
        suggested: suggestTool(read.host, tools, catalog, recipes),
      };
    }

    case 'tokentool:capture-save': {
      const conn = await connection();
      const read = msg.read ?? {};
      if (read.status === 'signed_out') {
        return { ok: true, signedOut: true, wrote: 0, found: 0 };
      }
      if (!msg.toolId) throw new Error('Pick the tool this page belongs to.');
      const recipe = await savePageRecipe(conn, { toolId: msg.toolId, url: msg.url, refreshMinutes: refreshMinutes(msg.refreshMinutes) });
      const res = await applyPageRead(conn, { toolId: msg.toolId, recipeId: recipe?.id, read });
      await syncRecipeAlarm(await listRecipes(conn));
      return { ok: true, recipeId: recipe?.id ?? null, ...res };
    }

    case 'tokentool:recipes': {
      try {
        const conn = await connection();
        const [recipes, tools] = await Promise.all([listRecipes(conn), listTools(conn)]);
        const nameOf = new Map(tools.map((t) => [t.id, t.name]));
        return {
          ok: true,
          recipes: recipes.map((r) => ({ ...r, toolName: nameOf.get(r.tool_id) ?? null, host: hostOfUrl(r.url) })),
        };
      } catch (e) {
        return { ok: true, recipes: [], error: e.message, notConnected: !!e.notConnected };
      }
    }

    case 'tokentool:recipe-refresh': {
      // The popup asks Chrome for the site first (only a click may); this
      // checks the answer, so a timer never runs on a site that was not allowed.
      const conn = await connection();
      const recipes = await listRecipes(conn);
      const r = recipes.find((x) => x.id === msg.recipeId);
      if (!r) throw new Error('That page is no longer saved.');
      const minutes = refreshMinutes(msg.minutes);
      if (minutes != null) {
        const origin = originPattern(r.url);
        if (!origin || !(await chrome.permissions.contains({ origins: [origin] }))) {
          // Kept so the grant can finish the job even if Chrome's prompt
          // closes the popup (permissions.onAdded below).
          if (origin) await store.set({ pendingTimer: { recipeId: r.id, minutes, origin } });
          return { ok: false, needsPermission: origin, error: `Allow ${hostOfUrl(r.url)} first, so the page can be read on a timer.` };
        }
      }
      await store.remove('pendingTimer');
      await savePageRecipe(conn, { toolId: r.tool_id, url: r.url, refreshMinutes: minutes });
      await syncRecipeAlarm(await listRecipes(conn));
      return { ok: true, minutes };
    }

    case 'tokentool:recipe-forget': {
      const conn = await connection();
      const recipes = await listRecipes(conn);
      const r = recipes.find((x) => x.id === msg.recipeId);
      if (r) {
        await deletePageRecipe(conn, r.id);
        const origin = originPattern(r.url);
        const others = recipes.some((x) => x.id !== r.id && originPattern(x.url) === origin);
        if (origin && !others) await chrome.permissions.remove({ origins: [origin] }).catch(() => {});
      }
      await syncRecipeAlarm(await listRecipes(conn));
      return { ok: true };
    }

    case 'tokentool:recipes-run-due':
      return runDueRecipes();

    default:
      return undefined; // not ours
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg?.type?.startsWith?.('tokentool:')) return false;
  handleMessage(msg)
    .then((res) => sendResponse(res ?? { ok: true }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true; // async sendResponse
});

// A site allowed from the popup's timer choice: start the timer that asked for it.
chrome.permissions.onAdded.addListener(async ({ origins = [] } = {}) => {
  const pending = await store.get('pendingTimer');
  if (!pending || !origins.includes(pending.origin)) return;
  await handleMessage({ type: 'tokentool:recipe-refresh', recipeId: pending.recipeId, minutes: pending.minutes }).catch(() => {});
});

// First install: surface "needs setup" instead of a silent no-op.
// An update from a version that signed in: keep a loopback address and drop
// everything that came with the sign-in (key, email, session). An address off
// this machine is forgotten, and so is a status that asked to sign in.
chrome.runtime.onInstalled.addListener(async () => {
  const config = await store.get('config');
  await store.remove('session');
  if (isLoopback(config?.url)) {
    await store.set({ config: { url: config.url } });
    if ((await store.get('status'))?.state === 'signed_out') await store.remove('status');
  } else {
    await store.remove(['config', 'bucketCache', 'lastWritten']);
    await setStatus('not_configured', 'Open options to connect to Tokenburn.');
  }
  // Scheduled wake is ON by default (TT-034). A brand-new install (undefined)
  // opts in; only an explicit opt-out (false) stays off. Alarms don't always
  // survive an extension update, so (re)assert whenever it should be on.
  if ((await store.get('scheduledWakeEnabled')) === undefined) {
    await store.set({ scheduledWakeEnabled: true });
  }
  if ((await store.get('scheduledWakeEnabled')) !== false) {
    await chrome.alarms.create(WAKE_ALARM_NAME, { periodInMinutes: WAKE_INTERVAL_MINUTES });
  }
});
