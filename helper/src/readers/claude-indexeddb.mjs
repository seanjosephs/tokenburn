// Claude Desktop IndexedDB reader — Tokenburn local helper.
//
// Claude Desktop persists its own React Query cache to IndexedDB, including
// the exact rate-limit state its own usage popover renders from — continuously,
// just from the app being open, no terminal REPL and no tab-open trick needed
// (unlike statusLine, which is dead for Sean specifically — see Decision #16).
// Verified live 2026-07-05: this reader's approach was checked byte-for-byte
// against v8/src/objects/value-serializer.cc's real SerializationTag values
// and cross-checked against the actual claude.ai/code usage popover before
// being trusted. See project memory claude-desktop-indexeddb-ratelimit-source.md.
//
// This does NOT parse the LevelDB key-value store — large values (this one
// included) are externalized by Chromium into IndexedDB's out-of-line blob
// storage (`.../IndexedDB/https_claude.ai_0.indexeddb.blob/**`), and there is
// only ever one live blob file at a time (it rotates every few seconds), so
// finding the newest file under that tree is sufficient — no LevelDB/SSTable/
// Snappy reader needed.
//
// Deliberately a TARGETED SCAN (helper/src/v8-clone-scan.mjs), not a general
// recursive V8 structured-clone deserializer: this blob is a large, mixed
// React Query persisted-cache dump (conversation history, UI state, etc.);
// we only need a handful of known field names out of it, anchored under the
// "windows" key so a "5h" or "7d" match can't accidentally land on unrelated
// data elsewhere in the buffer.
//
// Torn-read defense: Claude Desktop rewrites this exact region constantly
// (every rate-limit-affecting turn), and the blob file itself rotates every
// few seconds. A read that lands mid-write can decode a structurally valid
// but semantically nonsense value (observed live: a "status" double of
// ~5e149 sitting right next to a byte-perfect resets_at). Every decoded value
// is range-checked before being trusted; anything implausible drops that
// window for this tick rather than reporting garbage as 'measured'.
//
// ── STATUS 2026-07-05: the usage % is NOT in this cache — reader kept UNWIRED ──
// Exhaustive byte-level inspection (Decisions Log #21) confirmed Claude Desktop's
// IndexedDB blob does NOT persist a numeric usage percentage for the model-usage
// windows. It caches only the representative (weekly) window's `resetsAt` + a
// qualitative `status` string ("available"/"approaching") + `representativeClaim`.
// The live "52%/59%" the popover renders lives only in React Query's IN-MEMORY
// cache and is never written to disk (the LevelDB store just references this blob).
// Consequences for the code below — read before "fixing" the scan:
//   • The real window keys are `hourly`/`daily`/`seven_day`, NOT `5h`/`7d`.
//   • There is no `utilization` field under ANY name (nor used/percent/remaining).
//     The `windows`→`5h`/`7d`→`utilization` scan therefore matches nothing on real
//     data. That is a dead end by data shape, not a bug to debug.
//   • So this reader can only ever yield `resets_at`, which can't satisfy
//     buildRow()'s "needs a metric" requirement — hence it stays UNWIRED from
//     index.mjs. Wiring it in would add a reader that can never produce a row.
// Kept in-tree because the format primitives (v8-clone-scan.mjs) are reusable and
// resets_at extraction is verified. Full trail: project memory
// claude-desktop-indexeddb-ratelimit-source.md (2026-07-05 "still later").
//
// Zero dependencies — Node built-ins only.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { findKeyMatches, findFieldValue } from '../v8-clone-scan.mjs';

const DEFAULT_BLOB_DIR = join(
  homedir(), 'Library', 'Application Support', 'Claude',
  'IndexedDB', 'https_claude.ai_0.indexeddb.blob',
);

// IndexedDB's own window-key spelling -> Tokenburn bucket label (byte-for-byte,
// matches claude-statusline.mjs's WINDOW_LABELS convention for the same tool).
export const WINDOW_KEYS = [
  ['5h', '5-hour window'],
  ['7d', 'weekly cap'],
];

const ANCHOR_SCAN_BYTES = 5000; // how far past "windows" to look for a window key
const FIELD_SCAN_BYTES = 500; // how far past a window key's object-start to look for its fields
const MIN_EPOCH_SECONDS = Date.parse('2020-01-01T00:00:00Z') / 1000;
const MAX_EPOCH_SECONDS = Date.parse('2035-01-01T00:00:00Z') / 1000;

