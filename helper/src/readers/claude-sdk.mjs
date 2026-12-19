// Claude Code SDK reader — Tokenburn local helper (TT-073).
//
// The claude-agent-sdk control protocol has a `get_usage` control_request that
// asks the CLI to hit claude.ai's own usage endpoint and hand back the plan's
// rate-limit windows: five_hour, seven_day, per-model weekly windows (e.g.
// Fable), and usage-credits spend. It costs nothing: the CLI makes ONE network
// call to a usage-reporting endpoint, never a model turn, so
// `total_cost_usd`/`total_api_duration_ms` on the response are 0. Verified
// live 2026-09-19 (see project memory / TT-073): a `claude` subprocess whose
// input stream never yields a single user message still answers get_usage in
// ~2-4s, and with --no-session-persistence leaves no transcript on disk.
//
// This is the FIRST source the helper has for Fable's own weekly cap — neither
// the statusLine file (claude-statusline.mjs) nor the JSONL reconstruction
// (claude.mjs) carry a per-model window at all, only 5-hour/weekly-all-models.
// It's also the only source that doesn't depend on the statusLine hook ever
// having fired, which per project decision it does not for a Desktop-app-only
// setup (no terminal `claude` session to attach a statusLine to).
//
// Confidence 'measured': this is the server's own number, freshly asked for,
// not a header snapshot from a past turn or a token-count estimate — it
// outranks both existing readers in helper/src/index.mjs's preferByKey chain.
//
// DELIBERATELY NOT the @anthropic-ai/claude-agent-sdk npm package: the helper
// is zero-dependency by design (see package.json's description and every
// other reader's header). The SDK is only a thin wrapper that spawns the same
// `claude` binary and speaks the same newline-delimited JSON control protocol
// over its stdio — extracted from the SDK's own (unminified) sdk.mjs and
// confirmed empirically against the real CLI:
//   -> {"type":"control_request","request_id":"...","request":{"subtype":"get_usage","skip_behaviors":true}}
//   <- {"type":"control_response","response":{"subtype":"success","request_id":"...","response":{...}}}
// No "initialize" handshake is required first — a bare get_usage request is
// answered on its own.
//
// Usage credits/extra_usage is NOT read here: the claude-code 'usage credits'
// bucket was soft-retired today (migration 55, 2026-09-19) because claude.ai's
// panel stopped showing a live balance. Don't resurrect a reading against a
// bucket whose template row no longer exists.
//
// Zero npm dependencies — Node built-ins only (node:child_process, node:readline).

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const TOOL = 'claude-code';

// get_usage field -> Tokenburn bucket label (byte-for-byte — see
// docs/CONNECTOR-CONTRACT.md §2, exact-match routing).
const WINDOW_LABELS = [
  ['five_hour', '5-hour window'],
  ['seven_day', 'weekly cap'],
];

// model_scoped[].display_name -> bucket label. Only models with an existing
// catalog_bucket_templates row are listed; an unrecognized display_name (a
// future model Anthropic adds to this account) is skipped, not guessed at.
const MODEL_SCOPED_LABELS = {
  Fable: 'weekly cap · Fable',
};

const candidateBinPaths = (home) => [
  join(home, '.local', 'bin', 'claude'),
  '/opt/homebrew/bin/claude',
  '/usr/local/bin/claude',
];

// A LaunchAgent gets launchd's minimal default PATH (no ~/.local/bin, no
// Homebrew) — the same problem helper/schedule/install.sh already solves for
// `node` by baking in a stable absolute path. `claude` has no install-time
// plist entry to bake it into, so resolve it fresh each run: an explicit
// config override, then the usual install locations, then bare `claude` as a
// last resort (covers a manual `--dry-run` from an interactive shell).
// The second argument is the machine to look at; discover.mjs passes its own so
// "is claude installed" is answered by the same steps the reader takes.
export function resolveClaudeBin(config = {}, { env = process.env, exists = existsSync, home = homedir() } = {}) {
  if (config.binPath) return config.binPath;
  if (env.TOKENTOOL_CLAUDE_BIN) return env.TOKENTOOL_CLAUDE_BIN;
  for (const cand of candidateBinPaths(home)) if (exists(cand)) return cand;
  return 'claude';
}

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Pure: a get_usage response's `rate_limits` object -> readings rows.
 * @param {object|null} rateLimits  the response's `rate_limits` field (null
 *   when `rate_limits_available` is false — an API-key/Bedrock/Vertex session)
 * @param {object} opts
 * @param {number} [opts.now]  injectable clock (ms)
 * @param {string} [opts.measuredAt]  ISO stamp for this call; defaults to `now`
 * @param {Set<object>} [opts.used]  filled with each part of `rateLimits` this
 *   maps to a bucket, lapsed or not, so observe.mjs can list the rest
 */
