// Codex app-server reader — Tokenburn local helper (TT-101).
//
// The `codex` command-line tool ships an app server that speaks JSON-RPC over
// stdio. Its `account/rateLimits/read` method asks OpenAI for the account's
// current plan limits and answers with the weekly window (usedPercent,
// windowDurationMins, resetsAt), the credits balance and the available
// rate-limit reset credits. It is read-only: no model turn, no cost, nothing
// written to ~/.codex/sessions. Verified live 2026-10-16 against codex-cli
// 0.149.0: an hour after a manual usage reset it answered 0% used with the new
// reset time, while the newest rollout-log snapshot still said 80%.
//
// Why this exists: the log reader (codex.mjs) only learns ChatGPT's numbers
// from the snapshot Codex writes during a LOCAL Codex turn. Usage on the web,
// in Work, in cloud tasks, and a usage reset all leave nothing on disk, so the
// log reader kept serving a pre-reset snapshot and the helper's heartbeat kept
// it looking fresh. This reader asks the account directly, every run, and
// outranks the log reader in helper/src/index.mjs; the log reader remains the
// fallback when the CLI is missing, signed out or slow.
//
// Protocol, from `codex app-server generate-ts` (v2 bindings) and confirmed
// against the real binary:
//   -> {"id":1,"method":"initialize","params":{"clientInfo":{...}}}
//   <- {"id":1,"result":{...}}
//   -> {"method":"initialized"}
//   -> {"id":2,"method":"account/rateLimits/read"}
//   <- {"id":2,"result":{"rateLimits":{...},"rateLimitsByLimitId":{...},"rateLimitResetCredits":{...}}}
// `account/rateLimitResetCredit/consume` exists in the same protocol and SPENDS
// a reset; this reader never calls it.
//
// Also read here: the credits balance, into ChatGPT's 'codex credits' pool
// (Codex's own unit, kept apart from the dollar 'usage credits' wallet), and
// the reset credits with their expiry, into 'reset credits' (migration 61).
// Everything else the reply carries is handed to observe.mjs.
//
// Zero npm dependencies — Node built-ins only (node:child_process, node:readline).

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { labelForWindow } from './codex.mjs';

// The same tool name the log reader uses, so the two readers' rows share a key
// and preferByKey can choose between them.
const TOOL = 'codex';

const candidateBinPaths = (home) => [
  join(home, '.local', 'bin', 'codex'),
  '/opt/homebrew/bin/codex',
  '/usr/local/bin/codex',
];

// A LaunchAgent gets launchd's minimal default PATH (no ~/.local/bin, no
// Homebrew), so resolve the binary the same way claude-sdk.mjs does: config,
// then an environment override, then the usual install locations, then bare
// `codex` for an interactive --dry-run.
// The second argument is the machine to look at (discover.mjs passes its own).
export function resolveCodexBin(config = {}, { env = process.env, exists = existsSync, home = homedir() } = {}) {
  if (config.binPath) return config.binPath;
  if (env.TOKENTOOL_CODEX_BIN) return env.TOKENTOOL_CODEX_BIN;
  for (const cand of candidateBinPaths(home)) if (exists(cand)) return cand;
  return 'codex';
}

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Pure: an account/rateLimits/read result -> readings rows.
 * @param {object|null} result  the JSON-RPC result
 * @param {object} opts
 * @param {number} [opts.now]  injectable clock (ms)
 * @param {Set<object>} [opts.used]  filled with each part of `result` this maps
 *   to a bucket, so observe.mjs can list the rest
 */
export function computeAppServerReadings(result, { now = Date.now(), used = null } = {}) {
  const snap = result?.rateLimitsByLimitId?.codex || result?.rateLimits;
  if (!snap || typeof snap !== 'object') return [];
  const measured_at = new Date(now).toISOString();
  const rows = [];
  for (const w of [snap.primary, snap.secondary]) {
    const pct = numOrNull(w?.usedPercent);
    const minutes = numOrNull(w?.windowDurationMins);
    if (pct === null || minutes === null) continue;
    used?.add(w);
    const resetsSec = numOrNull(w.resetsAt);
    if (resetsSec !== null && resetsSec * 1000 <= now) continue; // lapsed window
    rows.push({
      tool: TOOL,
      bucketLabel: labelForWindow(minutes),
      used_percent: pct,
      resets_at: resetsSec === null ? null : new Date(resetsSec * 1000).toISOString(),
      measured_at,
      // The account's own usage endpoint, reached through the CLI: the same
      // classification claude-sdk.mjs uses for get_usage.
      via: 'api_endpoint',
      confidence: 'measured',
    });
  }

  const rawBal = snap.credits?.balance != null ? Number(snap.credits.balance) : NaN;
  if (snap.credits?.hasCredits && Number.isFinite(rawBal)) {
    used?.add(snap.credits);
    rows.push({
      tool: TOOL,
      bucketLabel: 'codex credits',
      remaining_amount: Math.round(rawBal),
      measured_at,
      via: 'api_endpoint',
      confidence: 'measured',
      raw: { balance: snap.credits.balance, unlimited: !!snap.credits.unlimited },
    });
  }

  const resetObj = result?.rateLimitResetCredits;
  if (resetObj && typeof resetObj === 'object') {
    used?.add(resetObj);
    const list = Array.isArray(resetObj.credits) ? resetObj.credits : null;
    const available = list
      ? list.filter((c) => c && c.status === 'available' && (c.expiresAt == null || Number(c.expiresAt) * 1000 > now))
      : [];
    const count = list ? available.length : (numOrNull(resetObj.availableCount) ?? 0);
    const expTimes = available
      .map((c) => Number(c.expiresAt) * 1000)
      .filter((ms) => Number.isFinite(ms) && ms > now);
    const earliestMs = expTimes.length ? Math.min(...expTimes) : null;
    rows.push({
      tool: TOOL,
      bucketLabel: 'reset credits',
      remaining_amount: count,
      resets_at: earliestMs !== null ? new Date(earliestMs).toISOString() : null,
      measured_at,
      via: 'api_endpoint',
      confidence: 'measured',
      raw: {
        availableCount: count,
        credits: available.map((c) => ({
          id: c.id ?? null,
          title: c.title ?? 'Full reset',
          resetType: c.resetType ?? null,
          expiresAt: Number.isFinite(Number(c.expiresAt)) ? new Date(Number(c.expiresAt) * 1000).toISOString() : null,
        })),
      },
    });
  }

  return rows;
}

