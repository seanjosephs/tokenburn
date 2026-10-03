#!/usr/bin/env node
// Tokenburn local helper (Tier 2).
// Reads local-file dials and polls APIs, and writes readings to Tokenburn's
// store on this machine over loopback. Nothing to sign in to.
//
// Config: local-config.json (helper/ in a clone, Application Support in the app).
// Flags:
//   --dry-run                 read + print, never write
//   --activity-backfill[=30]   re-emit 30 days of activity into the store
//   --activity-backfill-days N re-emit N days of activity into the store
//   --import-token-usage [path]
//                             upsert manual token-volume rows into token_usage
//                             (Codex's daily volume is read automatically each run)
//   --watch[=secs]            loop forever (default 300s); otherwise run once and exit
//   --list-catalog            print the tool_catalog slugs --instantiate accepts
//   --instantiate <slug> [--plan <plan>]
//                             create the tool + buckets via rpc instantiate_tool

import { readFileSync, existsSync, mkdirSync } from "node:fs";

// The local store, served by `node local/src/server.mjs` on loopback.
const LOCAL_URL = "http://127.0.0.1:6601";
const isLoopback = (u) => {
  try {
    // URL.hostname keeps the brackets on an IPv6 literal — "[::1]", never "::1".
    const h = new URL(u).hostname.replace(/^\[|\]$/g, "");
    return h === "127.0.0.1" || h === "localhost" || h === "::1";
  } catch { return false; }
};
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { readCodexReadings } from "./readers/codex.mjs";
import { readClaudeReadings } from "./readers/claude.mjs";
import { readClaudeStatuslineReadings } from "./readers/claude-statusline.mjs";
import { readClaudeSdkReadings } from "./readers/claude-sdk.mjs";
import { readActivity } from "./readers/activity.mjs";
import { readGeminiActivity } from "./readers/gemini-activity.mjs";
import { readApiPollers } from "./readers/api-pollers.mjs";
import { readCodexTokenUsage } from "./readers/codex-tokens.mjs";
import { loadTokenUsageFile } from "./token-usage.mjs";
import { rpc, bucketMap, bucketIdsBySlug, recentReadings, insertReadings, upsertActivity, upsertTokenUsage, listCatalog, toolWithBuckets } from "./store.mjs";
import { buildRow, readingKey, shouldWrite, stateKey, preferByKey } from "./rows.mjs";
import { loadState, saveState } from "./state.mjs";
import { helperPaths } from "./paths.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// Where the helper keeps its own files.
//
// In a checkout these sit beside the source, in gitignored helper/*.json, and
// that stays true — moving them would reset everyone's change-detection cache
// and make the next tick rewrite every reading.
//
// Inside Tokenburn.app they cannot. The bundle is ad-hoc signed, so writing to
// its Resources either fails outright or silently invalidates CodeResources,
// and a reinstall would wipe the state anyway. Running from a bundle, the
// helper writes to the same Application Support directory the store lives in.
// TOKENBURN_HELPER_STATE overrides both. The config file follows the same rule
// (paths.mjs): beside the source in a checkout, in Application Support from a
// bundle, TOKENBURN_HELPER_CONFIG over either.
const { inBundle: IN_APP_BUNDLE, stateDir: STATE_DIR, configPath: CONFIG_PATH } = helperPaths(here);
if (IN_APP_BUNDLE || process.env.TOKENBURN_HELPER_STATE) mkdirSync(STATE_DIR, { recursive: true });
const STATE_PATH = join(STATE_DIR, IN_APP_BUNDLE ? "helper-state.json" : "local-state.json");
const TOKEN_USAGE_PATH = join(STATE_DIR, IN_APP_BUNDLE ? "helper-token-usage.json" : "local-token-usage.json");
const log = (...a) => console.log(new Date().toISOString(), ...a);

// Half the staleness horizon: views flag is_stale at 3x cadence (300s default = 900s).
const HEARTBEAT_SECONDS = 450;