export function computeSdkReadings(rateLimits, { now = Date.now(), measuredAt, tool = TOOL, used = null } = {}) {
  if (!rateLimits || typeof rateLimits !== 'object') return [];
  const measured_at = measuredAt || new Date(now).toISOString();
  // via: 'api_endpoint' — the ingest_method enum (migration 1) has no separate
  // category for "an API endpoint reached through the CLI's control protocol
  // instead of a direct fetch()"; get_usage's own doc comment says it reads
  // "the claude.ai usage endpoint", which is exactly what api_endpoint means.
  const base = { tool, via: 'api_endpoint', confidence: 'measured', measured_at };
  const rows = [];

  for (const [field, label] of WINDOW_LABELS) {
    const w = rateLimits[field];
    if (w && typeof w === 'object') used?.add(w);
    const pct = numOrNull(w?.utilization);
    if (pct === null) continue;
    const resetsMs = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    if (Number.isFinite(resetsMs) && resetsMs <= now) continue; // lapsed window
    rows.push({ ...base, bucketLabel: label, used_percent: pct, resets_at: w.resets_at ?? null });
  }

  for (const m of Array.isArray(rateLimits.model_scoped) ? rateLimits.model_scoped : []) {
    const label = MODEL_SCOPED_LABELS[m?.display_name];
    if (!label) continue; // no bucket template for this model yet — skip, don't guess
    used?.add(m);
    const pct = numOrNull(m.utilization);
    if (pct === null) continue;
    const resetsMs = typeof m.resets_at === 'string' ? Date.parse(m.resets_at) : NaN;
    if (Number.isFinite(resetsMs) && resetsMs <= now) continue;
    rows.push({ ...base, bucketLabel: label, used_percent: pct, resets_at: m.resets_at ?? null });
  }

  // Promotional / dollar-capped extra allowance pools (e.g., harbor_lantern).
  for (const [poolName, pool] of Object.entries(rateLimits)) {
    if (!pool || typeof pool !== 'object' || Array.isArray(pool)) continue;
    if (typeof pool.limit_dollars !== 'number' || !(pool.limit_dollars > 0)) continue;
    const rem = numOrNull(pool.remaining_dollars);
    if (rem === null) continue;
    used?.add(pool);
    const resetsMs = typeof pool.resets_at === 'string' ? Date.parse(pool.resets_at) : NaN;
    if (Number.isFinite(resetsMs) && resetsMs <= now) continue;
    const usedAmt = numOrNull(pool.used_dollars) ?? Math.max(0, pool.limit_dollars - rem);
    const pct = numOrNull(pool.utilization);
    rows.push({
      ...base,
      bucketLabel: 'extra allowance',
      remaining_amount: Number(rem.toFixed(2)),
      used_amount: Number(usedAmt.toFixed(2)),
      ...(pct !== null ? { used_percent: pct } : {}),
      resets_at: pool.resets_at ?? null,
      raw: {
        pool: poolName,
        limit_dollars: pool.limit_dollars,
        used_dollars: usedAmt,
        remaining_dollars: rem,
      },
    });
    break;
  }

  return rows;
}

