// The pure half of "Capture this page".
//
// The popup and the service worker do the chrome.* parts: reading the open
// tab's text (activeTab + scripting, granted by the click), asking Chrome for
// one site when someone turns a timer on, and opening that page in a brief
// background tab when it is due. Everything that decides something lives here,
// so it is node --test-able with no browser.
//
// Pure, zero deps, no chrome.*.

import { readingFromObservation } from './observation-reading.js';

// A captured page starts on manual refresh. A timer is opt-in per page, one of
// these, and the store refuses anything under 30 (migration 64).
export const REFRESH_CHOICES = [30, 60, 120, 240];

// Alarm that checks the captured pages with a timer. It runs at the floor, and
// each page is read only once its own interval has passed.
export const RECIPE_ALARM_NAME = 'tokentool-page-recipes';
export const RECIPE_ALARM_MINUTES = REFRESH_CHOICES[0];

// A due check allows this much early, so a page on a 60 minute timer read by an
// alarm that fires every 30 minutes is not pushed to 90 by a few seconds' drift.
const DUE_SLACK_MS = 60_000;

/** A timer choice -> minutes, or null for off. Rounds up to the next choice. */
export function refreshMinutes(v) {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n) || n <= 0) return null;
  return REFRESH_CHOICES.find((c) => c >= n) ?? REFRESH_CHOICES[REFRESH_CHOICES.length - 1];
}

/** The one site Chrome is asked for when a timer is turned on. https only. */
export function originPattern(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname ? `https://${u.hostname}/*` : null;
  } catch { return null; }
}

/** The observation source name for a page (matches readingFromObservation). */
export const pageSource = (host) => `page: ${host}`;

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
// The registrable part, near enough: the last two labels ("app.lumen.example"
// and "lumen.example" are the same site).
const siteOf = (host) => String(host || '').toLowerCase().split('.').filter(Boolean).slice(-2).join('.');
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Which tool on the board this page most likely belongs to, or null.
 * In order: a page already saved for a tool on the same site; a catalog row
 * whose address is on the same site; a tool whose name is in the host.
 * Null over a guess: the person picks, and a wrong preselection is worse than none.
 */
export function suggestTool(host, tools = [], catalog = [], recipes = []) {
  const site = siteOf(host);
  if (!site) return null;
  const onBoard = new Set(tools.map((t) => t.id));

  const saved = recipes.find((r) => onBoard.has(r.tool_id) && siteOf(hostOf(r.url)) === site);
  if (saved) return saved.tool_id;

  const cat = catalog.find((c) => c.docs_url && siteOf(hostOf(c.docs_url)) === site);
  if (cat) {
    const t = tools.find((x) => x.catalog_id === cat.id);
    if (t) return t.id;
  }

  const h = squash(host);
  const named = tools.find((t) => squash(t.name).length >= 3 && h.includes(squash(t.name.split(' ')[0])));
  return named ? named.id : null;
}

/** Proposals -> the rows record_observations takes. Nothing else is sent. */
export function observationRows(proposals = []) {
  return proposals.map(({ path, kind, label, value }) => ({ path, kind, label, value }));
}

/**
 * The tracked rows record_observations answered with -> readings rows.
 * Only a path this read showed is written (pass shownPaths); a tracked number
 * the page did not show this time keeps its old value in the store and must
 * not be stamped as a new reading.
 */
export function readingsFromTracked(tracked = [], { measuredAt, source, shownPaths = null } = {}) {
  const out = [];
  for (const o of tracked) {
    if (o?.status !== 'tracked' || !o.bucket_id) continue;
    if (shownPaths && !shownPaths.has(o.path)) continue;
    const row = readingFromObservation(o, o.bucket_id, { measuredAt, source });
    if (row) out.push(row);
  }
  return out;
}

/** Captured pages with a timer whose interval has passed. Never-run counts as due. */
export function recipesDue(recipes = [], nowMs = Date.now()) {
  return recipes.filter((r) => {
    const m = Number(r?.refresh_minutes);
    if (!Number.isFinite(m) || m < REFRESH_CHOICES[0]) return false;
    if (!r.last_run_at) return true;
    const last = Date.parse(r.last_run_at);
    return !Number.isFinite(last) || nowMs - last >= m * 60_000 - DUE_SLACK_MS;
  });
}

export function recipeForTool(recipes = [], toolId) {
  return recipes.find((r) => r.tool_id === toolId) ?? null;
}

const money = (amount, currency) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount); } catch { return `${amount} ${currency}`; }
};
const ROLE = { remaining: 'left', used: 'used', limit: 'limit' };

/** One proposal as the short line the popup shows beside its label. */
export function describeProposal(p) {
  const v = p?.value || {};
  switch (p?.kind) {
    case 'window': return `${v.percent}% used`;
    case 'balance':
    case 'count': {
      const n = v.currency ? money(v.amount, v.currency) : String(v.amount);
      return `${n} ${ROLE[v.role] ?? 'left'}`;
    }
    case 'price': return v.currency ? money(v.amount, v.currency) : String(v.amount);
    case 'plan': return String(v.text ?? '');
    case 'reset_time':
    case 'renewal':
    case 'expiry': {
      const d = new Date(v.at);
      return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
    }
    default: return '';
  }
}

/** The status a Captured pages row shows. */
export function describeRun(r, nowMs = Date.now()) {
  if (!r?.last_run_at) return 'not read yet';
  if (r.last_status === 'signed_out') return 'signed out';
  if (r.last_status === 'nothing_found') return 'nothing found';
  const mins = Math.max(0, Math.round((nowMs - Date.parse(r.last_run_at)) / 60_000));
  if (mins < 1) return 'read just now';
  if (mins < 60) return `read ${mins}m ago`;
  if (mins < 48 * 60) return `read ${Math.round(mins / 60)}h ago`;
  return `read ${Math.round(mins / 1440)}d ago`;
}
