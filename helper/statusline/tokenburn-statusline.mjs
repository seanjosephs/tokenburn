#!/usr/bin/env node
// Tokenburn statusLine — persists Claude Code's REAL rate-limit state locally.
//
// Claude Code hands its configured statusLine command a JSON payload on stdin
// every turn. For Claude.ai Pro/Max sessions that payload carries
//   rate_limits.five_hour  { used_percentage, resets_at }
//   rate_limits.seven_day  { used_percentage, resets_at }
// — the SAME server figure the `anthropic-ratelimit-unified-5h/-7d` response
// headers carry, delivered locally with NO API call, NO token replay, NO ToS
// exposure. Claude Code reads those headers every turn and would otherwise
// discard them; this catches them.
//
// We normalize the two windows into ~/.claude/rate_limits.json (atomic write)
// so the local helper's claude-statusline reader can pick them up on its 5-min
// tick, and we print a compact line so this doubles as a real status line.
//
// Design rules:
//   * NEVER throws — a statusLine command that errors breaks the CLI prompt.
//     Every path ends in a printed line and exit 0.
//   * NEVER clobbers a good file with nulls: `rate_limits` is absent until the
//     first API response in a session, so when it's missing we leave the last
//     good file untouched and just print.
//   * Zero dependencies — Node built-ins only.
//
// Wire it in ~/.claude/settings.json:
//   { "statusLine": { "type": "command",
//       "command": "node /ABS/PATH/token-tool/helper/statusline/tokenburn-statusline.mjs" } }
//
// Debug: set TOKENBURN_STATUSLINE_DEBUG=1 to also dump the full raw payload to
// ~/.claude/rate_limits.debug.json (use once to confirm the field shape on your
// Claude Code version, then unset).

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

const OUT = process.env.TOKENBURN_RATE_LIMITS_PATH
  || join(homedir(), '.claude', 'rate_limits.json');

// --- tolerant field extraction (field names may drift across CLI versions) ---

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Pull { used_percentage, resets_at } out of a window object under any of the
// name variants Claude Code has shipped. NB: we deliberately do NOT accept a
// `utilization`/`utilization_percentage` field — the sibling SSE field named
// `utilization` is a 0..1 FRACTION (see extension/fixtures/claude-message-limit.sample.json),
// so treating it as a 0-100 percent would under-report 100x. If a future CLI
// build uses a different field name, TOKENBURN_STATUSLINE_DEBUG=1 reveals it and
// we add it deliberately.
function normalizeWindow(w) {
  if (!w || typeof w !== 'object') return null;
  const pct = numOrNull(w.used_percentage) ?? numOrNull(w.used_percent);
  if (pct === null) return null;
  const resets = numOrNull(w.resets_at) ?? numOrNull(w.reset_at) ?? numOrNull(w.resetsAt);
  const out = { used_percentage: pct };
  if (resets !== null) out.resets_at = resets;
  return out;
}

// Find the rate_limits object and its two windows, tolerant of nesting.
function extractWindows(payload) {
  const rl = payload?.rate_limits ?? payload?.rateLimits ?? null;
  if (!rl || typeof rl !== 'object') return null;
  const five = normalizeWindow(rl.five_hour ?? rl.fiveHour ?? rl['5h'] ?? rl.primary);
  const seven = normalizeWindow(rl.seven_day ?? rl.sevenDay ?? rl['7d'] ?? rl.weekly ?? rl.secondary);
  if (!five && !seven) return null;
  return { five, seven };
}

function atomicWriteJson(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2));
  renameSync(tmp, path); // atomic on same filesystem
}

// Compact human line for the status bar. "-" when a window is unknown.
function statusText(win) {
  const seg = (label, w) => `${label} ${w ? Math.round(w.used_percentage) + '%' : '-'}`;
  return `⛽ ${seg('5h', win?.five)} · ${seg('wk', win?.seven)}`;
}

function main() {
  let raw = '';
  try { raw = readFileSync(0, 'utf8'); } catch { /* no stdin — print a bare line */ }

  let payload = null;
  if (raw.trim()) { try { payload = JSON.parse(raw); } catch { payload = null; } }

  if (process.env.TOKENBURN_STATUSLINE_DEBUG === '1' && payload) {
    try { atomicWriteJson(OUT.replace(/\.json$/, '') + '.debug.json', payload); } catch { /* debug best-effort */ }
  }

  const win = payload ? extractWindows(payload) : null;

  if (win) {
    // MERGE, don't rebuild: a turn may deliver only the binding window, so a
    // fresh five_hour must not erase a still-good seven_day (or vice versa).
    // Each window carries its OWN measured_at (epoch secs), stamped only when
    // that window is refreshed this turn — a carried-forward window keeps its
    // real age so the reader never reports it as freshly measured.
    let prev = {};
    try { const p = JSON.parse(readFileSync(OUT, 'utf8')); if (p && typeof p === 'object') prev = p; } catch { /* no/again-bad prev */ }
    const nowSec = Math.floor(Date.now() / 1000);
    const merge = (fresh, old) => {
      if (fresh) return { ...fresh, measured_at: nowSec };
      return old && typeof old === 'object' ? old : undefined; // carry forward, own measured_at
    };
    const file = { updated_at: nowSec, source: 'claude-code-statusline' };
    const five = merge(win.five, prev.five_hour);
    const seven = merge(win.seven, prev.seven_day);
    if (five) file.five_hour = five;
    if (seven) file.seven_day = seven;
    try { atomicWriteJson(OUT, file); } catch { /* persist best-effort; never break the prompt */ }
  }
  // rate_limits absent (early in a session): leave the last good file in place.

  // Prefer live windows for the printed line; fall back to whatever last landed.
  let show = win;
  if (!show) {
    try { const last = JSON.parse(readFileSync(OUT, 'utf8')); show = { five: last.five_hour, seven: last.seven_day }; }
    catch { show = null; }
  }
  process.stdout.write(statusText(show) + '\n');
}

try { main(); } catch { process.stdout.write('⛽ 5h - · wk -\n'); }
