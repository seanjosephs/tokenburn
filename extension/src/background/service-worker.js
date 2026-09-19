// Tokenburn — MV3 service worker (module).
// Receives captured payloads from the content scripts, maps them through the
// pure parsers to reader rows (docs/CONNECTOR-CONTRACT.md), change-detects
// against chrome.storage.local, and writes to the USER'S OWN Supabase over
// PostgREST with the user's JWT + RLS. service_role never exists here; the
// password is used once at sign-in and never persisted (refresh-token
// sessions only — same model as the dashboard).

import { parseGeminiUsage } from '../lib/gemini.js';
import { parseFlowCredits } from '../lib/flow.js';
import { parseHeyGenCredits } from '../lib/heygen.js';
import { parseOpusCredits } from '../lib/opus.js';
import { buildRow, readingKey, shouldWrite } from '../lib/rows.js';
import {
  signInWithPassword, refreshSession, sessionAlive, bucketMap, insertReadings, bucketStatus,
} from '../lib/supabase.js';
import {
  WAKE_ALARM_NAME, WAKE_INTERVAL_MINUTES, WAKE_TAB_LIFETIME_MS, WAKE_TARGETS, appendWakeLog,
} from '../lib/scheduled-wake.js';

// Half the staleness horizon (views flag is_stale at 3x the 300s default cadence).
const HEARTBEAT_MS = 450_000;
const BUCKET_MAP_TTL_MS = 60 * 60 * 1000;

// chrome.storage.local layout:
//   config             { url, anonKey, email }            — never the password
//   session            { accessToken, refreshToken, exp } — refresh-token session
//   lastWritten        { [slug::label]: { ...metrics, resets_at, measured_at, writtenAt } }
//   lastSeen           { [slug::label]: { reading fields, seenAt, wrote, note } }
//   bucketCache        { entries: { [slug::label]: uuid }, at }
//   status             { state: 'ok'|'signed_out'|'not_configured'|'error', message, at }
//   scheduledWakeEnabled boolean — TT-034, ON by default; opens brief hourly
//                          background tabs on each visit-fed dial's usage page
//                          (Gemini usage, Flow credits) so they stay live
//                          without you visiting. Only an explicit false is off.
//                          Claude Code is fed by the helper's get_usage
//                          reader (TT-073) — no browser involved at all.
//   scheduledWakeLog   [{ at, ok, note? }] — every auto-visit, capped, so the
//                          behavior is always inspectable (options page)

// The local store, served by `node local/src/server.mjs` on loopback. It has no
// account and no key; these stand in for fields the hosted path requires.
const LOCAL_URL = 'http://127.0.0.1:6601';
const LOCAL_ANON = 'local';
const LOCAL_EMAIL = 'local@tokenburn';
const isLoopback = (u) => {
  try {
    // URL.hostname keeps the brackets on an IPv6 literal — "[::1]", never "::1".
    const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch { return false; }
};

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

// --- auth: refresh-token session, refreshed just-in-time; never a password ---

async function getAccessToken(cfg) {
  let session = await store.get('session');
  if (sessionAlive(session)) return session.accessToken;
  if (!session?.refreshToken) {
    await setStatus('signed_out', 'Open options and connect to Tokenburn.');
    throw Object.assign(new Error('signed out'), { signedOut: true });
  }
  try {
    session = await refreshSession(cfg, session.refreshToken);
  } catch (e) {
    // Only a definitive server rejection (4xx) means the token is dead.
    // Network blips / 5xx must NOT sign the user out — keep the session and
    // retry on the next capture, or one offline moment kills the pipeline
    // silently until a dial is noticed dead.
    if (e.status >= 400 && e.status < 500) {
      await store.remove('session');
      await setStatus('signed_out', `Connection lapsed — open options and connect again (${e.message})`);
      throw Object.assign(new Error('signed out'), { signedOut: true });
    }
    await setStatus('error', `Tokenburn is not answering — will retry (${e.message})`);
    throw Object.assign(new Error('refresh failed, retrying later'), { signedOut: true });
  }
  await store.set({ session });
  return session.accessToken;
}

// Run fn with a valid token; on 401, force-refresh once and retry.
async function withAuth(fn) {
  const cfg = await store.get('config');
  if (!cfg?.url || !cfg?.anonKey) {
    await setStatus('not_configured', 'Open options and connect to Tokenburn.');
    throw Object.assign(new Error('not configured'), { signedOut: true });
  }
  const attempt = async (forceRefresh) => {
    if (forceRefresh) {
      const s = await store.get('session');
      if (s) await store.set({ session: { ...s, exp: 0 } }); // mark dead -> refresh path
    }
    const accessToken = await getAccessToken(cfg);
    return fn({ ...cfg, accessToken });
  };
  try {
    return await attempt(false);
  } catch (e) {
    if (e.status !== 401) throw e;
    return attempt(true);
  }
}

// --- bucket map: cached slug::label -> uuid, refetched on TTL or key miss ---

async function getBucketMap({ forceFresh = false } = {}) {
  const cached = await store.get('bucketCache');
  if (!forceFresh && cached?.entries && Date.now() - (cached.at ?? 0) < BUCKET_MAP_TTL_MS) {
    return new Map(Object.entries(cached.entries));
  }
  const map = await withAuth((auth) => bucketMap(auth));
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
    if (!e.signedOut) await setStatus('error', e.message);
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
      note: id ? null : `no bucket — instantiate '${r.tool}' first`,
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
      const inserted = await withAuth((auth) => insertReadings(auth, rows));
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
      if (!e.signedOut) await setStatus('error', e.message);
      await store.set({ lastSeen });
      return { wrote: 0, error: e.message };
    }
  } else {
    // nothing new is still a healthy sync — refresh the status timestamp
    const status = await store.get('status');
    if (!status || status.state === 'ok') await setStatus('ok');
  }
  await store.set({ lastWritten, lastSeen });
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
  }
}

