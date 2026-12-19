// Everything a source returns, classified. Zero dependencies.
//
// A reader keeps the fields it was written for and used to drop the rest. This
// walks the whole payload instead and says what each remaining field looks
// like: a window, a balance, a count, a reset time, an expiry, a renewal date,
// a plan name, a price, a flag, plain text, or an empty slot. The store keeps
// the result (source_observations, migration 63) and the dashboard lists it
// under "Also reported", where one click turns a field into a tracked reading.
//
// Two rules hold for every payload:
//   * Nothing a reader already maps is listed (opts.mapped), so nothing shows
//     twice.
//   * Account identifiers, names, emails and keys are never kept, by key name
//     and again by the look of the value.

export const KINDS = [
  'window', 'balance', 'count', 'reset_time', 'expiry', 'renewal',
  'plan', 'price', 'flag', 'text', 'empty',
];

const MAX_OBSERVATIONS = 200;
const MAX_DEPTH = 8;
const MAX_ARRAY = 25;
const MAX_TEXT = 80;

// camelCase, snake_case and kebab-case -> lowercase words.
const words = (key) => String(key)
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/[_\-]+/g, ' ')
  .trim()
  .toLowerCase();

// Keys whose values identify a person, an account or a credential.
const IDENTIFIER_KEY = /(^|[^a-z])(id|ids|uuid|guid|email|e mail|user|username|login|account|org|organization|organisation|team|workspace|customer|tenant|owner|member|token|secret|key|password|credential|session|auth|signature|cookie|phone|address|ip|fingerprint|hash|url|uri|link|href|avatar|picture|image|photo)([^a-z]|$)/;
// ...unless the key is plainly about a plan, a limit or a model.
const NAME_KEY = /(^|[^a-z])(name|title|label|description)([^a-z]|$)/;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_TOKEN = /[A-Za-z0-9_\-]{24,}/;
const looksLikeIdentifier = (s) => EMAIL.test(s) || UUID.test(s) || LONG_TOKEN.test(s) || /^https?:\/\//i.test(s);

const isIdentifierKey = (w) => IDENTIFIER_KEY.test(w);

const has = (w, re) => re.test(w);
const PERCENT = /(percent|pct|utilization|utilisation)/;
const FRACTION = /(fraction|ratio)/;
const RESET = /(reset|refresh|refill|window end|rolls over)/;
const EXPIRY = /(expir|valid until|valid thru|ends at|end date)/;
const RENEWAL = /(renew|next billing|billing date|billing anchor|period end|next charge|next invoice|next payment|bills on)/;
const PLAN = /(^|[^a-z])(plan|tier|subscription type|subscription tier|sku|membership|product)([^a-z]|$)/;
const PRICE = /(price|cost per|amount due|fee|per month|per year|monthly cost|yearly cost)/;
const COUNT = /(count|available|^num |number of|resets|generations|requests|seats|concurrent)/;
const BALANCE = /(balance|credit|remaining|left|quota|limit|allowance|allotment|used|usage|spend|spent|cost|total|cap|budget|tokens|minutes|seconds|hours)/;
const TIMEISH = /(( |^)at$|( |^)time$|date|timestamp|( |^)until$|( |^)on$)/;

const REMAINING = /(remaining|left|balance|available|unused)/;
const USED = /(used|usage|spent|spend|consumed|cost)/;
const LIMIT = /(limit|quota|max|cap|allowance|allotment|total|budget|granted)/;

// A ceiling word wins ("max monthly credit spend" is a limit, not spending);
// then what is left, then what is used, then the softer ceiling words.
function roleOf(w) {
  if (has(w, /(^|[^a-z])(max|maximum|limit|cap)([^a-z]|$)/)) return 'limit';
  if (has(w, REMAINING)) return 'remaining';
  if (has(w, USED)) return 'used';
  if (has(w, LIMIT)) return 'limit';
  return null;
}

// A finite number from a number or a numeric string ("50000.0000000000").
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
}

