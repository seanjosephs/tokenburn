// Google Antigravity CLI reader — Tokenburn local helper.
//
// Reads Antigravity's documented `agy usage` output (read-only, zero prompt cost)
// and emits measured readings for Antigravity's three quota pools:
//   * Gemini · 5-hour   (rolling 5h compute pool across Gemini models)
//   * Gemini · weekly   (cumulative weekly Gemini pool)
//   * Partner models    (separate rate-limit pool for Claude / GPT inside Antigravity)
//
// Zero npm dependencies — Node built-ins only.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const TOOL = 'antigravity';

const candidateBinPaths = (home) => [
  join(home, '.local', 'bin', 'agy'),
  '/opt/homebrew/bin/agy',
  '/usr/local/bin/agy',
];

// The second argument is the machine to look at (discover.mjs passes its own).
export function resolveAntigravityBin(config = {}, { env = process.env, exists = existsSync, home = homedir() } = {}) {
  if (config.binPath) return config.binPath;
  if (env.TOKENTOOL_ANTIGRAVITY_BIN) return env.TOKENTOOL_ANTIGRAVITY_BIN;
  for (const cand of candidateBinPaths(home)) if (exists(cand)) return cand;
  return 'agy';
}

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clampPct = (v) => Math.max(0, Math.min(100, v));

const RESETS_IN_RE = /resets?\s+in\s+(?:(\d+)\s*d(?:ays?)?\s*)?(?:(\d+)\s*(?:hours?|hrs?|hr|h)\b\s*)?(?:(\d+)\s*(?:minutes?|mins?|min|m)\b)?/i;

function parseResetIso(raw, nowMs) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return ms > nowMs ? new Date(ms).toISOString() : null;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed > nowMs ? new Date(parsed).toISOString() : null;
    const rel = raw.match(RESETS_IN_RE);
    if (rel && (rel[1] || rel[2] || rel[3])) {
      const ms = (Number(rel[1] || 0) * 86400 + Number(rel[2] || 0) * 3600 + Number(rel[3] || 0) * 60) * 1000;
      return ms > 0 ? new Date(nowMs + ms).toISOString() : null;
    }
  }
  return null;
}

function usedPercentFromEntry(entry) {
  const used = numOrNull(entry?.usedPercent ?? entry?.used_percent ?? entry?.utilization);
  if (used !== null) return clampPct(used);
  const rem = numOrNull(entry?.remainingPercent ?? entry?.remaining_percent ?? entry?.remainingPct);
  if (rem !== null) return clampPct(100 - rem);
  const remFrac = numOrNull(entry?.remaining_fraction ?? entry?.remainingFraction);
  if (remFrac !== null) return clampPct(Math.round((1 - remFrac) * 10000) / 100);
  const usedFrac = numOrNull(entry?.used_fraction ?? entry?.usedFraction);
  if (usedFrac !== null) return clampPct(Math.round(usedFrac * 10000) / 100);
  return null;
}

function classifyBucketLabel(name = '', windowKind = '') {
  const hay = `${name} ${windowKind}`.toLowerCase();
  if (/3p|claude|gpt|partner|third[\s-]?party|anthropic|openai/.test(hay)) return 'Partner models';
  if (/week|7[\s-]?d|seven[\s-]?day/.test(hay)) return 'Gemini · weekly';
  if (/gemini|5[\s-]?h|five[\s-]?hour|current|session/.test(hay)) return 'Gemini · 5-hour';
  return null;
}

/**
 * Pure: parse structured JSON or text output from `agy usage` into reader rows.
 */
