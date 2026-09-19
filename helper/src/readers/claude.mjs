// Claude Code local-JSONL fallback reader — Tokenburn local helper.
//
// When the browser extension isn't running to capture the real `message_limit`
// SSE event, we RECONSTRUCT Claude Code's 5-hour / weekly utilization from the
// session transcripts Claude Code writes under ~/.claude/projects/**/*.jsonl
// (ccusage-style). Every assistant event carries message.usage token counts
// (input_tokens, output_tokens, cache_creation_input_tokens,
// cache_read_input_tokens) plus an ISO timestamp; the same message can appear
// on several consecutive lines, so events are deduped by message.id+requestId.
//
// >>> THIS IS AN ESTIMATE. <<<
// Anthropic's real limiter applies server-side weighting we cannot observe.
// We approximate it as a weighted token sum (weights ~ relative API pricing:
// output 5x input, cache write 1.25x, cache read 0.1x) and divide by an
// implied capacity CALIBRATED against one real message_limit SSE capture
// (extension/fixtures/claude-message-limit.sample.json):
//   at 2026-07-01T18:20Z the stream reported utilization 0.06 (5h) / 0.16 (7d);
//   this machine's transcripts held ~9.56M weighted tokens in the trailing 5h
//   and ~51.01M in the weekly window at that instant, implying
//   capacity5h ~= 9.56M / 0.06 ~= 159.27M weighted tokens
//   capacity7d ~= 51.01M / 0.16 ~= 318.80M weighted tokens
// Those constants live in helper/local-config.json (claude.capacity5h /
// claude.capacity7d, overridable) and WILL DRIFT as Anthropic changes model
// weighting or plan limits. Rows therefore always carry
// confidence 'reconstructed' — never higher.
//
// Window semantics:
//   5-hour window — utilization from the trailing rolling 5h (an event exactly
//     5h old is excluded); resets_at from ccusage session-block semantics: the
//     block starts at the first activity after the previous block ended,
//     floored to the UTC hour, and ends 5h later. No active block (last
//     activity's block already ended) = lapsed window = no row.
//   weekly cap — utilization over the current anchored week [reset-7d, reset);
//     resets_at = next occurrence of the weekly anchor observed in the SSE
//     fixture (claude.weeklyResetAnchor, overridable).
//
// Reading is incremental: a per-file byte-offset cursor persists in
// helper/local-state.json (state.claude.files) so each run reads only appended
// bytes; first encounters of large files read at most a capped tail (older
// history is skipped — the weekly estimate can start low and converges as the
// week rolls). Parsed events accumulate in state.claude.events, pruned past 7d.
// measured_at = newest event timestamp used — never wall-clock "now".
// Zero dependencies — Node built-ins only.