// Spawn `claude`, ask it get_usage over the stream-json control protocol, and
// resolve with the response's `rate_limits` (or null). Never rejects on a
// "nothing to report" condition — only on a hard timeout, which the caller
// treats the same as "no data this tick".
// Resolves { rateLimits, reason }: rateLimits null with a reason saying why,
// so the helper's log can name it (TT-099). Every one of these failures used to
// resolve a bare null, and Fable, which has no other source, read nothing for
// two days with no trace anywhere.
function queryRateLimits({ bin, timeoutMs, cwd, configDir }) {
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

    const timer = setTimeout(() => finish({ rateLimits: null, reason: `no answer from ${bin} within ${Math.round(timeoutMs / 1000)}s` }), timeoutMs);

    try {
      const env = configDir ? { ...process.env, CLAUDE_CONFIG_DIR: configDir } : process.env;
      child = spawn(bin, [
        '--print',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--verbose',
        '--no-session-persistence',
        '--strict-mcp-config',
        '--setting-sources', '',
      ], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      finish({ rateLimits: null, reason: `could not run ${bin}` }); // spawn threw synchronously (rare; usually surfaces via 'error')
      return;
    }

    // ENOENT (not installed at this path), EACCES, etc.
    child.on('error', (e) => finish({ rateLimits: null, reason: `could not run ${bin} (${e?.code || e?.message || 'error'})` }));

    const requestId = `tokenburn-${Date.now()}`;
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; } // non-JSON line — ignore
      if (msg?.type !== 'control_response' || msg.response?.request_id !== requestId) return;
      if (msg.response.subtype !== 'success') {
        finish({ rateLimits: null, reason: `the usage request failed: ${msg.response.error || msg.response.subtype}` });
        return;
      }
      const body = msg.response.response;
      if (body?.rate_limits) { finish({ rateLimits: body.rate_limits, reason: null }); return; }
      // rate_limits_available false: the tool is signed out, or signed in with
      // an API key rather than a Claude plan (seen 2026-10-03: loggedIn false).
      finish({
        rateLimits: null,
        reason: body?.rate_limits_available === false
          ? 'the claude command-line tool has no plan usage to report: it is signed out, or signed in with an API key rather than a Claude plan. Fable has no other source; run claude auth login'
          : 'the usage request returned no rate limits',
      });
    });

    child.stdin.write(`${JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'get_usage', skip_behaviors: true },
    })}\n`);
  });
}

/**
 * Read Claude's plan rate limits via the CLI's get_usage control request.
 * @param {object} opts
 * @param {object} [opts.config]    local-config.json "claudeSdk" section
 *   ({ enabled?, binPath?, timeoutMs? })
 * @param {number} [opts.now]       injectable clock (ms)
 * @param {function} [opts.query]   injectable in place of the real spawn, for tests
 * @param {function} [opts.observe] called once with the whole reply and the
 *   parts of it already mapped, so the rest can be kept (observe.mjs)
 * @returns {Promise<Array>} readings rows per docs/CONNECTOR-CONTRACT.md
 */
export async function readClaudeSdkReadings({ config = {}, now = Date.now(), query = queryRateLimits, log = null, observe = null } = {}) {
  if (config.enabled === false) return [];
  const bin = resolveClaudeBin(config);
  const timeoutMs = Number(config.timeoutMs) || 15_000;
  const tool = config.tool || TOOL;
  const configDir = config.configDir || null;
  const answer = await query({ bin, timeoutMs, cwd: tmpdir(), configDir });
  // query answers { rateLimits, reason }; an injected one may answer the bare
  // rate_limits object or null, as it always could.
  const wrapped = answer && typeof answer === 'object' && 'rateLimits' in answer;
  const rateLimits = wrapped ? answer.rateLimits : answer;
  const reason = wrapped ? answer.reason : (answer ? null : 'no answer');
  const used = new Set();
  const rows = computeSdkReadings(rateLimits, { now, tool, used });
  if (observe && rateLimits && typeof rateLimits === 'object') {
    observe({ tool, source: 'claude get_usage', payload: rateLimits, used });
  }
  if (!rows.length && log) log(`[${tool === 'claude-code' ? 'claude' : tool}] usage request gave no readings: ${reason || 'every window had lapsed'}`);
  return rows;
}