function loadConfig() {
  let file = {};
  const p = CONFIG_PATH;
  if (existsSync(p)) { try { file = JSON.parse(readFileSync(p, "utf8")); } catch (e) { log("bad local-config.json:", e.message); } }
  
  // The store is on this machine. `url` may name a different loopback port -- a
  // scratch store on 6699, say -- but nothing else: a remote target would mean
  // an account, a key and a password, and Tokenburn has none of those.
  const url = file.url || LOCAL_URL;
  if (!isLoopback(url)) {
    throw new Error(`local-config.json "url" must be on this machine (127.0.0.1 or localhost); got ${url}`);
  }
  return {
    url,
    isLocal: true,
    watchSeconds: Number(file.watchSeconds) || 300,
    heartbeatSeconds: Number(file.heartbeatSeconds) || HEARTBEAT_SECONDS,
    claude: file.claude && typeof file.claude === "object" ? file.claude : {},
    claudeStatusline: file.claudeStatusline && typeof file.claudeStatusline === "object" ? file.claudeStatusline : {},
    claudeSdk: file.claudeSdk && typeof file.claudeSdk === "object" ? file.claudeSdk : {},
    activity: file.activity && typeof file.activity === "object" ? file.activity : {},
    apiKeys: file.apiKeys && typeof file.apiKeys === "object" ? file.apiKeys : {},
    codexTokens: file.codexTokens && typeof file.codexTokens === "object" ? file.codexTokens : {},
  };
}

// There is no auth: the store is reachable only over loopback on this
// machine, so there is no identity to prove and nothing to sign in to.


// --- readers: async, config-aware; each returns rows of
// { tool, bucketLabel, used_amount?, remaining_amount?, used_percent?,
//   resets_at?, measured_at?, via, confidence, raw? } ---
const readers = [
  { name: "codex", run: () => readCodexReadings() },
  // Claude: prefer the SDK's get_usage control request (TT-073) — a fresh,
  // server-authoritative call that also covers Fable's own weekly window,
  // which neither fallback below can see at all. Next, the MEASURED statusLine
  // reading (real server number, written to ~/.claude/rate_limits.json by
  // helper/statusline/tokenburn-statusline.mjs) fills any window the SDK call
  // missed. Last, the reconstructed JSONL estimate fills whatever's still
  // uncovered (e.g. a lapsed 5-hour block while idle, or the CLI unreachable).
  // Disable any of the three via claudeSdk / claudeStatusline / claude
  // .enabled=false.
  { name: "claude", run: async (c) => preferByKey(
      await readClaudeSdkReadings({ config: c.claudeSdk, log }),
      preferByKey(
        await readClaudeStatuslineReadings({ config: c.claudeStatusline }),
        await readClaudeReadings({ config: c.claude, statePath: STATE_PATH }),
      ),
    ) },
  { name: "api", run: (c) => readApiPollers({ config: c, log }) },
];

async function collect(cfg) {
  const readings = [];
  for (const r of readers) {
    try { readings.push(...await r.run(cfg)); }
    catch (e) { log(`[${r.name}] reader error:`, e.message); }
  }
  return readings;
}

function fmtReading(r) {
  if (r.used_percent != null) return `${r.used_percent}%`;
  if (r.remaining_amount != null) return `${r.remaining_amount} left`;
  return `${r.used_amount} used`;
}

