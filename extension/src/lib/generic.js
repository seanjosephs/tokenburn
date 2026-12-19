// The generic page reader behind "Capture this page".
//
// The four built-in readers (gemini, flow, heygen, opus) each know one page.
// This one knows none: it takes the visible text of whatever page is open and
// proposes what on it looks like usage. A proposal is a row in the shape
// source_observations keeps (migration 63): { path, kind, label, value }.
//
//   credits or a balance left      -> balance  { amount, role, currency? }
//   a count ("Resets: 2 available")-> count    { amount, role }
//   percent used or left           -> window   { percent (used), resets_at? }
//   resets at / in                 -> reset_time { at }
//   renews on                      -> renewal  { at }
//   expires                        -> expiry   { at }
//   the plan name                  -> plan     { text }
//   "$20/month"                    -> price    { amount, currency }
//
// `path` is the label the number sat beside, as lowercase words ("credits
// left"). It comes from the page's own wording and not from where the number
// sits in the layout, so it is the same on the next visit. Two numbers beside
// the same label get " 2", " 3".
//
// Three things hold for every page:
//   * A page that is signed out proposes nothing, whatever numbers sit on it.
//   * An email address, a person's name and anything that looks like a key are
//     never kept. Addresses, links and key-looking strings are blanked before
//     anything is read, names are dropped from labels, and every proposal is
//     checked once more on the way out.
//   * Only the proposals come back. The page text is not returned, stored or
//     sent anywhere by this module; it has no way to do any of that.
//
// Pure: no DOM, no chrome.*, no network. The clock is passed in, so relative
// times ("resets in 3h 12m") are testable. Times a page states are wall-clock
// times in the reader's own zone, which is the zone the browser runs in.

import { asText, findAll } from './text.js';

export const MAX_PROPOSALS = 40;
const MAX_TEXT = 200_000;
const MAX_LINES = 4000;
const MAX_LABEL_WORDS = 6;
const HEADING_REACH = 3; // lines a heading stays in force for

// --- words ---

const set = (s) => new Set(s.trim().split(/\s+/));

// Words that mark a line as being about usage. A heading needs one; so does a
// percent that does not say "used" or "left".
const USAGE = set(`
  usage limit limits quota quotas credit credits token tokens session sessions window windows
  hour hourly daily day weekly week monthly month yearly annual request requests message messages
  prompt prompts query queries search searches generation generations image images video videos
  minute minutes second seconds reset resets plan subscription balance allowance cap budget spend
  rate point points seat seats compute model models fast slow relaxed premium standard bonus
  rollover included extra overage chat chats voice audio code agent agents task tasks run runs
  research thinking storage characters words answers uses priority turbo heavy deep`);

// Words that make a plain number an amount worth keeping.
const AMOUNT = set(`
  credit credits token tokens balance quota limit allowance budget usage used left remaining
  available spent spend unused consumed request requests message messages prompt prompts query
  queries search searches generation generations image images video videos point points seat seats
  reset resets characters words run runs task tasks answers uses chats`);
// A span of time is an amount only when it is said to be left or used
// ("30 minutes left"), never on its own ("updated 5 minutes ago").
const TIME_UNIT = set('minute minutes second seconds hour hours');

const LEFT = set('left remaining available unused');
const USED = set('used spent consumed');
const QUALIFIER = new Set([...LEFT, ...USED]);
const CEILING = set('limit max maximum cap quota allowance allotment total included budget');
const COUNT_WORDS = /(count|available|^num |number of|resets|generations|requests|seats|concurrent)/;
const NOT_A_COUNT = /(credit|balance|token)/;

const STOP = set(`
  the a an of on at in is are was were you your yours you've youve have has had this that these
  those to and for with by as be been will i we our my it its so far out up now currently only
  just there more until per hi hello hey welcome back thanks thank dear please ago since about
  from than then still also or if not no yes`);

// Words that name a plan tier. A plan name needs one, or to be a single word.
const PLAN_WORDS = set(`
  free pro plus max team teams business enterprise premium basic starter standard ultra lite
  creator scale growth hobby individual personal unlimited advanced essential essentials edu
  student developer heavy ai one go mini trial legacy`);