// Open each wake target (Gemini usage page, Flow credits page) in a background
// tab (never focuses/steals attention), then force-close it after
// WAKE_TAB_LIFETIME_MS — a brief flash in the tab strip, not a silent open.
// Every attempt is logged per-tool, success or failure, so the options page can
// show exactly what fired. Runs on the hourly alarm AND on an on-demand
// 'tokentool:wake-now' request (extension popup "refresh now").
async function runScheduledWake() {
  for (const target of WAKE_TARGETS) {
    const at = Date.now();
    let entry;
    try {
      const tab = await chrome.tabs.create({ url: target.url, active: false });
      setTimeout(() => { chrome.tabs.remove(tab.id).catch(() => {}); }, WAKE_TAB_LIFETIME_MS);
      entry = { at, ok: true, tool: target.tool };
    } catch (e) {
      entry = { at, ok: false, tool: target.tool, note: e.message };
    }
    const log = await store.get('scheduledWakeLog');
    await store.set({ scheduledWakeLog: appendWakeLog(log, entry) });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WAKE_ALARM_NAME) runScheduledWake();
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

    case 'tokentool:sign-in': {
      // Password arrives here ONCE, is exchanged for a session, and is gone.
      const { url, anonKey, email, password } = msg;
      if (!url || !anonKey || !email || !password) throw new Error('url, anon key, email, and password are all required');
      const cleanUrl = url.replace(/\/+$/, '');
      const session = await signInWithPassword({ url: cleanUrl, anonKey }, email, password);
      await store.set({ config: { url: cleanUrl, anonKey, email }, session });
      await store.remove(['bucketCache', 'lastWritten']);
      await setStatus('ok');
      // Prove the connection end-to-end: fetch the bucket map now.
      const map = await getBucketMap({ forceFresh: true });
      return { ok: true, buckets: map.size };
    }

    case 'tokentool:connect-local': {
      // The local store has no auth: local/src/server.mjs answers /auth/v1/token
      // with an inert session whose token is ignored, and auth.uid() is a
      // constant. So this reuses the ordinary sign-in path rather than opening a
      // second, untested route into the same code — the placeholders below are
      // never checked by anything, and nothing sensitive is stored.
      const url = String(msg.url || LOCAL_URL).replace(/\/+$/, '');
      if (!isLoopback(url)) throw new Error('connect-local only targets a loopback address');
      const session = await signInWithPassword(
        { url, anonKey: LOCAL_ANON }, LOCAL_EMAIL, LOCAL_ANON);
      await store.set({ config: { url, anonKey: LOCAL_ANON, email: LOCAL_EMAIL, local: true }, session });
      await store.remove(['bucketCache', 'lastWritten']);
      await setStatus('ok');
      const map = await getBucketMap({ forceFresh: true });
      return { ok: true, buckets: map.size, local: true };
    }

    case 'tokentool:sign-out':
      await store.remove(['session', 'bucketCache', 'lastWritten']);
      await setStatus('signed_out', 'Signed out.');
      return { ok: true };

    case 'tokentool:dials': {
      // Live dials for the popup: query bucket_status with the user's JWT.
      // Signed-out / not-configured surfaces as an empty list + the status,
      // never an exception the popup has to special-case.
      try {
        const rows = await withAuth((auth) => bucketStatus(auth));
        return { ok: true, rows };
      } catch (e) {
        return { ok: true, rows: [], error: e.message, signedOut: !!e.signedOut };
      }
    }

    case 'tokentool:get-status': {
      const [config, session, status, lastSeen, lastWritten, scheduledWakeEnabled, scheduledWakeLog] = await Promise.all([
        store.get('config'), store.get('session'), store.get('status'),
        store.get('lastSeen'), store.get('lastWritten'),
        store.get('scheduledWakeEnabled'), store.get('scheduledWakeLog'),
      ]);
      return {
        ok: true,
        configured: Boolean(config?.url && config?.anonKey),
        url: config?.url ?? null,
        email: config?.email ?? null,
        signedIn: Boolean(session?.refreshToken || sessionAlive(session)),
        status: status ?? { state: 'not_configured', message: 'Not set up yet.', at: null },
        lastSeen: lastSeen ?? {},
        lastWritten: lastWritten ?? {},
        scheduledWakeEnabled: scheduledWakeEnabled !== false, // ON by default (TT-034)
        scheduledWakeLog: scheduledWakeLog ?? [],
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

// First install: surface "needs setup" instead of a silent no-op.
chrome.runtime.onInstalled.addListener(async () => {
  const config = await store.get('config');
  const session = await store.get('session');
  if (!config?.url) await setStatus('not_configured', 'Open options to connect to Tokenburn.');
  else if (!session) await setStatus('signed_out', 'Open options and connect to Tokenburn.');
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