// Engagement facts for the Value tab — separate lane from readings, never
// blocking them. Change-detected per (tool,day) via a hash in local-state so
// quiet days cost zero writes; a missing activity table (migration 13 not
// pushed) logs once per run and moves on.
async function syncActivity(cfg, { dry, activityBackfillDays } = {}) {
  const activityConfig = activityBackfillDays
    ? {
        ...cfg.activity,
        emitDays: activityBackfillDays,
        keepDays: Math.max(Number(cfg.activity?.keepDays) || 35, activityBackfillDays + 5),
      }
    : cfg.activity;
  const rows = await readActivity({ statePath: STATE_PATH, config: activityConfig });
  // Gemini has no local log; its activity is DERIVED from the extension's
  // scraped readings already in the store (TT-057). It reads the store, so dry
  // runs skip it; a failure here must never block the session-log rows.
  if (!dry && cfg.url && cfg.activity?.gemini !== false) {
    try {
      const derived = await readGeminiActivity(cfg, { bucketIdsBySlug, recentReadings }, cfg.activity?.geminiOptions || {});
      rows.push(...derived);
    } catch (e) { log("gemini activity skipped:", e.message.slice(0, 140)); }
  }
  if (!rows.length) return;
  if (dry || !cfg.url) {
    for (const r of rows) log(`  activity ${r.tool_slug} ${r.day}: ${r.sessions} sessions · ${r.turns} turns · ${r.active_minutes}m · ${r.projects} projects`);
    return;
  }
  const state = loadState(STATE_PATH);
  state.activityPushed = state.activityPushed && typeof state.activityPushed === "object" ? state.activityPushed : {};
  const changed = rows.filter((r) => {
    const key = `${cfg.url}|${r.tool_slug}|${r.day}`;
    const sig = `${r.sessions}:${r.turns}:${r.active_minutes}:${r.projects}`;
    if (state.activityPushed[key] === sig) return false;
    state.activityPushed[key] = sig;
    return true;
  });
  if (!changed.length) return;
  await upsertActivity(cfg, changed);
  saveState(STATE_PATH, state);
  log(`activity: upserted ${changed.length} day-row(s)`);
}

// Token volume for the Value tab (TT-063): Codex's per-call counts from its
// rollout logs, one row per local day. Change-detected per (tool,day) like
// activity, so a quiet day costs zero writes. Disable with codexTokens.enabled=false.
async function syncTokenUsage(cfg, { dry } = {}) {
  if (cfg.codexTokens?.enabled === false) return;
  const rows = await readCodexTokenUsage({ statePath: STATE_PATH, config: cfg.codexTokens });
  if (!rows.length) return;
  if (dry || !cfg.url) {
    for (const r of rows) log(`  token_usage ${r.tool_slug} ${r.day}: ${r.total_tokens} tokens · ${r.metadata.calls} calls (${r.source})`);
    return;
  }
  const state = loadState(STATE_PATH);
  state.tokenUsagePushed = state.tokenUsagePushed && typeof state.tokenUsagePushed === "object" ? state.tokenUsagePushed : {};
  const changed = rows.filter((r) => {
    const key = `${cfg.url}|${r.tool_slug}|${r.day}|${r.source}`;
    const sig = `${r.input_tokens}:${r.output_tokens}:${r.total_tokens}`;
    if (state.tokenUsagePushed[key] === sig) return false;
    state.tokenUsagePushed[key] = sig;
    return true;
  });
  if (!changed.length) return;
  await upsertTokenUsage(cfg, changed);
  saveState(STATE_PATH, state);
  log(`token_usage: upserted ${changed.length} day-row(s)`);
}

async function importTokenUsage(cfg, { dry, path = TOKEN_USAGE_PATH } = {}) {
  const rows = loadTokenUsageFile(path);
  if (!rows.length) { log("token_usage: no rows"); return; }
  if (dry || !cfg.url) {
    for (const r of rows) {
      log(`  token_usage ${r.tool_slug} ${r.day} ${r.granularity} ${r.model}: ${r.total_tokens} tokens (${r.source})`);
    }
    return;
  }
  await upsertTokenUsage(cfg, rows);
  log(`token_usage: upserted ${rows.length} row(s)`);
}