export function parseAntigravityUsage(output, { now = Date.now(), measuredAt, trace = null } = {}) {
  if (!output) return [];
  const measured_at = measuredAt || new Date(now).toISOString();
  const base = { tool: TOOL, via: 'api_endpoint', confidence: 'measured', measured_at };
  const rows = [];
  const seen = new Set();

  // `from` is the part of the payload a row came out of. trace.used collects
  // those, and trace.payload the parsed reply, so observe.mjs can list what
  // was not written: the 5-hour Partner bucket beside the weekly one, say.
  const pushRow = (bucketLabel, usedPct, resetsAt, from = null) => {
    if (!bucketLabel || usedPct == null || seen.has(bucketLabel)) return;
    seen.add(bucketLabel);
    if (from && trace) trace.used.add(from);
    rows.push({
      ...base,
      bucketLabel,
      used_percent: clampPct(usedPct),
      resets_at: resetsAt ?? null,
    });
  };

  // 1. JSON payload (object or JSON string)
  let parsed = typeof output === 'object' ? output : null;
  if (!parsed && typeof output === 'string') {
    const trimmed = output.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { parsed = JSON.parse(trimmed); } catch { /* fall through to text */ }
    }
  }
  if (parsed && typeof parsed === 'object') {
    if (trace) trace.payload = parsed;
    const groups = Array.isArray(parsed.command?.data?.groups)
      ? parsed.command.data.groups
      : Array.isArray(parsed.groups) ? parsed.groups : null;
    if (groups) {
      for (const group of groups) {
        if (!group || typeof group !== 'object') continue;
        const gName = group.name || group.group || '';
        const gBuckets = [...(Array.isArray(group.buckets) ? group.buckets : [])].sort((a, b) => {
          // Process weekly Partner buckets ahead of 5h so `Partner models` captures
          // the active weekly cap (e.g. `3p-weekly`) rather than an idle `3p-5h`.
          const aw = /week/i.test(String(a?.window || a?.id || '')) ? 0 : 1;
          const bw = /week/i.test(String(b?.window || b?.id || '')) ? 0 : 1;
          return aw - bw;
        });
        for (const item of gBuckets) {
          if (!item || typeof item !== 'object') continue;
          const label = classifyBucketLabel(`${gName} ${item.id || ''}`, item.window || item.name || '');
          const pct = usedPercentFromEntry(item);
          const resets = parseResetIso(item.reset_time ?? item.resets_at ?? item.resetsAt ?? item.resetAt, now);
          pushRow(label, pct, resets, item);
        }
      }
      if (rows.length) return rows;
    }

    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.quotas) ? parsed.quotas
      : Array.isArray(parsed.pools) ? parsed.pools
      : Array.isArray(parsed.models) ? parsed.models
      : null;

    if (list) {
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const name = item.group || item.family || item.model || item.name || item.label || '';
        // Nested 5h/weekly windows on a single group object
        if (item.five_hour || item.fiveHour || item.weekly || item.seven_day) {
          for (const [winKey, winVal] of [
            ['5h', item.five_hour || item.fiveHour],
            ['weekly', item.weekly || item.seven_day || item.sevenDay],
          ]) {
            if (!winVal || typeof winVal !== 'object') continue;
            const label = classifyBucketLabel(name, winKey);
            const pct = usedPercentFromEntry(winVal);
            const resets = parseResetIso(winVal.reset_time ?? winVal.resets_at ?? winVal.resetsAt ?? winVal.resetAt, now);
            pushRow(label, pct, resets, winVal);
          }
          continue;
        }
        const label = classifyBucketLabel(name, item.window || item.period || '');
        const pct = usedPercentFromEntry(item);
        const resets = parseResetIso(item.reset_time ?? item.resets_at ?? item.resetsAt ?? item.resetAt, now);
        pushRow(label, pct, resets, item);
      }
      return rows;
    }

    // Keyed object shape: { gemini: { five_hour, weekly }, partner: { ... } }
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      if (v.five_hour || v.fiveHour || v.weekly || v.seven_day) {
        for (const [winKey, winVal] of [
          ['5h', v.five_hour || v.fiveHour],
          ['weekly', v.weekly || v.seven_day || v.sevenDay],
        ]) {
          if (!winVal || typeof winVal !== 'object') continue;
          pushRow(classifyBucketLabel(k, winKey), usedPercentFromEntry(winVal), parseResetIso(winVal.resets_at ?? winVal.resetsAt, now), winVal);
        }
      } else {
        pushRow(classifyBucketLabel(k, v.window || ''), usedPercentFromEntry(v), parseResetIso(v.resets_at ?? v.resetsAt, now), v);
      }
    }
    return rows;
  }

  // 2. Plain text output from `agy usage`
  if (typeof output === 'string') {
    for (const rawLine of output.split('\n')) {
      const line = rawLine.trim();
      if (!line || !/%/.test(line)) continue;
      const label = classifyBucketLabel(line);
      if (!label) continue;
      const usedMatch = line.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*used/i);
      const leftMatch = line.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:left|remaining)/i);
      const bareMatch = line.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
      let usedPct = null;
      if (usedMatch) usedPct = Number(usedMatch[1]);
      else if (leftMatch) usedPct = 100 - Number(leftMatch[1]);
      else if (bareMatch) usedPct = Number(bareMatch[1]);
      if (usedPct == null || !Number.isFinite(usedPct)) continue;
      const resets = parseResetIso(line, now);
      pushRow(label, usedPct, resets);
    }
  }
  return rows;
}

function queryAntigravityUsage({ bin, timeoutMs, cwd }) {
  return new Promise((resolve) => {
    let done = false;
    let child;
    let stdout = '';
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child?.kill('SIGTERM'); } catch { /* already gone */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ output: null, reason: `no answer from ${bin} within ${Math.round(timeoutMs / 1000)}s` }), timeoutMs);

    try {
      child = spawn(bin, ['usage', '--json'], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      finish({ output: null, reason: `could not run ${bin}` });
      return;
    }

    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.on('error', (e) => finish({ output: null, reason: e?.code === 'ENOENT' ? null : `could not run ${bin} (${e?.code || e?.message || 'error'})` }));
    child.on('close', (code) => {
      if (code === 0 && stdout.trim()) finish({ output: stdout, reason: null });
      else finish({ output: null, reason: code === 0 ? 'agy usage returned no quota output' : `${bin} usage exited (${code})` });
    });
  });
}

/**
 * Read Antigravity plan limits via `agy usage`. Silent when `agy` is not
 * installed (so users without Antigravity CLI get zero log spam).
 */
export async function readAntigravityReadings({ config = {}, now = Date.now(), query = queryAntigravityUsage, log = null, observe = null } = {}) {
  if (config.enabled === false) return [];
  const bin = resolveAntigravityBin(config);
  const timeoutMs = Number(config.timeoutMs) || 15_000;
  const answer = await query({ bin, timeoutMs, cwd: tmpdir() });
  const output = answer && typeof answer === 'object' && 'output' in answer ? answer.output : answer;
  const reason = answer && typeof answer === 'object' && 'reason' in answer ? answer.reason : null;
  const trace = { payload: null, used: new Set() };
  const rows = parseAntigravityUsage(output, { now, trace });
  if (observe && trace.payload) {
    observe({ tool: TOOL, source: 'agy usage --json', payload: trace.payload, used: trace.used });
  }
  if (!rows.length && reason && log) log(`[antigravity] usage read gave no readings: ${reason}`);
  return rows;
}