// An instant from an ISO string, epoch seconds or epoch milliseconds.
function instant(v) {
  if (typeof v === 'string') {
    if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const n = num(v);
  if (n === null) return null;
  if (n >= 1e9 && n < 1e11) return new Date(n * 1000).toISOString();
  if (n >= 1e12 && n < 1e14) return new Date(n).toISOString();
  return null;
}

// What one plain value looks like, from its key and its shape.
// Returns { kind, value } or null when the value is not worth keeping.
function classifyLeaf(key, v) {
  const w = words(key);
  if (v === null || v === undefined) return { kind: 'empty', value: {} };
  if (typeof v === 'boolean') return { kind: 'flag', value: { on: v } };

  const n = num(v);
  const at = instant(v);

  if (at && has(w, RENEWAL)) return { kind: 'renewal', value: { at } };
  if (at && has(w, EXPIRY)) return { kind: 'expiry', value: { at } };
  if (at && has(w, RESET)) return { kind: 'reset_time', value: { at } };
  if (at && (typeof v === 'string' || has(w, TIMEISH))) {
    // An instant with no telling name ("grantedAt", "created_at") is not a
    // limit, a reset or a renewal: nothing a board can use.
    return null;
  }

  if (n !== null) {
    if (has(w, PERCENT)) return { kind: 'window', value: { percent: clampPercent(n) } };
    if (has(w, FRACTION) && n >= 0 && n <= 1) {
      const pct = round2(n * 100);
      return { kind: 'window', value: { percent: has(w, REMAINING) ? round2(100 - pct) : pct } };
    }
    if (has(w, PRICE)) return { kind: 'price', value: { amount: n } };
    if (has(w, COUNT) && Number.isInteger(n) && !has(w, /(credit|balance|token)/)) {
      return { kind: 'count', value: { amount: n, role: roleOf(w) } };
    }
    if (has(w, BALANCE)) return { kind: 'balance', value: { amount: n, role: roleOf(w) } };
    return null; // a bare number with no telling name
  }

  if (typeof v === 'string') {
    const s = v.trim();
    if (!s || s.length > MAX_TEXT || looksLikeIdentifier(s)) return null;
    if (has(w, PLAN)) return { kind: 'plan', value: { text: s } };
    return { kind: 'text', value: { text: s } };
  }
  return null;
}

const round2 = (n) => Math.round(n * 100) / 100;
const clampPercent = (n) => round2(n);

// A plain object that holds a percent, and maybe the time it resets and how
// long the window is, is one thing: a window. Returns its value or null.
function asWindow(obj) {
  let percent = null; let resets_at = null; let window_minutes = null;
  let other = 0;
  for (const [k, v] of Object.entries(obj)) {
    const w = words(k);
    const n = num(v);
    if (percent === null && n !== null && has(w, PERCENT)) { percent = clampPercent(n); continue; }
    if (percent === null && n !== null && has(w, FRACTION) && n >= 0 && n <= 1) {
      const pct = round2(n * 100);
      percent = has(w, REMAINING) ? round2(100 - pct) : pct;
      continue;
    }
    if (resets_at === null && has(w, RESET) && (v === null || instant(v))) { resets_at = instant(v); continue; }
    if (window_minutes === null && n !== null && /(window|duration|period).*(min)/.test(w)) { window_minutes = n; continue; }
    if (window_minutes === null && n !== null && /(window|duration|period).*(sec)/.test(w)) { window_minutes = round2(n / 60); continue; }
    if (v !== null && typeof v === 'object') return null; // a container, not a window
    other++;
  }
  if (percent === null || other > 2) return null;
  const value = { percent };
  if (resets_at) value.resets_at = resets_at;
  if (window_minutes !== null) value.window_minutes = window_minutes;
  return value;
}

// The key an array element is known by, so `model_scoped[Fable]` stays
// `model_scoped[Fable]` when the provider reorders the list. Identifiers are
// never used: they churn, and they are not ours to keep.
function elementName(el) {
  if (!el || typeof el !== 'object' || Array.isArray(el)) return null;
  for (const k of ['display_name', 'displayName', 'name', 'label', 'model', 'slug', 'type', 'kind']) {
    const v = el[k];
    if (typeof v === 'string' && v.length > 0 && v.length <= 40 && !looksLikeIdentifier(v)) return { key: k, name: v };
  }
  // A short word-like id ("3p-weekly") names a slot. A long or numbered one
  // names a record, and is left alone.
  const id = el.id;
  if (typeof id === 'string' && /^[a-z0-9][a-z0-9\-_]{1,23}$/i.test(id) && /[a-z]/i.test(id) && !/\d{4,}/.test(id)) return { key: 'id', name: id };
  return null;
}

const labelOf = (segments) => segments.join(': ');

/**
 * Walk a source payload and say what each field looks like.
 * @param {*} payload  whatever the source returned (already parsed)
 * @param {object} [opts]
 * @param {string[]} [opts.mapped]  exact paths a reader already turns into
 *   readings; each is left out together with everything under it
 * @param {string[]} [opts.skip]    exact paths to leave out for another reason
 *   (a duplicate branch, say)
 * @param {Set<object>} [opts.used] the very objects inside `payload` a reader
 *   turned into readings, for a reader that finds its fields by shape and so
 *   cannot name their paths ahead of time
 * @returns {Array<{path:string, kind:string, label:string, value:object}>}
 */
export function observePayload(payload, { mapped = [], skip = [], used = null } = {}) {
  const out = [];
  if (!payload || typeof payload !== 'object') return out;
  const omit = new Set([...mapped, ...skip]);

  const push = (path, segments, found) => {
    if (out.length >= MAX_OBSERVATIONS || path.length > 200) return;
    const value = found.value;
    // "usage: daily generations" is something used even though its own name
    // does not say so: an unlabelled amount takes its role from what holds it.
    if ('role' in value && value.role === null) value.role = roleOf(segments.slice(0, -1).join(' '));
    out.push({ path, kind: found.kind, label: labelOf(segments), value });
  };

  const visit = (node, path, segments, depth) => {
    if (out.length >= MAX_OBSERVATIONS || depth > MAX_DEPTH) return;
    if (Array.isArray(node)) {
      node.slice(0, MAX_ARRAY).forEach((el, i) => {
        const named = elementName(el);
        const p = `${path}[${named ? named.name : i}]`;
        const seg = [...segments.slice(0, -1), `${segments[segments.length - 1]}: ${named ? named.name : `#${i + 1}`}`];
        if (omit.has(p)) return;
        child(el, p, seg, depth + 1, named?.key);
      });
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const p = path ? `${path}.${k}` : k;
      if (omit.has(p)) continue;
      const w = words(k);
      // An identifier is dropped with everything under it, unless it is a
      // container (an "account" object can still hold a balance).
      const container = v !== null && typeof v === 'object';
      if (!container && isIdentifierKey(w) && !has(w, PLAN)) continue;
      if (!container && has(w, NAME_KEY) && !has(w, PLAN) && typeof v === 'string' && path !== '' && looksLikeIdentifier(v)) continue;
      child(v, p, [...segments, w], depth + 1, null, k);
    }
  };

  const child = (v, p, seg, depth, nameKey = null, key = null) => {
    if (v !== null && typeof v === 'object') {
      if (used && used.has(v)) return;
      if (!Array.isArray(v)) {
        const win = asWindow(v);
        if (win) { push(p, seg, { kind: 'window', value: win }); return; }
        // A balance carries its currency when a sibling names one.
        const currency = typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency) ? v.currency : null;
        const before = out.length;
        const inner = nameKey ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== nameKey)) : v;
        visit(inner, p, seg, depth);
        if (currency) {
          for (let i = before; i < out.length; i++) {
            if (out[i].kind === 'balance' || out[i].kind === 'price') out[i].value.currency = currency;
          }
          // The currency code itself is not a separate row once it is attached.
          for (let i = out.length - 1; i >= before; i--) {
            if (out[i].path === `${p}.currency` && out.slice(before).some((o) => o.value.currency)) out.splice(i, 1);
          }
        }
        return;
      }
      visit(v, p, seg, depth);
      return;
    }
    if (key === null) return; // a bare value inside an array: no name to read it by
    const found = classifyLeaf(key, v);
    if (found) push(p, seg, found);
  };

  visit(payload, '', [], 0);
  return out;
}

