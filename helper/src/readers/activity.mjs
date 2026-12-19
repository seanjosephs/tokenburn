// Activity reader — Tokenburn local helper.
//
// Feeds the Value tab's ENGAGEMENT numbers: how much Sean actually worked in
// each tool per day — sessions, turns, active minutes, distinct projects.
// The local session logs are the only honest source: no consumer usage API
// exists for Claude Max / ChatGPT Plus / Google AI Pro. The same files that
// FAILED for rate-limit guessing (server-side weighting is unobservable) are
// EXACT for activity: every line carries a timestamp.
//
// Sources:
//   * Claude Code — ~/.claude/projects/<project-slug>/<session>.jsonl
//       session = the file's sessionId · turn = distinct assistant message.id
//       project = the project directory slug
//   * Codex — ~/.codex/sessions/<Y>/<M>/<D>/rollout-*.jsonl
//       session = the file · turn ≈ turn_context lines (documented approximation)
//       project = session_meta payload cwd when present
//
// ACTIVE MINUTES: per tool per LOCAL day, event timestamps are merged into
// blocks — a gap > gapMinutes (default 15) ends a block; each block counts
// max(1 minute, its span). Deliberately an "hands-on time" floor, not a claim
// of attention.
//
// Incremental like the claude reader: per-file byte cursors + per-day
// aggregates persist in local-state.json (state.activity), days pruned past
// keepDays (35). First sighting of a file reads a capped tail, so history
// before install reads low — the Value tab says "collecting" honestly.
// Zero dependencies — Node built-ins only.

import { readdirSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { homedir } from 'node:os';
import { loadState, saveState } from '../state.mjs';

const DEFAULT_CLAUDE_DIR = join(homedir(), '.claude', 'projects');
const DEFAULT_CLAUDE_ENTERPRISE_DIR = join(homedir(), '.claude-enterprise', 'projects');
const DEFAULT_CODEX_DIR = join(homedir(), '.codex', 'sessions');
const DEFAULT_ANTIGRAVITY_DIR = join(homedir(), '.gemini', 'antigravity', 'brain');

export const ACTIVITY_DEFAULTS = {
  gapMinutes: 15,          // a silence longer than this ends an active block
  keepDays: 35,            // per-day aggregates kept in state (Value reads 30)
  emitDays: 3,             // re-emit the trailing N days each run (idempotent upsert)
  firstReadTailBytes: 2 * 1024 * 1024,
  maxChunkBytes: 8 * 1024 * 1024,
};

// Local-date key: activity days follow the machine's clock (the human's day).
export function dayKey(tsMs) {
  const d = new Date(tsMs);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Merge a sorted list of [startMs,endMs] blocks with one new instant.
export function mergeInstant(blocks, tsMs, gapMs) {
  // binary-search-free: blocks are few (a day of work is a handful of blocks)
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (tsMs >= b[0] - gapMs && tsMs <= b[1] + gapMs) {
      b[0] = Math.min(b[0], tsMs);
      b[1] = Math.max(b[1], tsMs);
      // absorb a neighbor the widened block now touches
      const n = blocks[i + 1];
      if (n && n[0] - b[1] <= gapMs) { b[1] = Math.max(b[1], n[1]); blocks.splice(i + 1, 1); }
      const p = blocks[i - 1];
      if (p && b[0] - p[1] <= gapMs) { p[1] = Math.max(p[1], b[1]); blocks.splice(i, 1); }
      return;
    }
    if (tsMs < b[0] - gapMs) { blocks.splice(i, 0, [tsMs, tsMs]); return; }
  }
  blocks.push([tsMs, tsMs]);
}

// Blocks -> whole active minutes (each block counts at least one minute).
export function blocksToMinutes(blocks) {
  let ms = 0;
  for (const [s, e] of blocks) ms += Math.max(60_000, e - s);
  return Math.round(ms / 60_000);
}

// ---------------------------------------------------------------- parsing ---

// Antigravity transcript line -> { tsMs, isTurn? } or null.
export function parseAntigravityActivityLine(line) {
  if (!line.includes('"created_at"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const tsMs = Date.parse(o?.created_at);
  if (!Number.isFinite(tsMs)) return null;
  const out = { tsMs };
  if (o.type === 'USER_INPUT' || o.source === 'USER_EXPLICIT') out.isTurn = true;
  return out;
}

// Claude transcript line -> { tsMs, turnKey?, sessionId? } or null.
export function parseClaudeActivityLine(line) {
  if (!line.includes('"timestamp"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const tsMs = Date.parse(o?.timestamp);
  if (!Number.isFinite(tsMs)) return null;
  const out = { tsMs };
  if (o.type === 'assistant' && typeof o.message?.id === 'string') out.turnKey = o.message.id;
  if (typeof o.sessionId === 'string') out.sessionId = o.sessionId;
  return out;
}

// Codex rollout line -> { tsMs, isTurn, cwd? } or null.
export function parseCodexActivityLine(line) {
  if (!line.includes('"timestamp"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const tsMs = Date.parse(o?.timestamp);
  if (!Number.isFinite(tsMs)) return null;
  const out = { tsMs, isTurn: o.type === 'turn_context' };
  if (o.type === 'session_meta') {
    // DFS for a cwd anywhere in the payload (schema drifts across builds)
    const stack = [o.payload];
    while (stack.length) {
      const c = stack.pop();
      if (!c || typeof c !== 'object') continue;
      if (typeof c.cwd === 'string') { out.cwd = c.cwd; break; }
      for (const v of Object.values(c)) if (v && typeof v === 'object') stack.push(v);
    }
  }
  return out;
}

// ------------------------------------------------------------------- files ---

function walkFiles(dir, match) {
  const out = [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p, match));
    else if (e.isFile() && match(e.name)) out.push(p);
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

// Incremental complete-line read from a cursor (same shape as claude.mjs).
function readNewLines(path, st, cursor, { firstReadTailBytes, maxChunkBytes }) {
  let start;
  let dropFirstPartial = false;
  if (!cursor) {
    start = Math.max(0, st.size - firstReadTailBytes);
    dropFirstPartial = start > 0;
  } else if (st.size < cursor.offset) {
    start = 0;
  } else {
    start = cursor.offset;
  }
  if (st.size - start > maxChunkBytes) { start = st.size - maxChunkBytes; dropFirstPartial = true; }
  const mk = (offset) => ({ offset, size: st.size });
  if (start >= st.size) return { lines: [], cursor: mk(start) };
  const buf = readBytes(path, start, st.size);
  let from = 0;
  if (dropFirstPartial) {
    const nl = buf.indexOf(0x0a);
    if (nl === -1) return { lines: [], cursor: mk(start) };
    from = nl + 1;
  }
  const lastNl = buf.lastIndexOf(0x0a);
  if (lastNl < from) return { lines: [], cursor: mk(start + from) };
  return {
    lines: buf.subarray(from, lastNl).toString('utf8').split('\n'),
    cursor: mk(start + lastNl + 1),
  };
}

// --------------------------------------------------------------- aggregate ---

// state.activity.days["<tool>|<day>"] =
//   { sessions:[ids], turns, turnKeys:[recent], blocks:[[s,e]...], projects:[names] }
function dayEntry(days, tool, day) {
  const k = `${tool}|${day}`;
  if (!days[k]) days[k] = { sessions: [], turns: 0, turnKeys: [], blocks: [], projects: [] };
  return days[k];
}

function addUnique(arr, v, cap = 64) {
  if (v == null || arr.includes(v)) return;
  arr.push(v);
  if (arr.length > cap) arr.shift();
}

function ingestEvent(days, tool, ev, meta, gapMs) {
  const e = dayEntry(days, tool, dayKey(ev.tsMs));
  mergeInstant(e.blocks, ev.tsMs, gapMs);
  addUnique(e.sessions, meta.session);
  addUnique(e.projects, meta.project);
  if (ev.turnKey !== undefined || ev.isTurn) {
    const key = ev.turnKey ?? null;
    if (key) {
      if (!e.turnKeys.includes(key)) { e.turnKeys.push(key); if (e.turnKeys.length > 64) e.turnKeys.shift(); e.turns++; }
    } else {
      e.turns++; // codex turn_context lines are one-per-turn, no dedup key needed
    }
  }
}

function pruneDays(days, nowMs, keepDays) {
  const cutoff = dayKey(nowMs - keepDays * 86_400_000);
  for (const k of Object.keys(days)) {
    const day = k.slice(k.indexOf('|') + 1);
    if (day < cutoff) delete days[k];
  }
}

// -------------------------------------------------------------------- main ---

/**
 * Scan Claude Code + Codex session logs incrementally and return per-tool
 * per-day activity rows for the trailing emitDays (plus any older day whose
 * aggregate changed this run). Rows: { tool_slug, day, sessions, turns,
 * active_minutes, projects }.
 */
export async function readActivity({
  claudeDir = DEFAULT_CLAUDE_DIR,
  claudeEnterpriseDir = DEFAULT_CLAUDE_ENTERPRISE_DIR,
  codexDir = DEFAULT_CODEX_DIR,
  antigravityDir = DEFAULT_ANTIGRAVITY_DIR,
  statePath,
  config = {},
  now = Date.now(),
} = {}) {
  if (config.enabled === false) return [];
  const cfg = { ...ACTIVITY_DEFAULTS, ...config };
  const gapMs = cfg.gapMinutes * 60_000;

  const state = loadState(statePath);
  const act = state.activity && typeof state.activity === 'object' ? state.activity : {};
  state.activity = act;
  act.files = act.files && typeof act.files === 'object' ? act.files : {};
  act.days = act.days && typeof act.days === 'object' ? act.days : {};

  const changedDays = new Set();

  const scan = (files, tool, parseLine, metaFor) => {
    for (const path of files) {
      let st;
      try { st = statSync(path); } catch { continue; }
      const cur = act.files[path];
      if (cur && cur.size === st.size) continue; // untouched since last run
      const { lines, cursor } = readNewLines(path, st, cur, cfg);
      act.files[path] = cursor;
      if (!lines.length) continue;
      const meta = metaFor(path);
      for (const line of lines) {
        const ev = parseLine(line);
        if (!ev) continue;
        if (ev.sessionId) meta.session = ev.sessionId;
        if (ev.cwd) meta.project = basename(ev.cwd);
        ingestEvent(act.days, tool, ev, meta, gapMs);
        changedDays.add(`${tool}|${dayKey(ev.tsMs)}`);
      }
    }
  };

  scan(
    walkFiles(claudeDir, (n) => n.endsWith('.jsonl')), 'claude-code', parseClaudeActivityLine,
    // session falls back to the filename (it IS the session uuid); project = the dir slug
    (path) => ({ session: basename(path, '.jsonl'), project: basename(dirname(path)) }),
  );
  scan(
    walkFiles(claudeEnterpriseDir, (n) => n.endsWith('.jsonl')), 'claude-enterprise', parseClaudeActivityLine,
    (path) => ({ session: basename(path, '.jsonl'), project: basename(dirname(path)) }),
  );
  scan(
    walkFiles(codexDir, (n) => /^rollout-.*\.jsonl$/.test(n)), 'codex', parseCodexActivityLine,
    (path) => ({ session: basename(path, '.jsonl'), project: null }),
  );
  scan(
    walkFiles(antigravityDir, (n) => n === 'transcript.jsonl'), 'antigravity', parseAntigravityActivityLine,
    // path: <brain>/<conversation-uuid>/.system_generated/logs/transcript.jsonl
    (path) => ({ session: basename(dirname(dirname(dirname(path)))), project: null }),
  );

  pruneDays(act.days, now, cfg.keepDays);
  saveState(statePath, state);

  // Emit trailing emitDays + any older day that changed this run.
  const emitCutoff = dayKey(now - cfg.emitDays * 86_400_000);
  const rows = [];
  for (const [k, e] of Object.entries(act.days)) {
    const sep = k.indexOf('|');
    const tool = k.slice(0, sep);
    const day = k.slice(sep + 1);
    if (day < emitCutoff && !changedDays.has(k)) continue;
    rows.push({
      tool_slug: tool,
      day,
      sessions: e.sessions.length,
      turns: e.turns,
      active_minutes: blocksToMinutes(e.blocks),
      projects: e.projects.length,
    });
  }
  return rows.sort((a, b) => a.tool_slug.localeCompare(b.tool_slug) || a.day.localeCompare(b.day));
}