// What sits beside "Plan" on a page and is not the name of one.
const NOT_A_PLAN = set(`
  upgrade manage change cancel view details billing settings edit compare choose select see get
  switch renew update usage none active inactive name type and or your current history options
  features pricing plans status`);

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)';
// 9:00 AM | 9 AM | 9am | 14:30, with an optional UTC. Six groups.
const TIME_RE = '(?:(\\d{1,2})(?::(\\d{2}))?\\s*([ap])\\.?m\\b\\.?|(\\d{1,2}):(\\d{2})(?!\\d))(?:\\s*(UTC|GMT)\\b)?';
const AT_TIME_RE = `(?:[\\s,]*(?:at\\s+)?${TIME_RE})?`;

// --- what is never kept ---

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g;
const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_TOKEN = /[A-Za-z0-9_\-]{24,}/;
const KEY_PREFIX = /^(?:sk|pk|rk)[-_]|^(?:ghp|gho|ghs|ghu|github_pat|xox[abprs]|AKIA|eyJ|ya29)/;

// A run of letters and digits long enough to be a key or an id: "user_2aB9xQ7",
// "sk-live-...". Dates and plain compounds ("5-hour", "1080p") are not.
function looksLikeKey(chunk) {
  const s = chunk.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (!s) return false;
  if (KEY_PREFIX.test(s) && s.length >= 12) return true;
  if (LONG_TOKEN.test(s)) return true;
  if (s.length < 10 || !/^[A-Za-z0-9_\-]+$/.test(s)) return false;
  if (!/\d/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return false; // an ISO date
  if (/^\d+-?[A-Za-z]+(?:-[A-Za-z]+)*$/.test(s)) return false; // "30-minute"
  return true;
}

// One line with addresses, links, ids and keys blanked out.
function scrub(line) {
  return line
    .replace(EMAIL, ' ')
    .replace(LINK, ' ')
    .replace(UUID, ' ')
    .split(/(\s+)/)
    .map((chunk) => (looksLikeKey(chunk) ? ' ' : chunk))
    .join('')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}

const NAME_CUE = /\b(?:signed in as|logged in as|account owner|owner|display name|full name|username|name|hi|hello|hey|welcome(?: back)?|dear)\b[:,]?\s+(.+)/i;
const NAME_LABEL = /^(?:signed in as|logged in as|account owner|owner|display name|full name|username|name|account|profile|member)\s*:?$/i;
const capitalized = (w) => /^[A-Z]/.test(w);
const wordsIn = (s) => s.match(/[A-Za-z][A-Za-z'’]*/g) || [];

// Words on this page that name the person: the parts of any email address, and
// whatever follows "Signed in as", "Hi" or a "Name" label. They are dropped
// from every label and never accepted as a plan name.
function identityWords(rawLines) {
  const out = new Set();
  const add = (w) => {
    const k = w.toLowerCase().replace(/['’]s$/, '');
    if (k.length >= 2 && !USAGE.has(k) && !AMOUNT.has(k)) out.add(k);
  };
  rawLines.forEach((line, i) => {
    for (const m of line.match(EMAIL) || []) {
      for (const part of m.split('@')[0].split(/[^A-Za-z]+/)) if (part) add(part);
    }
    const cue = line.replace(EMAIL, ' ').match(NAME_CUE);
    if (cue) for (const w of wordsIn(cue[1]).slice(0, 4)) if (capitalized(w)) add(w);
    if (NAME_LABEL.test(line.trim()) && rawLines[i + 1]) {
      for (const w of wordsIn(rawLines[i + 1].replace(EMAIL, ' ')).slice(0, 4)) if (capitalized(w)) add(w);
    }
  });
  return out;
}

// The words of a label that may be kept, in the order the page wrote them.
// Dropped: filler, the person's own words, possessives ("Jane's"), anything
// with the look of an id, and a run of two or more capitalized words that are
// not usage words, which is what a name looks like.
function keepWords(tokens, identity) {
  const kept = [];
  let run = [];
  const flush = () => { if (run.length === 1) kept.push(run[0]); run = []; };
  for (const t of tokens) {
    const k = t.toLowerCase();
    if (/['’]s$/.test(k) || identity.has(k) || t.length > 24 || (/\d/.test(t) && t.length >= 8)) { flush(); continue; }
    const base = k.replace(/['’]/g, '');
    if (STOP.has(k) || STOP.has(base)) { flush(); continue; }
    const known = USAGE.has(k) || AMOUNT.has(k) || QUALIFIER.has(k) || CEILING.has(k) || PLAN_WORDS.has(k) || /^\d+-/.test(k);
    if (capitalized(t) && !known) { run.push(t); continue; }
    flush();
    kept.push(t);
  }
  flush();
  return kept;
}

const toPath = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const hasAny = (words, vocab) => words.some((w) => vocab.has(w.toLowerCase()));

// --- times ---

const LOCAL = {
  make: (y, mo, d, h, mi) => new Date(y, mo, d, h, mi, 0, 0),
  parts: (ms) => { const d = new Date(ms); return { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate() }; },
  weekday: (date) => date.getDay(),
  month: (date) => date.getMonth(),
};
const UTC = {
  make: (y, mo, d, h, mi) => new Date(Date.UTC(y, mo, d, h, mi, 0, 0)),
  parts: (ms) => { const d = new Date(ms); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate() }; },
  weekday: (date) => date.getUTCDay(),
  month: (date) => date.getUTCMonth(),
};
const GRACE_MS = 36 * 3600_000;

// The six TIME_RE groups, starting at index `at` of a match -> { h, mi, cal }.
function timeFrom(m, at) {
  const utc = m[at + 5] ? UTC : LOCAL;
  if (m[at] != null) {
    let h = Number(m[at]) % 12;
    if (/p/i.test(m[at + 2])) h += 12;
    const mi = Number(m[at + 1] || 0);
    return Number(m[at]) >= 1 && Number(m[at]) <= 12 && mi < 60 ? { h, mi, cal: utc } : null;
  }
  if (m[at + 3] != null) {
    const h = Number(m[at + 3]); const mi = Number(m[at + 4]);
    return h < 24 && mi < 60 ? { h, mi, cal: utc } : null;
  }
  return undefined; // no time was written
}

const WHEN_LEAD = /^[\s:\u2013-]*(?:(?:on|at|date|by|is|will be|again)\b[\s:]*)*/i;
const REL_RE = /^in\s+((?:\d+\s*(?:weeks?|wks?|w|days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m)\b[\s,]*(?:and\s+)?)+)/i;
const REL_PART = /(\d+)\s*(weeks?|wks?|w|days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m)\b/i;
const DAYWORD_RE = new RegExp(`^(today|tonight|tomorrow)\\b${AT_TIME_RE}`, 'i');
const WEEKDAY_WHEN_RE = new RegExp(`^${WEEKDAY_RE}\\b\\.?${AT_TIME_RE}`, 'i');
const MONTHDAY_RE = new RegExp(`^${MONTH_RE}\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?${AT_TIME_RE}`, 'i');
const DAYMONTH_RE = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\b\\.?(?:,?\\s+(\\d{4})\\b)?${AT_TIME_RE}`, 'i');
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?/;
const TIMEONLY_RE = new RegExp(`^${TIME_RE}`, 'i');

// A calendar date, with or without a time. A date with no time is kept as noon
// that day, so it reads as the same calendar day wherever it is shown.
function onDate(y, mo, d, time) {
  if (time === null) return null;
  const cal = time ? time.cal : LOCAL;
  const date = cal.make(y, mo, d, time ? time.h : 12, time ? time.mi : 0);
  return cal.month(date) === mo ? date : null; // "Feb 31" is not a date
}

// A date that names no year is the next time that date comes round.
function nextOccurrence(mo, d, time, now) {
  if (time === null) return null;
  const cal = time ? time.cal : LOCAL;
  const y = cal.parts(now).y;
  const first = onDate(y, mo, d, time);
  if (first && first.getTime() >= now - GRACE_MS) return first;
  return onDate(y + 1, mo, d, time);
}

/**
 * The moment a phrase like "in 3h 12m", "Tuesday 9:00 AM", "Jan 3" or
 * "at 11:12 AM" refers to, read from the start of `rest`.
 * @returns {{ms:number, length:number}|null} length is how much of `rest` it used
 */
function parseWhen(rest, now) {
  const lead = rest.match(WHEN_LEAD)[0].length;
  const s = rest.slice(lead);
  const done = (date, m) => (date && Number.isFinite(date.getTime()) ? { ms: date.getTime(), length: lead + m[0].length } : null);
  let m;

  if ((m = s.match(REL_RE))) {
    let ms = 0;
    for (const { match } of findAll(m[1], REL_PART)) {
      const n = Number(match[1]); const u = match[2].toLowerCase();
      ms += n * (u.startsWith('w') ? 7 * 86400e3 : u.startsWith('d') ? 86400e3 : u.startsWith('h') ? 3600e3 : 60e3);
    }
    if (ms <= 0 || ms > 400 * 86400e3) return null;
    // The page is only as exact as its smallest unit; keep to the minute.
    return { ms: Math.round((now + ms) / 60000) * 60000, length: lead + m[0].length };
  }

  if ((m = s.match(DAYWORD_RE))) {
    const time = timeFrom(m, 2);
    if (time === null) return null;
    const cal = time ? time.cal : LOCAL;
    const p = cal.parts(now);
    return done(onDate(p.y, p.mo, p.d + (/tomorrow/i.test(m[1]) ? 1 : 0), time) ?? cal.make(p.y, p.mo, p.d + 1, time ? time.h : 12, time ? time.mi : 0), m);
  }

  if ((m = s.match(WEEKDAY_WHEN_RE))) {
    const want = WEEKDAYS[m[1].slice(0, 3).toLowerCase()];
    const time = timeFrom(m, 2);
    if (time === null) return null;
    const cal = time ? time.cal : LOCAL;
    const p = cal.parts(now);
    for (let i = 0; i <= 7; i++) {
      const date = cal.make(p.y, p.mo, p.d + i, time ? time.h : 12, time ? time.mi : 0);
      if (cal.weekday(date) !== want) continue;
      if (time && date.getTime() <= now) continue; // that time today has passed
      return done(date, m);
    }
    return null;
  }

  if ((m = s.match(MONTHDAY_RE))) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    const time = timeFrom(m, 4);
    return done(m[3] ? onDate(Number(m[3]), mo, Number(m[2]), time) : nextOccurrence(mo, Number(m[2]), time, now), m);
  }

  if ((m = s.match(DAYMONTH_RE))) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    const time = timeFrom(m, 4);
    return done(m[3] ? onDate(Number(m[3]), mo, Number(m[1]), time) : nextOccurrence(mo, Number(m[1]), time, now), m);
  }

  if ((m = s.match(ISO_RE))) {
    if (m[4] != null && m[6]) return done(new Date(m[0].replace(' ', 'T')), m);
    const time = m[4] != null ? { h: Number(m[4]), mi: Number(m[5]), cal: LOCAL } : undefined;
    return done(onDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]), time), m);
  }

  if ((m = s.match(TIMEONLY_RE))) {
    const time = timeFrom(m, 1);
    if (!time) return null;
    const p = time.cal.parts(now);
    let date = time.cal.make(p.y, p.mo, p.d, time.h, time.mi);
    if (date.getTime() <= now) date = time.cal.make(p.y, p.mo, p.d + 1, time.h, time.mi);
    return done(date, m);
  }
  return null;
}

// The words that say a date follows, and which kind of date it is.
const DATE_CUES = [
  { kind: 'renewal', verb: 'renews', re: /\b(?:auto-?renews?|renews?|renewal(?: date)?|next billing(?: date)?|next payment|next charge|next invoice|billing date|bills)\b/i },
  { kind: 'expiry', verb: 'expires', re: /\b(?:expires?|expiring|expiry(?: date)?|expiration(?: date)?|valid until|valid thru|valid through|ends)\b/i },
  { kind: 'reset_time', verb: 'resets', re: /\b(?:next reset|reset date|resets?|refresh(?:es)?|refills?|replenish(?:es)?|rolls? over|renewed|available again)\b/i },
];

// Dates and times that no cue claimed, blanked so their digits are not read as
// amounts ("Usage since Dec 1", "updated 12:30").
const LOOSE_DATES = [
  new RegExp(`\\b${MONTH_RE}\\b\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4}\\b)?`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_RE}\\b\\.?(?:,?\\s+\\d{4}\\b)?`, 'gi'),
  new RegExp(`\\b${MONTH_RE}\\b\\.?,?\\s+\\d{4}\\b`, 'gi'),
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/g,
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\b\.?)?/gi,
  /\b\d{1,2}\s*[ap]\.?m\b\.?/gi,
];

const blank = (s, from, to) => s.slice(0, from) + ' '.repeat(to - from) + s.slice(to);

// --- numbers ---

const CURRENCY = { $: 'USD', '€': 'EUR', '£': 'GBP' };
const PRICE_RE = /([$€£])\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/|per\s+|a\s+|each\s+)\s*(month|mo|mth|year|yr|annum|week|wk|day)\b/gi;
const PERIOD = { mo: 'month', mth: 'month', month: 'month', yr: 'year', year: 'year', annum: 'year', wk: 'week', week: 'week', day: 'day' };
const PERCENT_RE = /(?<![\w.,])(\d{1,3}(?:\.\d+)?)\s?%/g;
const NUM = '([$€£])?(\\d[\\d,]*(?:\\.\\d+)?)([kKM])?';
const PAIR_RE = new RegExp(`(?<![\\w.,\\-/:])${NUM}\\s*(?:/|of|out of)\\s*${NUM}(?![\\w%:\\-/]|\\.\\d)`, 'g');
const PLAIN_RE = new RegExp(`(?<![\\w.,\\-/:])${NUM}(?![\\w%:\\-/]|[.,]\\d)`, 'g');
const TOKEN_RE = /\d+-[A-Za-z]+(?:-[A-Za-z]+)*|[A-Za-z][A-Za-z0-9]*(?:[-'’+][A-Za-z0-9]+)*/g;

function amountOf(digits, suffix) {
  const n = Number(String(digits).replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const scaled = suffix === 'M' ? n * 1e6 : suffix ? n * 1e3 : n;
  return Math.round(scaled * 1e4) / 1e4;
}

// The role of an amount, from the role word nearest to it: after it first
// ("12 used"), then before it ("Limit: 500").
function roleNear(tokens, index) {
  const roleOf = (w) => {
    const k = w.toLowerCase();
    if (LEFT.has(k) || k === 'balance') return 'remaining';
    if (USED.has(k) || k === 'usage') return 'used';
    if (CEILING.has(k)) return 'limit';
    return null;
  };
  const after = tokens.filter((t) => t.index > index).sort((a, b) => a.index - b.index);
  const before = tokens.filter((t) => t.index < index).sort((a, b) => b.index - a.index);
  for (const t of [...after, ...before]) {
    const r = roleOf(t.word);
    if (r) return r;
  }
  return null;
}

// One clause ("you have 310 credits left") -> the windows and amounts in it.
function readClause(clause, col, identity) {
  const out = [];
  let rest = clause;
  const taken = [];
  const take = (m) => { taken.push(m); rest = blank(rest, m.index, m.index + m.match[0].length); };

  const percents = findAll(rest, PERCENT_RE);
  percents.forEach(take);
  const pairs = findAll(rest, PAIR_RE);
  pairs.forEach(take);
  const plains = findAll(rest, PLAIN_RE);
  plains.forEach(take);

  const tokens = findAll(rest, TOKEN_RE).map((t) => ({ word: t.match[0], index: t.index }));
  const all = tokens.map((t) => t.word);
  const lower = all.map((w) => w.toLowerCase());
  const kept = keepWords(all, identity);
  const subject = kept.filter((w) => !QUALIFIER.has(w.toLowerCase()));
  const saysLeft = lower.some((w) => LEFT.has(w));
  const saysUsed = lower.some((w) => USED.has(w));
  const common = { kept, subject, hasQualifier: saysLeft || saysUsed };

  for (const p of percents) {
    const pct = Number(p.match[1]);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) continue;
    out.push({ ...common, t: 'window', col: col + p.index, percent: saysLeft ? Math.round((100 - pct) * 100) / 100 : pct });
  }

  const amountWorthKeeping = () => {
    if (lower.includes('ago')) return false;
    if (hasAny(all, AMOUNT)) return true;
    return hasAny(all, TIME_UNIT) && (saysLeft || saysUsed);
  };

  for (const p of pairs) {
    const [, c1, d1, s1, c2, d2, s2] = p.match;
    const first = amountOf(d1, s1); const second = amountOf(d2, s2);
    if (first == null || second == null) continue;
    // "12/29" with no words around it is a date, not twelve of twenty-nine.
    if (/^\d{1,2}\/\d{1,2}$/.test(p.match[0]) && !(saysLeft || saysUsed)) continue;
    const currency = CURRENCY[c1] || CURRENCY[c2] || null;
    out.push({ ...common, t: 'amount', col: col + p.index, amount: first, role: saysLeft ? 'remaining' : 'used', currency, accept: amountWorthKeeping() || undefined, pairHead: true });
    out.push({ ...common, t: 'amount', col: col + p.index + 1, amount: second, role: 'limit', currency, accept: amountWorthKeeping() || undefined, pairLimit: true });
  }

  // More than two loose numbers in one clause is a table row or a sentence
  // about something else; there is no telling which word belongs to which.
  if (plains.length <= 2) {
    plains.forEach((p, i) => {
      const [, cur, digits, suffix] = p.match;
      const amount = amountOf(digits, suffix);
      if (amount == null) return;
      let words = common;
      if (plains.length === 2) {
        // Each number takes the words up to the next one.
        const from = i === 0 ? -1 : plains[0].index;
        const to = i === 0 ? plains[1].index : Infinity;
        const mine = tokens.filter((t) => t.index > from && t.index < to).map((t) => t.word);
        const k = keepWords(mine, identity);
        words = { kept: k, subject: k.filter((w) => !QUALIFIER.has(w.toLowerCase())), hasQualifier: hasAny(mine, QUALIFIER) };
        if (!hasAny(mine, AMOUNT)) return;
      }
      out.push({
        ...words, t: 'amount', col: col + p.index, amount,
        role: roleNear(tokens, p.index), currency: CURRENCY[cur] || null,
        accept: amountWorthKeeping() || undefined,
      });
    });
  }
  return out.filter((it) => it.t === 'window' || it.accept);
}

// --- the plan name ---

const PLAN_LABELLED = /\b(?:plan|subscription|tier|membership)\s*[:\u2013-]\s*([^\n·•|,;()]{1,48})/i;
const PLAN_ON_THE = /\bon the\s+([A-Z][A-Za-z0-9+.]*(?:\s+[A-Z][A-Za-z0-9+.]*){0,2})\s+(?:plan|tier)\b/;
const PLAN_HEADING = /^(?:(?:current|your|my|active)\s+)?(?:plan|subscription|tier|membership)\s*:?$/i;
const PLAN_BARE = /^([A-Z][A-Za-z0-9+.]*(?:\s+[A-Z][A-Za-z0-9+.]*){0,2})\s+(?:plan|tier|subscription)$/;

// A candidate plan name, cleaned, or null when it is not one.
function planName(candidate, identity) {
  const words = String(candidate).trim().replace(/\s+(?:plan|tier|subscription)$/i, '').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 4) return null;
  for (const w of words) {
    const k = w.toLowerCase();
    if (!/^[A-Za-z][A-Za-z0-9+.]{0,19}$/.test(w) || identity.has(k) || NOT_A_PLAN.has(k)) return null;
  }
  const known = words.some((w) => PLAN_WORDS.has(w.toLowerCase()));
  if (!capitalized(words[0]) && !known) return null;
  // Two or more capitalized words with no tier word among them read as a name.
  if (words.length > 1 && !known) return null;
  return words.join(' ');
}

// --- signed out ---

const WALL = [
  /\b(?:sign|log) ?in to (?:continue|your account|access|view|get started|use)\b/i,
  /\bplease (?:sign|log) ?in\b/i,
  /\b(?:sign|log) ?in (?:again|required)\b/i,
  /\byou(?:'ve| have| are|'re| were)? (?:been )?(?:signed|logged) out\b/i,
  /\bsession (?:has |is )?(?:expired|timed out|ended)\b/i,
  /\byou (?:need|must|have) to (?:sign|log) ?in\b/i,
  /\bnot (?:signed|logged) in\b/i,
];
const FORM_CUES = [
  /\bforgot(?: your)? password\b/i,
  /\b(?:don'?t|do not) have an account\b/i,
  /\bcreate (?:an |your )?account\b/i,
  /\bcontinue with google\b/i, /\bcontinue with apple\b/i, /\bcontinue with (?:email|sso|microsoft|github|x)\b/i,
  /\bsign in with\b/i, /\blog in with\b/i,
  /^(?:sign|log) ?in$/im,
  /^sign ?up(?: for free)?$/im,
  /^(?:get started|start for free|try (?:it )?(?:for )?free)$/im,
  /^password$/im,
  /^e-?mail(?: address)?$/im,
  /\bremember me\b/i,
];
const SIGNED_IN = /\b(?:sign|log) ?out\b|\blogout\b/i;
const WALL_TITLE = /^\s*(?:sign|log)[ -]?in\b(?!\s+(?:activity|history|methods|options|security))|^\s*login\b/i;
const WALL_PATH = /\/(?:login|log-in|signin|sign-in|sso|oauth|authorize|auth\/(?:login|signin))(?:\/|$)/i;

/**
 * True for a login or sign-in wall. A page behind one shows the site's
 * marketing numbers at best, so nothing on it is proposed.
 * @param {string} text  the page's visible text (or HTML)
 * @param {{title?:string, url?:string}} [page]
 */
export function looksSignedOut(text, { title = '', url = '' } = {}) {
  const t = asText(text == null ? '' : String(text)).slice(0, MAX_TEXT);
  if (WALL.some((re) => re.test(t))) return true;
  if (WALL_TITLE.test(String(title || ''))) return true;
  try { if (WALL_PATH.test(new URL(String(url)).pathname)) return true; } catch { /* no address given */ }
  if (SIGNED_IN.test(t)) return false; // a page with a way to sign out is signed in
  return FORM_CUES.filter((re) => re.test(t)).length >= 2;
}

function hostOf(url) {
  try {
    const u = new URL(String(url));
    return /^https?:$/.test(u.protocol) ? u.hostname : '';
  } catch { return ''; }
}

const IDENTIFIER = [/[^\s@]+@[^\s@]+\.[^\s@]+/, UUID, LONG_TOKEN, /https?:\/\//i];
const looksLikeIdentifier = (s) => IDENTIFIER.some((re) => new RegExp(re.source, re.flags.replace('g', '')).test(s));

/**
 * What a page shows that is worth keeping.
 * @param {{text:string, title?:string, url?:string}} page  the visible text
 *   (document.body.innerText; HTML is accepted and reduced to text)
 * @param {{now?:number}} [opts]  the clock, in ms; relative times resolve against it
 * @returns {{status:'ok'|'signed_out'|'nothing_found', host:string,
 *   proposals:Array<{path:string, kind:string, label:string, value:object}>}}
 */
export function readPage(page, { now = Date.now() } = {}) {
  const src = page && typeof page === 'object' ? page : {};
  const host = hostOf(src.url);
  const text = asText(src.text == null ? '' : String(src.text)).slice(0, MAX_TEXT);
  if (looksSignedOut(text, { title: src.title, url: src.url })) return { status: 'signed_out', host, proposals: [] };

  const rawLines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_LINES);
  const identity = identityWords(rawLines);
  const lines = rawLines.map(scrub).filter(Boolean);

  const items = [];
  let heading = null; // { words, line }
  const bareLines = lines.filter((l) => PLAN_BARE.test(l));

  lines.forEach((line, i) => {
    const found = [];

    // The plan, when the line says which one this account is on.
    let plan = null;
    let m;
    if ((m = line.match(PLAN_LABELLED))) plan = planName(m[1], identity);
    else if ((m = line.match(PLAN_ON_THE))) plan = planName(m[1], identity);
    else if (PLAN_HEADING.test(line) && lines[i + 1] && !/\d/.test(lines[i + 1])) plan = planName(lines[i + 1], identity);
    else if (bareLines.length === 1 && (m = line.match(PLAN_BARE))) plan = planName(m[1], identity);
    if (plan) found.push({ t: 'plan', col: 0, text: plan });

    let col = 0;
    for (const segment of line.split(/(\s*[·•|;]\s*|\s+[-\u2013\u2014]\s+|\t+|(?<=[a-z0-9%)])\.\s+(?=[A-Z]))/)) {
      const at = col;
      col += segment.length;
      if (!segment.trim() || /^(\s*[·•|;]\s*|\s+[-\u2013\u2014]\s+|\t+|\.\s+)$/.test(segment)) continue;
      let rest = segment;

      for (const cue of DATE_CUES) {
        for (const hit of findAll(rest, cue.re)) {
          const end = hit.index + hit.match[0].length;
          const when = parseWhen(rest.slice(end), now);
          if (!when) continue;
          found.push({ t: 'date', kind: cue.kind, verb: cue.verb, col: at + hit.index, at: new Date(when.ms).toISOString() });
          rest = blank(rest, hit.index, end + when.length);
        }
      }

      for (const hit of findAll(rest, PRICE_RE)) {
        const amount = amountOf(hit.match[2]);
        if (amount == null) continue;
        found.push({ t: 'price', col: at + hit.index, amount, currency: CURRENCY[hit.match[1]], period: PERIOD[hit.match[3].toLowerCase()] });
        rest = blank(rest, hit.index, hit.index + hit.match[0].length);
      }

      for (const re of LOOSE_DATES) for (const hit of findAll(rest, re)) rest = blank(rest, hit.index, hit.index + hit.match[0].length);

      let ccol = at;
      for (const clause of rest.split(/(,\s+)/)) {
        if (!/^,\s+$/.test(clause)) found.push(...readClause(clause, ccol, identity));
        ccol += clause.length;
      }
    }

    if (!found.length) {
      // A short line with a usage word and nothing to read is a heading for
      // the lines under it ("Weekly limit", then "18% left").
      const words = keepWords((line.match(TOKEN_RE) || []), identity);
      if (line.length <= 60 && words.length >= 1 && words.length <= MAX_LABEL_WORDS && hasAny(words, USAGE)) {
        heading = { words, line: i };
      }
      return;
    }

    const inReach = heading && i - heading.line <= HEADING_REACH ? heading.words : null;
    let ownSubject = false;
    for (const it of found.sort((a, b) => a.col - b.col)) {
      it.line = i;
      if (it.t === 'window') {
        const named = hasAny(it.subject, USAGE);
        if (!it.hasQualifier && !named && !inReach) continue;
        if (it.subject.length && (named || !inReach)) { it.words = it.subject; ownSubject = true; }
        else it.words = [...(inReach || []), ...it.subject];
        if (!it.words.length) it.words = ['usage'];
      } else if (it.t === 'amount') {
        if (it.subject.length) { it.words = it.kept; ownSubject = true; }
        else it.words = [...(inReach || []), ...it.kept];
        if (it.pairLimit) it.words = [...it.words.filter((w) => !QUALIFIER.has(w.toLowerCase())), 'limit'];
        if (!it.words.length) it.words = it.currency ? ['balance'] : [];
        if (!it.words.length) continue;
      } else if (it.t === 'date') {
        it.heading = inReach;
      }
      items.push(it);
    }
    if (ownSubject) heading = null;
  });

  // A reset beside a window is that window's reset: on its line, on the line
  // under it, or on the line above it.
  const windows = items.filter((it) => it.t === 'window');
  for (const d of items.filter((it) => it.t === 'date' && it.kind === 'reset_time')) {
    const same = windows.filter((w) => w.line === d.line);
    const target = (same.length === 1 && same[0])
      || windows.filter((w) => w.line === d.line - 1 && !w.resets_at).pop()
      || windows.find((w) => w.line === d.line + 1 && !w.resets_at)
      || null;
    if (target && !target.resets_at) {
      target.resets_at = d.at;
      if (target.line === d.line) d.heading = target.words;
    }
  }

  const proposals = [];
  const seen = new Map();
  const push = (kind, words, value) => {
    if (proposals.length >= MAX_PROPOSALS) return;
    const base = words.slice(0, MAX_LABEL_WORDS).join(' ').slice(0, 72);
    const basePath = toPath(base);
    if (!basePath) return;
    const n = (seen.get(basePath) || 0) + 1;
    seen.set(basePath, n);
    const row = { path: n > 1 ? `${basePath} ${n}` : basePath, kind, label: n > 1 ? `${base} ${n}` : base, value };
    if (looksLikeIdentifier(JSON.stringify(row))) return;
    proposals.push(row);
  };

  const plans = new Set();
  for (const it of items.sort((a, b) => a.line - b.line || a.col - b.col)) {
    if (it.t === 'window') {
      push('window', it.words, it.resets_at ? { percent: it.percent, resets_at: it.resets_at } : { percent: it.percent });
    } else if (it.t === 'amount') {
      const path = toPath(it.words.join(' '));
      const count = Number.isInteger(it.amount) && !it.currency && COUNT_WORDS.test(path) && !NOT_A_COUNT.test(path);
      const value = { amount: it.amount, role: it.role };
      if (it.currency) value.currency = it.currency;
      push(count ? 'count' : 'balance', it.words, value);
    } else if (it.t === 'date') {
      push(it.kind, [...(it.heading || []), it.verb], { at: it.at });
    } else if (it.t === 'price') {
      push('price', ['price', 'per', it.period], it.currency ? { amount: it.amount, currency: it.currency } : { amount: it.amount });
    } else if (it.t === 'plan' && !plans.has(it.text.toLowerCase())) {
      plans.add(it.text.toLowerCase());
      push('plan', ['plan'], { text: it.text });
    }
  }

  return { status: proposals.length ? 'ok' : 'nothing_found', host, proposals };
}