/**
 * The readers' hand-overs (index.mjs collects them) -> one batch per tool and
 * source, ready for the store's record_observations. A later reply from the
 * same tool and source replaces an earlier one.
 * @param {Array<{tool:string, source:string, payload:*, used?:Set, skip?:string[], mapped?:string[]}>} calls
 * @returns {Array<{tool:string, source:string, rows:Array}>}
 */
export function observationBatches(calls) {
  const byKey = new Map();
  for (const c of calls || []) {
    if (!c || !c.tool || !c.source) continue;
    byKey.set(`${c.tool}|${c.source}`, {
      tool: c.tool,
      source: c.source,
      rows: observePayload(c.payload, { used: c.used, skip: c.skip, mapped: c.mapped }),
    });
  }
  return [...byKey.values()];
}

/**
 * A tracked observation -> the readings row it is written as, or null when
 * what the source sent this time cannot be written (a ceiling is not a
 * reading; a slot can come back empty).
 * @param {{path:string, kind:string, value:object}} obs  as observed this run
 * @param {string} bucketId  the bucket it is bound to
 * @param {object} opts
 * @param {string} opts.measuredAt  ISO stamp for this run
 * @param {string} [opts.source]    the observation's source name
 */
export function readingFromObservation(obs, bucketId, { measuredAt, source = '' } = {}) {
  if (!obs || !bucketId) return null;
  const v = obs.value || {};
  const page = String(source).startsWith('page:');
  const row = {
    bucket_id: bucketId,
    measured_at: measuredAt,
    via: page ? 'browser_extension' : 'api_endpoint',
    confidence: page ? 'scraped' : 'measured',
    raw: { observed: obs.path },
  };
  if (obs.kind === 'window') {
    if (typeof v.percent !== 'number') return null;
    row.used_percent = v.percent;
    row.resets_at = v.resets_at ?? null;
    return orderRow(row);
  }
  if (obs.kind === 'balance' || obs.kind === 'count') {
    if (typeof v.amount !== 'number' || v.role === 'limit') return null;
    if (v.role === 'used') row.used_amount = v.amount;
    else row.remaining_amount = v.amount;
    return row;
  }
  return null;
}

