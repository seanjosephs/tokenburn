// Codex token-volume reader — Tokenburn local helper (TT-063).
//
// Feeds token_usage with one row per LOCAL day: the tokens this Mac's Codex
// actually sent and received, from the same rollout logs codex.mjs reads for
// rate limits. Replaces the one-time manual hover import, which never refreshed.
//
// Sources: ~/.codex/sessions/<Y>/<M>/<D>/rollout-*.jsonl and the flat
// ~/.codex/archived_sessions/rollout-*.jsonl Codex moves older threads into.
//
// What counts: each `event_msg` of type `token_count` carries
// `info.last_token_usage` — one model call's input (cached included), output
// (reasoning included) and total. We sum those per local day of the line's
// timestamp. Two things are NOT calls and are skipped:
//   * a repeat emission: the same `total_token_usage` as the event before it
//     in the file (Codex re-emits a count without a new call);
//   * a fork's replay: a rollout whose session_meta has `forked_from_id`
//     begins by copying the parent's whole history, token events included,
//     stamped in one burst at the fork instant. Every line before the first
//     gap longer than FORK_BURST_GAP_MS is replay; the parent's own file
//     already counted those calls on their real days.
// `total_token_usage` itself is not summed: it is not continuous across a
// fork, so differencing it misattributes tokens.
//
// This is a floor for the tool, not Codex's own figure: usage from other
// machines or cloud tasks never reaches these files, and Codex's usage hover
// buckets by UTC day. Rows carry source 'codex_rollout' so they never collide
// with a manual import.
//
// Incremental: per-file per-day sums persist in local-state.json
// (state.codexTokens.files), keyed by mtime+size, so an unchanged file is
// never re-read. A file whose mtime predates the window cannot hold an event
// inside it, so it is neither read nor kept.
// Zero dependencies — Node built-ins only.

import { readdirSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { loadState, saveState } from '../state.mjs';
import { dayKey } from './activity.mjs';

const CODEX_DIR = join(homedir(), '.codex');
export const CODEX_TOKEN_ROOTS = [join(CODEX_DIR, 'sessions'), join(CODEX_DIR, 'archived_sessions')];
export const SOURCE = 'codex_rollout';
export const FORK_BURST_GAP_MS = 2000;

export const CODEX_TOKEN_DEFAULTS = {
  keepDays: 35,  // days emitted and cached (Value reads 30)
};

function walkRolloutFiles(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkRolloutFiles(p, out);
    else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) out.push(p);
  }
  return out;
}

// Yield a file's lines without holding it in one string (live rollouts pass
// 200MB; V8 caps a string near 512MB).
function* fileLines(path, chunkBytes = 8 * 1024 * 1024) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(chunkBytes);
    let rest = '';
    for (;;) {
      const n = readSync(fd, buf, 0, chunkBytes, null);
      if (n <= 0) break;
      const parts = (rest + buf.toString('utf8', 0, n)).split('\n');
      rest = parts.pop();
      yield* parts;
    }
    if (rest) yield rest;
  } finally { closeSync(fd); }
}

function lineTimestampMs(line) {
  // Every rollout line opens with {"timestamp":"…"; read it without parsing.
  if (!line.startsWith('{"timestamp":"')) return null;
  const end = line.indexOf('"', 14);
  const ms = Date.parse(line.slice(14, end));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Per-local-day call totals for one rollout's lines.
 * @returns {{ [day: string]: { input: number, output: number, total: number, calls: number } }}
 */
export function tokensFromRolloutLines(lines, { dayOf = dayKey } = {}) {
  const days = {};
  let inReplay = false;
  let prevTs = null;
  let prevSig = null;
  for (const line of lines) {
    if (!line) continue;
    const ts = lineTimestampMs(line);
    if (inReplay && ts != null && prevTs != null && ts - prevTs > FORK_BURST_GAP_MS) inReplay = false;
    if (ts != null) prevTs = ts;
    const isMeta = line.includes('"type":"session_meta"');
    if (!isMeta && !line.includes('"token_count"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'session_meta') {
      if (o.payload?.forked_from_id) inReplay = true;
      continue;
    }
    if (o.payload?.type !== 'token_count') continue;
    const info = o.payload.info;
    const call = info?.last_token_usage;
    if (!call || ts == null) continue;
    const sig = JSON.stringify(info.total_token_usage ?? null);
    const repeat = sig === prevSig;
    prevSig = sig;
    if (inReplay || repeat) continue;
    const d = days[dayOf(ts)] ??= { input: 0, output: 0, total: 0, calls: 0 };
    const input = Number(call.input_tokens) || 0;
    const output = Number(call.output_tokens) || 0;
    d.input += input;
    d.output += output;
    d.total += Number(call.total_tokens) || input + output;
    d.calls += 1;
  }
  return days;
}

/**
 * token_usage rows (granularity 'day', model 'all') for the trailing keepDays.
 * Persists its per-file cache when statePath is given.
 */
export async function readCodexTokenUsage({
  roots = CODEX_TOKEN_ROOTS, statePath = null, now = Date.now(), config = {},
} = {}) {
  const cfg = { ...CODEX_TOKEN_DEFAULTS, ...config };
  const windowStartMs = now - cfg.keepDays * 86_400_000;
  const cutoff = dayKey(windowStartMs);

  const state = statePath ? loadState(statePath) : { lastWritten: {} };
  const prior = state.codexTokens?.files ?? {};
  const files = {};
  for (const root of roots) {
    for (const path of walkRolloutFiles(root)) {
      let st;
      try { st = statSync(path); } catch { continue; }
      if (st.mtimeMs < windowStartMs) continue;
      const cached = prior[path];
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) { files[path] = cached; continue; }
      let days;
      try { days = tokensFromRolloutLines(fileLines(path)); } catch { continue; }
      for (const day of Object.keys(days)) if (day < cutoff) delete days[day];
      files[path] = { mtimeMs: st.mtimeMs, size: st.size, days };
    }
  }
  if (statePath) {
    const fresh = loadState(statePath); // other lanes may have written since
    fresh.codexTokens = { files };
    saveState(statePath, fresh);
  }

  const byDay = {};
  for (const { days } of Object.values(files)) {
    for (const [day, d] of Object.entries(days)) {
      if (day < cutoff) continue;
      const t = byDay[day] ??= { input: 0, output: 0, total: 0, calls: 0, files: 0 };
      t.input += d.input; t.output += d.output; t.total += d.total; t.calls += d.calls; t.files += 1;
    }
  }
  return Object.keys(byDay).sort().filter((day) => byDay[day].total > 0).map((day) => ({
    tool_slug: 'codex',
    day,
    granularity: 'day',
    model: 'all',
    input_tokens: byDay[day].input,
    output_tokens: byDay[day].output,
    total_tokens: byDay[day].total,
    source: SOURCE,
    notes: null,
    metadata: { calls: byDay[day].calls, files: byDay[day].files },
  }));
}