function isPlausibleUtilization(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= -0.001 && v <= 1.001;
}

function isPlausibleResetsAtSeconds(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_EPOCH_SECONDS && v <= MAX_EPOCH_SECONDS;
}

/**
 * Pure: scan a Buffer of Claude Desktop's IndexedDB blob bytes for the
 * rate-limit windows. Never throws on malformed input — an implausible or
 * missing value for a window just drops that window from the result.
 * @param {Buffer} buf
 * @param {object} opts
 * @param {number} [opts.now]           injectable clock (ms), for testing
 * @param {number} [opts.measuredAtMs]  the blob file's own mtime
 * @returns {Array} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export function computeIndexedDBReadings(buf, { now = Date.now(), measuredAtMs } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return [];
  const stampMs = measuredAtMs ?? now;

  const windowsHits = findKeyMatches(buf, 'windows');
  if (!windowsHits.length) return [];
  const anchor = windowsHits[0];

  const rows = [];
  for (const [key, label] of WINDOW_KEYS) {
    const keyHits = findKeyMatches(buf, key, { from: anchor, to: anchor + ANCHOR_SCAN_BYTES });
    if (!keyHits.length) continue;
    const fieldRange = { from: keyHits[0], to: keyHits[0] + FIELD_SCAN_BYTES };

    const utilField = findFieldValue(buf, 'utilization', { range: fieldRange, types: ['double'] });
    const resetsField = findFieldValue(buf, 'resetsAt', { range: fieldRange, types: ['double'] });
    const statusField = findFieldValue(buf, 'status', { range: fieldRange, types: ['string'] });

    if (!utilField || !isPlausibleUtilization(utilField.value)) continue; // torn read or absent — skip, don't guess
    if (!resetsField || !isPlausibleResetsAtSeconds(resetsField.value)) continue;

    const resetsAtMs = resetsField.value * 1000;
    if (resetsAtMs <= now) continue; // lapsed window — its state is unknown until the next reset

    rows.push({
      tool: 'claude-code',
      bucketLabel: label,
      used_percent: Math.round(Math.min(1, Math.max(0, utilField.value)) * 100 * 1000) / 1000,
      resets_at: new Date(resetsAtMs).toISOString(),
      measured_at: new Date(stampMs).toISOString(),
      via: 'local_file',
      confidence: 'measured',
      raw: statusField ? { status: statusField.value } : undefined,
    });
  }
  return rows;
}

/**
 * Recursively find the most-recently-modified file under `dir` (the blob
 * directory's hex fanout is normally two levels deep, but this doesn't
 * assume a fixed depth). Missing directory -> null, not a throw.
 */
function findNewestFile(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  let best = null;
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findNewestFile(full);
      if (nested && (!best || nested.mtimeMs > best.mtimeMs)) best = nested;
    } else if (entry.isFile()) {
      let mtimeMs;
      try { mtimeMs = statSync(full).mtimeMs; } catch { continue; }
      if (!best || mtimeMs > best.mtimeMs) best = { path: full, mtimeMs };
    }
  }
  return best;
}

/**
 * Read Claude Desktop's live IndexedDB blob and scan it for rate-limit state.
 * @param {object} opts
 * @param {string} [opts.dir]      blob directory (default: Claude Desktop's real one)
 * @param {object} [opts.config]   local-config.json "claudeIndexedDb" section ({ enabled?, path? })
 * @param {number} [opts.now]      injectable clock (ms)
 * @returns {Promise<Array>} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export async function readClaudeIndexedDBReadings({ dir, config = {}, now = Date.now() } = {}) {
  if (config.enabled === false) return [];
  const blobDir = config.path || dir || DEFAULT_BLOB_DIR;
  const newest = findNewestFile(blobDir);
  if (!newest) return []; // Claude Desktop not installed / never opened / dir moved — clean skip
  let buf;
  try { buf = readFileSync(newest.path); } catch { return []; } // rotated out from under us — skip this tick
  try {
    return computeIndexedDBReadings(buf, { now, measuredAtMs: newest.mtimeMs });
  } catch {
    return []; // never let a malformed/torn blob crash the helper
  }
}
