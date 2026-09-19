// Claude Code statusLine reader — Tokenburn local helper.
//
// The REAL, MEASURED Claude 5-hour / weekly state, obtained with zero API calls
// and zero ToS exposure. Claude Code receives its true quota in the
// `anthropic-ratelimit-unified-5h/-7d` response headers every turn and surfaces
// them to a configured statusLine command; our statusLine
// (helper/statusline/tokenburn-statusline.mjs) writes them to
// ~/.claude/rate_limits.json. This reader reads that file — exactly the way the
// Codex reader reads Codex's own rollout logs.
//
// Confidence 'measured': this is the server's own number, so it OUTRANKS the
// reconstructed JSONL estimate (helper/src/readers/claude.mjs) in
// bucket_status's confidence-aware selection. In helper/src/index.mjs the two
// are merged with preferByKey(statusline, reconstructed) — the reconstructed
// reader only fills a window the statusLine hasn't refreshed (e.g. a lapsed
// 5-hour block while Sean is away).
//
// Freshness discipline mirrors codex.mjs:
//   * measured_at = the file's own updated_at (else its mtime) — never "now":
//     a file written hours ago must not masquerade as a fresh measurement.
//   * a window whose reset has already passed is skipped — its utilization
//     describes a lapsed window; the new window's state is unknown until the
//     next turn rewrites the file.
// Zero dependencies — Node built-ins only.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const DEFAULT_PATH = join(homedir(), '.claude', 'rate_limits.json');

// statusLine window key -> Tokenburn bucket label (byte-for-byte).
export const WINDOW_LABELS = [
  ['five_hour', '5-hour window'],
  ['seven_day', 'weekly cap'],
];

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// One normalized window -> { used_percent, resetsAtMs, measuredAtMs? } or null.
export function normalizeWindow(w) {
  if (!w || typeof w !== 'object') return null;
  const pct = numOrNull(w.used_percentage) ?? numOrNull(w.used_percent);
  if (pct === null) return null;
  const resetsSec = numOrNull(w.resets_at) ?? numOrNull(w.reset_at);
  const measuredSec = numOrNull(w.measured_at);
  return {
    used_percent: pct,
    resetsAtMs: resetsSec != null ? resetsSec * 1000 : null,
    measuredAtMs: measuredSec != null ? measuredSec * 1000 : null,
  };
}

/**
 * Pure: normalized rate_limits.json object -> readings rows.
 * @param {object} data   parsed file: { five_hour?, seven_day?, updated_at? }
 * @param {object} opts
 * @param {number} [opts.now]           injectable clock (ms)
 * @param {number} [opts.measuredAtMs]  file-level fallback observation time (ms)
 * @param {number|null} [opts.maxAgeMs] drop a window whose measurement is older
 *   than this, so an idle-in-Claude-Code stretch lets the reconstructed fallback
 *   (or honest staleness) take back over instead of a days-old number heartbeating
 *   as 'measured' + fresh. null disables the guard.
 */
export function computeStatuslineReadings(data, { now = Date.now(), measuredAtMs, maxAgeMs = null } = {}) {
  if (!data || typeof data !== 'object') return [];
  const fileStamp = measuredAtMs
    ?? (numOrNull(data.updated_at) != null ? numOrNull(data.updated_at) * 1000 : now);
  const rows = [];
  for (const [key, label] of WINDOW_LABELS) {
    const w = normalizeWindow(data[key]);
    if (!w) continue;
    if (w.resetsAtMs != null && w.resetsAtMs <= now) continue; // lapsed window
    const stampMs = w.measuredAtMs ?? fileStamp; // per-window time, else file-level
    if (maxAgeMs != null && now - stampMs > maxAgeMs) continue; // too stale — yield to fallback
    rows.push({
      tool: 'claude-code',
      bucketLabel: label,
      used_percent: w.used_percent,
      remaining: Math.max(0, 100 - w.used_percent), // display/debug only (not persisted)
      resets_at: w.resetsAtMs != null ? new Date(w.resetsAtMs).toISOString() : null,
      measured_at: new Date(stampMs).toISOString(),
      via: 'local_file',
      confidence: 'measured',
    });
  }
  return rows;
}

/**
 * Read Claude's measured window state from the statusLine-written file.
 * @param {object} opts
 * @param {string} [opts.path]     rate_limits.json path (default ~/.claude/rate_limits.json)
 * @param {object} [opts.config]   local-config.json "claudeStatusline" section ({ enabled?, path? })
 * @param {number} [opts.now]      injectable clock (ms)
 * @returns {Promise<Array>} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export async function readClaudeStatuslineReadings({ path, config = {}, now = Date.now() } = {}) {
  if (config.enabled === false) return [];
  const file = config.path || path || DEFAULT_PATH;
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch { return []; } // no file yet -> clean skip
  let data;
  try { data = JSON.parse(raw); } catch { return []; } // half-written / corrupt -> skip this tick
  // If updated_at is absent, fall back to the file's mtime rather than "now".
  let measuredAtMs;
  if (numOrNull(data.updated_at) == null) {
    try { measuredAtMs = statSync(file).mtimeMs; } catch { measuredAtMs = now; }
  }
  // Max measurement age before a window yields back to the fallback. Default
  // 24h: normal daily use never trips it; a multi-day gap self-heals. Set
  // claudeStatusline.maxAgeMinutes to a number to tune, or null to disable.
  const rawMax = config.maxAgeMinutes;
  const maxAgeMin = rawMax === null ? null : (Number.isFinite(rawMax) ? rawMax : 1440);
  const maxAgeMs = maxAgeMin == null ? null : maxAgeMin * 60_000;
  return computeStatuslineReadings(data, { now, measuredAtMs, maxAgeMs });
}