// Spawn `codex app-server`, initialize, read the rate limits, and resolve with
// { result, reason }: result null with a reason saying why, so the helper's log
// can name the failure. Never rejects.
function queryRateLimits({ bin, timeoutMs, cwd }) {
  return new Promise((resolve) => {
    let done = false;
    let child;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child?.kill('SIGTERM'); } catch { /* already gone */ }
      resolve(value);
    };

    const timer = setTimeout(() => finish({ result: null, reason: `no answer from ${bin} within ${Math.round(timeoutMs / 1000)}s` }), timeoutMs);

    try {
      child = spawn(bin, ['app-server'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      finish({ result: null, reason: `could not run ${bin}` });
      return;
    }
    child.on('error', (e) => finish({ result: null, reason: `could not run ${bin} (${e?.code || e?.message || 'error'})` }));
    child.on('exit', (code) => finish({ result: null, reason: `${bin} app-server exited (${code}) before answering` }));

    const send = (msg) => { try { child.stdin.write(`${JSON.stringify(msg)}\n`); } catch { /* exit handler reports it */ } };
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; } // non-JSON line — ignore
      if (msg?.id === 1) {
        if (msg.error) { finish({ result: null, reason: `initialize failed: ${msg.error.message || 'error'}` }); return; }
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/rateLimits/read' });
        return;
      }
      if (msg?.id === 2) {
        if (msg.error) {
          finish({ result: null, reason: `the rate-limit request failed: ${msg.error.message || 'error'} (is codex signed in? run codex login)` });
          return;
        }
        finish({ result: msg.result ?? null, reason: msg.result ? null : 'the rate-limit request returned nothing' });
      }
    });

    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'tokenburn-helper', title: 'Tokenburn helper', version: '1' }, capabilities: null } });
  });
}

/**
 * Read ChatGPT's plan limits via the Codex app server.
 * @param {object} opts
 * @param {object} [opts.config]  local-config.json "codexAppServer" section
 *   ({ enabled?, binPath?, timeoutMs? })
 * @param {number} [opts.now]     injectable clock (ms)
 * @param {function} [opts.query] injectable in place of the real spawn, for tests
 * @param {function} [opts.observe] called once with the whole reply and the
 *   parts of it already mapped, so the rest can be kept (observe.mjs)
 * @returns {Promise<Array>} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export async function readCodexAppServerReadings({ config = {}, now = Date.now(), query = queryRateLimits, log = null, observe = null } = {}) {
  if (config.enabled === false) return [];
  const bin = resolveCodexBin(config);
  const timeoutMs = Number(config.timeoutMs) || 15_000;
  const { result, reason } = await query({ bin, timeoutMs, cwd: tmpdir() });
  const used = new Set();
  const rows = computeAppServerReadings(result, { now, used });
  if (observe && result && typeof result === 'object') {
    // The reply carries the same snapshot twice (rateLimits and
    // rateLimitsByLimitId.codex). Hand over the one the reader read, under the
    // plain name, so a field is listed once and reads "rate limits: plan type".
    const snap = result.rateLimitsByLimitId?.codex || result.rateLimits;
    const payload = { ...(snap ? { rateLimits: snap } : {}) };
    for (const [k, v] of Object.entries(result)) {
      if (k !== 'rateLimits' && k !== 'rateLimitsByLimitId') payload[k] = v;
    }
    observe({ tool: 'chatgpt', source: 'codex account/rateLimits/read', payload, used });
  }
  if (!rows.length && log) log(`[codex] live rate-limit read gave no readings: ${reason || 'every window had lapsed'}; falling back to the session logs`);
  return rows;
}
