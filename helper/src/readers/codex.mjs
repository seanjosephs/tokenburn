// Codex reader — Tokenburn local helper.
// Codex writes its live rate-limit state to local rollout logs. Each session's
// `~/.codex/sessions/<Y>/<M>/<D>/rollout-*.jsonl` carries recurring events with a
// `rate_limits` object with `primary` and `secondary` windows (since July 2026
// the main allowance carries only the 10080-minute weekly cap in `primary`,
// `secondary` null; windows route by window_minutes, not by slot), each
// with `used_percent`, `window_minutes`, and either `resets_at` (unix seconds)
// or — in some Codex builds — `resets_in_seconds` relative to the line timestamp.
// We read the newest log's last rate_limits and emit one reading per window,
// stamped with the line's own timestamp (never "now": a days-old rollout must
// not masquerade as a fresh measurement). Windows whose reset has already
// passed are skipped — their utilization describes a lapsed window, and the
// true state of the new window is unknown.
// Zero dependencies — Node built-ins only.

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const DEFAULT_SESSIONS_DIR = join(homedir(), '.codex', 'sessions');

// Map a rolling-window length (minutes) to a human bucket label.
export function labelForWindow(minutes) {
  if (minutes === 300) return '5-hour window';
  if (minutes === 10080) return 'weekly cap';
  if (typeof minutes === 'number' && minutes % 1440 === 0) return `${minutes / 1440}-day window`;
  return `${minutes}-min window`;
}

function walkRolloutFiles(dir) {
  const out = [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; } // missing dir -> no files
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkRolloutFiles(p));
    else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) out.push(p);
  }
  return out;
}

// Depth-first search for a rate_limits object anywhere in a parsed line.
function findRateLimits(obj) {
  const stack = [obj];
  let found = null;
  while (stack.length) {
    const cur = stack.pop();
    if (cur && typeof cur === 'object') {
      if (cur.rate_limits && typeof cur.rate_limits === 'object') found = cur.rate_limits;
      for (const v of Array.isArray(cur) ? cur : Object.values(cur)) {
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return found;
}

function parseLineTimestamp(o) {
  const t = o?.timestamp;
  if (typeof t !== 'string' && typeof t !== 'number') return null;
  const ms = new Date(t).getTime();
  return Number.isFinite(ms) ? ms : null;
}

// -> { rl, tsMs } for the last MAIN rate_limits line in the file, or null.
// A sub-model quota (limit_id other than 'codex', e.g. codex_bengalfox for
// GPT-5.3-Codex-Spark) is never used, even when a file carries no main
// allowance: it describes one model's own 300-minute window, and routed by
// window length it landed in the whole-tool 5-hour bucket, painting 0% for
// all of ChatGPT on 2026-09-01 and 2026-09-11 (TT-062). A file with only
// sub-model lines yields nothing; the next file with a main line wins.
function lastRateLimitsInFile(path) {
  let latestMain = null;
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch { return null; }
  for (const line of text.split('\n')) {
    if (!line.includes('rate_limits')) continue; // cheap pre-filter
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const rl = findRateLimits(o);
    if (!rl) continue;
    if (!rl.limit_id || rl.limit_id === 'codex') latestMain = { rl, tsMs: parseLineTimestamp(o) };
  }
  return latestMain;
}

// Absolute reset instant (ms) from either shape; null when unknown.
function windowResetsAtMs(w, measuredAtMs) {
  if (typeof w.resets_at === 'number') return w.resets_at * 1000;
  if (typeof w.resets_in_seconds === 'number' && measuredAtMs != null) {
    return measuredAtMs + w.resets_in_seconds * 1000;
  }
  return null;
}

/**
 * Read the current Codex window state from local rollout logs.
 * @returns {Promise<Array<{tool,bucketLabel,used_percent,remaining,resets_at,measured_at,via,confidence,source_file}>>}
 */
export async function readCodexReadings({ sessionsDir = DEFAULT_SESSIONS_DIR, now = Date.now() } = {}) {
  const files = walkRolloutFiles(sessionsDir)
    .map((p) => ({ p, m: statSync(p).mtimeMs }))
    .sort((a, b) => b.m - a.m);

  const readingsByLabel = new Map();

  // A newly opened rollout can contain only one live window. Walk several
  // recent files and keep the newest timestamped reading for each bucket.
  // File mtime is only a fallback for lines that carry no timestamp: a
  // long-lived rollout can be touched after a genuinely newer reading was
  // written elsewhere.
  for (const { p: file, m: mtimeMs } of files.slice(0, 16)) {
    const found = lastRateLimitsInFile(file);
    if (!found) continue;
    const measuredAtMs = found.tsMs ?? mtimeMs; // line timestamp, else file mtime — never now()
    for (const key of ['primary', 'secondary']) {
      const w = found.rl[key];
      if (!w || typeof w.used_percent !== 'number') continue;
      const resetsAtMs = windowResetsAtMs(w, measuredAtMs);
      if (resetsAtMs != null && resetsAtMs <= now) continue; // lapsed window
      const bucketLabel = labelForWindow(w.window_minutes);
      const prior = readingsByLabel.get(bucketLabel);
      if (prior && prior.measuredAtMs >= measuredAtMs) continue;
      readingsByLabel.set(bucketLabel, { measuredAtMs, reading: {
        tool: 'codex',
        bucketLabel,
        used_percent: w.used_percent,
        remaining: Math.max(0, 100 - w.used_percent), // percent unit: headroom
        resets_at: resetsAtMs != null ? new Date(resetsAtMs).toISOString() : null,
        measured_at: new Date(measuredAtMs).toISOString(),
        via: 'local_file',
        confidence: 'measured',
        source_file: file,
      }});
    }
  }
  return [...readingsByLabel.values()].map(({ reading }) => reading);
}