// Key order only, so a row reads the way the readings table is laid out.
function orderRow({ bucket_id, used_percent, resets_at, measured_at, via, confidence, raw }) {
  return { bucket_id, used_percent, resets_at, measured_at, via, confidence, raw };
}

/**
 * The names of every field in a payload with the shape of what it holds, and
 * nothing else: no value of any kind. For an evidence report that says what a
 * source returns without saying what the account's numbers are. A key that is
 * itself an identifier (a team id used as a key) is written as <id>; array
 * positions are collapsed to [].
 * @returns {string[]} sorted, without repeats: "rateLimits.planType: string"
 */
export function keyPaths(payload) {
  const out = new Set();
  const shape = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  const seg = (k) => (looksLikeIdentifier(k) || /^\d{6,}$/.test(k) ? '<id>' : k);
  const walk = (node, path, depth) => {
    if (depth > MAX_DEPTH || out.size > 2000) return;
    if (Array.isArray(node)) {
      const kinds = new Set(node.slice(0, MAX_ARRAY).map(shape));
      for (const k of kinds) out.add(`${path}[]: ${k}`);
      for (const el of node.slice(0, MAX_ARRAY)) if (el && typeof el === 'object') walk(el, `${path}[]`, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const p = path ? `${path}.${seg(k)}` : seg(k);
      if (v !== null && typeof v === 'object') walk(v, p, depth + 1);
      else out.add(`${p}: ${shape(v)}`);
    }
  };
  if (payload && typeof payload === 'object') walk(payload, '', 0);
  return [...out].sort();
}