async function runOnce(cfg, { dry, activityBackfillDays } = {}) {
  try { await syncActivity(cfg, { dry, activityBackfillDays }); }
  catch (e) { log("activity sync skipped:", e.message.slice(0, 140)); }
  try { await syncTokenUsage(cfg, { dry }); }
  catch (e) { log("token_usage sync skipped:", e.message.slice(0, 140)); }
  const readings = await collect(cfg);
  if (!readings.length) { log("no readings (is ~/.codex/sessions or ~/.claude/projects present, with a live window?)"); return 0; }
  if (dry || !cfg.url) {
    for (const r of readings) log(`  ${r.tool} · ${r.bucketLabel}: ${fmtReading(r)} @ ${r.measured_at} (${r.via})`);
    return 0;
  }
  const map = await bucketMap(cfg);
  const state = loadState(STATE_PATH);
  const nowMs = Date.now();
  const heartbeatMs = cfg.heartbeatSeconds * 1000;
  const rows = [];
  const keys = [];
  let unchanged = 0;
  for (const r of readings) {
    const key = readingKey(r);
    const id = map.get(key);
    if (!id) { log(`  skip ${key} — nothing tracked under that name. Add the tool in Settings if you want this reading.`); continue; }
    const row = buildRow(r, id);
    if (!row) continue;
    const skey = stateKey(cfg.url, key);
    if (!shouldWrite(row, state.lastWritten[skey], { nowMs, heartbeatMs })) { unchanged++; continue; }
    rows.push(row);
    keys.push(skey);
  }
  if (!rows.length) { log(`nothing to write${unchanged ? ` (${unchanged} unchanged)` : ""}`); return 0; }
  const inserted = await insertReadings(cfg, rows);
  rows.forEach((row, i) => {
    state.lastWritten[keys[i]] = {
      used_amount: row.used_amount ?? null,
      remaining_amount: row.remaining_amount ?? null,
      used_percent: row.used_percent ?? null,
      resets_at: row.resets_at ?? null,
      measured_at: row.measured_at ?? null,
      writtenAt: nowMs,
    };
  });
  saveState(STATE_PATH, state);
  log(`wrote ${inserted.length} reading(s)${unchanged ? `, skipped ${unchanged} unchanged` : ""}`);
  return inserted.length;
}

// --- CLI ---
const argv = process.argv.slice(2);
const cfg = loadConfig();
const dry = argv.includes("--dry-run");
const watchArg = argv.find((a) => a.startsWith("--watch"));
const die = (e) => { log("error:", e.message); process.exit(1); };
const argValue = (flag) => {
  const i = argv.indexOf(flag);
  const v = i >= 0 ? argv[i + 1] : null;
  return v && !v.startsWith("--") ? v : null;
};
const activityBackfillDays = (() => {
  const eq = argv.find((a) => a.startsWith("--activity-backfill="));
  const raw = argValue("--activity-backfill-days") || (eq ? eq.split("=")[1] : null);
  const n = raw == null ? null : Math.floor(Number(raw));
  if (Number.isFinite(n) && n > 0) return n;
  return argv.includes("--activity-backfill") ? 30 : null;
})();
const requireStore = () => {
  if (!cfg.url) die(new Error("no store url — check helper/local-config.json"));
};

if (argv.includes("--list-catalog")) {
  requireStore();
  await (async () => {
    const cat = await listCatalog(cfg);
    if (!cat.length) return log("tool_catalog is empty — apply db/seed.sql first");
    for (const c of cat) console.log(`  ${c.slug.padEnd(20)} ${c.provider} · ${c.name}`);
  })().catch(die);
} else if (argv.includes("--instantiate")) {
  const slug = argValue("--instantiate");
  if (!slug) die(new Error("usage: node src/index.mjs --instantiate <catalog-slug> [--plan <plan>]"));
  requireStore();
  await (async () => {
    const toolId = await rpc(cfg, "instantiate_tool", { p_slug: slug, p_plan: argValue("--plan") });
    const tool = await toolWithBuckets(cfg, toolId);
    log(`instantiated '${slug}' -> tool ${toolId}${tool?.plan ? ` (plan: ${tool.plan})` : ""}`);
    for (const b of tool?.limit_buckets ?? []) {
      log(`  bucket: ${b.label} · ${b.kind} · ${b.unit}${b.allotment != null ? ` · allotment ${b.allotment}` : ""}`);
    }
  })().catch(die);
} else if (argv.includes("--import-token-usage")) {
  requireStore();
  await importTokenUsage(cfg, { dry, path: argValue("--import-token-usage") || TOKEN_USAGE_PATH }).catch(die);
} else if (watchArg) {
  const secs = Number(watchArg.split("=")[1]) || cfg.watchSeconds;
  log(`watch mode — every ${secs}s`);
  const tick = () => runOnce(cfg, { dry, activityBackfillDays }).catch((e) => log("error:", e.message));
  await tick();
  setInterval(tick, secs * 1000);
} else {
  await runOnce(cfg, { dry, activityBackfillDays }).catch(die);
}