import { readdirSync, statSync, openSync, readSync, closeSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { loadState, saveState } from '../state.mjs';

const DEFAULT_PROJECTS_DIR = join(homedir(), '.claude', 'projects');

const HOUR_MS = 3_600_000;
const FIVE_H_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * 86_400_000;

// Calibration defaults — see the derivation in the header comment. All of
// these are overridable via local-config.json { "claude": { ... } }.
export const CALIBRATION = {
  // implied weighted-token capacities (ESTIMATES; drift with server weighting)
  capacity5h: 159_270_000,
  capacity7d: 318_800_000,
  // weekly reset anchor from the SSE fixture: windows["7d"].resets_at
  weeklyResetAnchor: 1_783_065_600, // 2026-07-03T08:00:00Z (unix seconds)
  // token weights ~ relative Anthropic API price ratios
  weights: { input: 1, output: 5, cacheCreation: 1.25, cacheRead: 0.1 },
  // first sighting of a file reads at most this many tail bytes
  firstReadTailBytes: 4 * 1024 * 1024,
  // a single incremental read is capped too (protects a cold cursor)
  maxChunkBytes: 8 * 1024 * 1024,
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Weighted token sum for one usage object.
export function weightedTokens(u, w = CALIBRATION.weights) {
  return num(u.input_tokens) * w.input
    + num(u.output_tokens) * w.output
    + num(u.cache_creation_input_tokens) * w.cacheCreation
    + num(u.cache_read_input_tokens) * w.cacheRead;
}

// Parse one transcript line -> { tsMs, key, usage } or null.
// key is the dedup identity (message.id + requestId); null when unidentifiable.
export function parseUsageLine(line) {
  if (!line.includes('"usage"') || !line.includes('assistant')) return null; // cheap pre-filter
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  if (o?.type !== 'assistant') return null;
  const m = o.message;
  const u = m?.usage;
  if (!u || typeof u !== 'object') return null;
  const tsMs = Date.parse(o.timestamp);
  if (!Number.isFinite(tsMs)) return null;
  const key = typeof m.id === 'string' ? `${m.id}:${o.requestId ?? ''}` : null;
  return { tsMs, key, usage: u };
}

export const floorToHour = (ms) => Math.floor(ms / HOUR_MS) * HOUR_MS;

// ccusage session-block walk over chronologically sorted [tsMs, w] events:
// a block anchors at floorToHour(first activity) and spans 5h; activity at or
// after the block end starts a new block. Returns the block containing `now`,
// or null when the last block has already ended (lapsed window).
export function currentBlock(events, nowMs) {
  let start = null;
  let end = null;
  for (const [t] of events) {
    if (t > nowMs) break;
    if (end === null || t >= end) { start = floorToHour(t); end = start + FIVE_H_MS; }
  }
  return end !== null && nowMs < end ? { start, end } : null;
}

// Next weekly reset strictly after now, on the anchor's 7-day grid.
export function nextWeeklyReset(anchorMs, nowMs) {
  let r = anchorMs + Math.ceil((nowMs - anchorMs) / WEEK_MS) * WEEK_MS;
  if (r <= nowMs) r += WEEK_MS;
  return r;
}

// weighted / capacity -> integer percent, clamped 0..100.
export function utilizationPercent(weighted, capacity) {
  if (!(capacity > 0)) return null;
  return Math.min(100, Math.max(0, Math.round((weighted / capacity) * 100)));
}

/**
 * Pure window math: sorted-or-not [tsMs, weighted] events -> readings rows.
 * Emits nothing when there is no in-window activity (no rows, not zero rows).
 */
export function computeReadings(events, {
  nowMs = Date.now(),
  capacity5h = CALIBRATION.capacity5h,
  capacity7d = CALIBRATION.capacity7d,
  weeklyAnchorMs = CALIBRATION.weeklyResetAnchor * 1000,
} = {}) {
  const past = events.filter(([t]) => Number.isFinite(t) && t <= nowMs).sort((a, b) => a[0] - b[0]);
  if (!past.length) return [];

  const reset7 = nextWeeklyReset(weeklyAnchorMs, nowMs);
  const weekStart = reset7 - WEEK_MS;
  const inWeek = past.filter(([t]) => t >= weekStart);
  // trailing rolling 5h: strictly newer than now-5h (exactly-5h-old excluded)
  const in5h = past.filter(([t]) => t > nowMs - FIVE_H_MS);
  if (!inWeek.length && !in5h.length) return []; // no recent activity at all

  const newest = Math.max(...[...inWeek, ...in5h].map(([t]) => t));
  const measured_at = new Date(newest).toISOString();
  const base = { tool: 'claude-code', via: 'local_file', confidence: 'reconstructed', measured_at };
  const sum = (arr) => arr.reduce((s, [, w]) => s + num(w), 0);
  const rows = [];

  const block = currentBlock(past, nowMs); // null = lapsed 5h window -> skip
  const pct5 = utilizationPercent(sum(in5h), capacity5h);
  if (block && in5h.length && pct5 !== null) {
    rows.push({
      ...base,
      bucketLabel: '5-hour window',
      used_percent: pct5,
      resets_at: new Date(block.end).toISOString(),
      raw: { method: 'jsonl-reconstruction', weighted_tokens: Math.round(sum(in5h)), capacity: capacity5h, events: in5h.length },
    });
  }

  const pct7 = utilizationPercent(sum(inWeek), capacity7d);
  if (inWeek.length && pct7 !== null) {
    rows.push({
      ...base,
      bucketLabel: 'weekly cap',
      used_percent: pct7,
      resets_at: new Date(reset7).toISOString(),
      raw: { method: 'jsonl-reconstruction', weighted_tokens: Math.round(sum(inWeek)), capacity: capacity7d, events: inWeek.length },
    });
  }
  return rows;
}

// ---------------------------------------------------------------- file IO ---

function walkJsonlFiles(dir) {
  const out = [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJsonlFiles(p));
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function readBytes(path, start, end) {
  const fd = openSync(path, 'r');
  try {
    const len = end - start;
    const buf = Buffer.alloc(len);
    let done = 0;
    while (done < len) {
      const n = readSync(fd, buf, done, len - done, start + done);
      if (n <= 0) break;
      done += n;
    }
    return buf.subarray(0, done);
  } finally { closeSync(fd); }
}

// Incremental read of one transcript. Returns parsed usage events from the
// COMPLETE lines in [cursor.offset, size) (tail-capped on first sighting) and
// the next cursor. A trailing partial line is left for the next run.
function ingestFile(path, st, cursor, { firstReadTailBytes, maxChunkBytes, seen }) {
  let start;
  let dropFirstPartial = false;
  if (!cursor) {
    start = Math.max(0, st.size - firstReadTailBytes);
    dropFirstPartial = start > 0;
  } else if (st.size < cursor.offset) {
    start = 0; // file shrank (rotation?) — logs are append-only, so restart
  } else {
    start = cursor.offset;
  }
  if (st.size - start > maxChunkBytes) { start = st.size - maxChunkBytes; dropFirstPartial = true; }

  const recentKeys = cursor?.recentKeys ?? [];
  const mkCursor = (offset) => ({ offset, size: st.size, mtimeMs: st.mtimeMs, recentKeys });
  if (start >= st.size) return { events: [], cursor: mkCursor(start) };

  const buf = readBytes(path, start, st.size);
  let from = 0;
  if (dropFirstPartial) {
    const nl = buf.indexOf(0x0a);
    if (nl === -1) return { events: [], cursor: mkCursor(start) };
    from = nl + 1;
  }
  const lastNl = buf.lastIndexOf(0x0a);
  if (lastNl < from) return { events: [], cursor: mkCursor(start + from) };

  for (const k of recentKeys) seen.add(k); // dedup across the append boundary
  const events = [];
  for (const line of buf.subarray(from, lastNl).toString('utf8').split('\n')) {
    const parsed = parseUsageLine(line);
    if (!parsed) continue; // malformed / non-assistant / no usage: skipped
    if (parsed.key) {
      if (seen.has(parsed.key)) continue;
      seen.add(parsed.key);
      recentKeys.push(parsed.key);
      if (recentKeys.length > 16) recentKeys.shift();
    }
    events.push(parsed);
  }
  return { events, cursor: mkCursor(start + lastNl + 1) };
}

function toAnchorMs(v, fallbackSec) {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string') { const t = Date.parse(v); if (Number.isFinite(t)) return t; }
  return fallbackSec * 1000;
}

/**
 * Read Claude Code window state reconstructed from local session transcripts.
 * @param {object} opts
 * @param {string} [opts.projectsDir]  transcripts root (default ~/.claude/projects)
 * @param {string} [opts.statePath]    local-state.json path for tail cursors + event cache
 * @param {object} [opts.config]       local-config.json "claude" section
 * @param {number} [opts.now]          injectable clock (ms)
 * @returns {Promise<Array>} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export async function readClaudeReadings({ projectsDir, statePath, config = {}, now = Date.now() } = {}) {
  if (config.enabled === false) return [];
  const dir = config.projectsDir || projectsDir || DEFAULT_PROJECTS_DIR;
  if (!existsSync(dir)) return []; // no ~/.claude — clean skip

  const weights = { ...CALIBRATION.weights, ...(config.weights ?? {}) };
  const firstReadTailBytes = Number(config.firstReadTailBytes) || CALIBRATION.firstReadTailBytes;
  const maxChunkBytes = Number(config.maxChunkBytes) || CALIBRATION.maxChunkBytes;

  const state = statePath ? loadState(statePath) : { lastWritten: {} };
  const claude = state.claude && typeof state.claude === 'object'
    ? { files: {}, events: [], ...state.claude }
    : { files: {}, events: [] };

  const seen = new Set();
  const nextFiles = {};
  const staleBefore = now - WEEK_MS - 86_400_000; // older files can't hold in-window events
  for (const path of walkJsonlFiles(dir)) {
    let st;
    try { st = statSync(path); } catch { continue; }
    if (st.mtimeMs < staleBefore) continue;
    const cursor = claude.files[path] ?? null;
    if (cursor && cursor.size === st.size && cursor.mtimeMs === st.mtimeMs) {
      nextFiles[path] = cursor; // unchanged — nothing to read
      continue;
    }
    try {
      const { events, cursor: next } = ingestFile(path, st, cursor, { firstReadTailBytes, maxChunkBytes, seen });
      nextFiles[path] = next;
      for (const e of events) {
        const w = weightedTokens(e.usage, weights);
        if (w > 0) claude.events.push([e.tsMs, Math.round(w)]);
      }
    } catch { /* unreadable file: skip, retry next run */ }
  }

  claude.files = nextFiles; // deleted / long-stale files fall off
  claude.events = claude.events
    .filter(([t]) => Number.isFinite(t) && t >= now - WEEK_MS - 60_000)
    .sort((a, b) => a[0] - b[0]);
  if (statePath) { state.claude = claude; saveState(statePath, state); }

  return computeReadings(claude.events, {
    nowMs: now,
    capacity5h: Number(config.capacity5h) || CALIBRATION.capacity5h,
    capacity7d: Number(config.capacity7d) || CALIBRATION.capacity7d,
    weeklyAnchorMs: toAnchorMs(config.weeklyResetAnchor, CALIBRATION.weeklyResetAnchor),
  });
}
