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
//   --discover [--json]       list what is on this machine (command-line tools,
//                             login folders, saved API key names) per catalog
//                             preset, and whether each is on the board. Reads
//                             nothing but whether things exist; works with the
//                             store stopped. --json prints one JSON document
//                             (shape: discover.mjs) and nothing else on stdout
//   --instantiate <slug> [--plan <plan>]
//                             create the tool + buckets via rpc instantiate_tool

import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";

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
import { readCodexAppServerReadings } from "./readers/codex-app-server.mjs";
import { readClaudeReadings } from "./readers/claude.mjs";
import { readClaudeStatuslineReadings } from "./readers/claude-statusline.mjs";
import { readClaudeSdkReadings } from "./readers/claude-sdk.mjs";
import { readAntigravityReadings } from "./readers/antigravity.mjs";
import { readActivity } from "./readers/activity.mjs";
import { readGeminiActivity } from "./readers/gemini-activity.mjs";
import { readApiPollers } from "./readers/api-pollers.mjs";
import { readCodexTokenUsage } from "./readers/codex-tokens.mjs";
import { loadTokenUsageFile } from "./token-usage.mjs";
import { rpc, bucketMap, bucketIdsBySlug, recentReadings, insertReadings, upsertActivity, upsertTokenUsage, listCatalog, toolWithBuckets, boardSlugs } from "./store.mjs";
import { discoverThisMachine, formatDiscovery } from "./discover.mjs";
import { buildRow, readingKey, shouldWrite, stateKey, preferByKey } from "./rows.mjs";
import { observationBatches, readingFromObservation } from "./observe.mjs";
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
// `--discover --json` promises one JSON document on stdout and nothing else, so
// in that mode every log line (a bad config file, an error) goes to stderr.
const JSON_ONLY = process.argv.includes("--discover") && process.argv.includes("--json");
const log = (...a) => (JSON_ONLY ? console.error : console.log)(new Date().toISOString(), ...a);

// Half the staleness horizon: views flag is_stale at 3x cadence (300s default = 900s).
const HEARTBEAT_SECONDS = 450;

function loadConfig() {
  let file = {};
  const p = CONFIG_PATH;
  if (existsSync(p)) { try { file = JSON.parse(readFileSync(p, "utf8")); } catch (e) { log("bad local-config.json:", e.message); } }
  
  // The store is on this machine. `url` may name a different loopback port -- a
  // scratch store on 6699, say -- but nothing else: a remote target would mean
  // an account, a key and a password, and Tokenburn has none of those.
  // TOKENBURN_STORE_URL names the store without a config file: the store sets
  // it to its own address when it runs the helper (local/src/helper-run.mjs),
  // so a scratch store on another port is the one written to. Same rule.
  const envUrl = process.env.TOKENBURN_STORE_URL;
  const url = envUrl || file.url || LOCAL_URL;
  if (!isLoopback(url)) {
    throw new Error(`${envUrl ? "TOKENBURN_STORE_URL" : 'local-config.json "url"'} must be on this machine (127.0.0.1 or localhost); got ${url}`);
  }
  return {
    url,
    isLocal: true,
    watchSeconds: Number(file.watchSeconds) || 300,
    heartbeatSeconds: Number(file.heartbeatSeconds) || HEARTBEAT_SECONDS,
    claude: file.claude && typeof file.claude === "object" ? file.claude : {},
    claudeStatusline: file.claudeStatusline && typeof file.claudeStatusline === "object" ? file.claudeStatusline : {},
    claudeSdk: file.claudeSdk && typeof file.claudeSdk === "object" ? file.claudeSdk : {},
    claudeEnterprise: file.claudeEnterprise && typeof file.claudeEnterprise === "object" ? file.claudeEnterprise : {},
    codexAppServer: file.codexAppServer && typeof file.codexAppServer === "object" ? file.codexAppServer : {},
    antigravity: file.antigravity && typeof file.antigravity === "object" ? file.antigravity : {},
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
// A reader that asks a source directly also hands the whole reply to
// `observe`, with the parts it mapped marked, so nothing the source sent is
// dropped (observe.mjs, migration 63).
const readers = [
  // ChatGPT: prefer the live read from the Codex app server (TT-101), which
  // asks the account itself and so sees web, Work and cloud usage and a usage
  // reset. The rollout-log snapshot fills in when the CLI is missing, signed
  // out or slow. Disable the live read via codexAppServer.enabled=false.
  { name: "codex", run: async (c, observe) => preferByKey(
      await readCodexAppServerReadings({ config: c.codexAppServer, log, observe }),
      await readCodexReadings(),
    ) },
  // Claude: prefer the SDK's get_usage control request (TT-073) — a fresh,
  // server-authoritative call that also covers Fable's own weekly window,
  // which neither fallback below can see at all. Next, the MEASURED statusLine
  // reading (real server number, written to ~/.claude/rate_limits.json by
  // helper/statusline/tokenburn-statusline.mjs) fills any window the SDK call
  // missed. Last, the reconstructed JSONL estimate fills whatever's still
  // uncovered (e.g. a lapsed 5-hour block while idle, or the CLI unreachable).
  // Disable any of the three via claudeSdk / claudeStatusline / claude
  // .enabled=false.
  { name: "claude", run: async (c, observe) => {
      const sdk = await readClaudeSdkReadings({ config: c.claudeSdk, log, observe });
      const statusline = await readClaudeStatuslineReadings({ config: c.claudeStatusline });
      // When the live SDK call succeeded, trust what the server returned (e.g.
      // Claude Ultra omits five_hour) instead of mixing in reconstructed JSONL.
      if (sdk.length) return preferByKey(sdk, statusline);
      return preferByKey(
        statusline,
        await readClaudeReadings({ config: c.claude, statePath: STATE_PATH }),
      );
    } },
  { name: "claude-enterprise", run: async (c, observe) => {
      if (c.claudeEnterprise?.enabled === false) return [];
      const configDir = c.claudeEnterprise?.configDir || join(homedir(), ".claude-enterprise");
      if (!existsSync(configDir)) return [];
      return readClaudeSdkReadings({
        config: { ...c.claudeSdk, ...c.claudeEnterprise, configDir, tool: "claude-enterprise" },
        log,
        observe,
      });
    } },
  { name: "antigravity", run: (c, observe) => readAntigravityReadings({ config: c.antigravity, log, observe }) },
  { name: "api", run: (c, observe) => readApiPollers({ config: c, log, observe }) },
];

async function collect(cfg) {
  const readings = [];
  const observed = [];
  const observe = (o) => observed.push(o);
  for (const r of readers) {
    try { readings.push(...await r.run(cfg, observe)); }
    catch (e) { log(`[${r.name}] reader error:`, e.message); }
  }
  return { readings, observed };
}

function fmtObservation(o) {
  const v = o.value || {};
  if (o.kind === "window") return `${v.percent}% used${v.resets_at ? `, resets ${v.resets_at}` : ""}`;
  if (o.kind === "balance" || o.kind === "count" || o.kind === "price") return `${v.amount}${v.currency ? ` ${v.currency}` : ""}${v.role ? ` (${v.role})` : ""}`;
  if (o.kind === "flag") return v.on ? "yes" : "no";
  if (o.kind === "empty") return "nothing reported";
  return v.text ?? v.at ?? "";
}

// Everything the sources sent that no reader maps: recorded for the
// dashboard's "Also reported" list, and written as a reading where the owner
// has pressed Track. A separate lane from the mapped readings, never blocking
// them. A store without migration 63 logs one line and moves on.
async function syncObservations(cfg, observed, { dry } = {}) {
  const batches = observationBatches(observed);
  if (!batches.length) return 0;
  if (dry || !cfg.url) {
    for (const b of batches) {
      for (const o of b.rows) log(`  also reported · ${b.tool} · ${o.label}: ${fmtObservation(o)} (${o.kind}, ${b.source})`);
    }
    return 0;
  }
  const state = loadState(STATE_PATH);
  const nowMs = Date.now();
  const measuredAt = new Date(nowMs).toISOString();
  const heartbeatMs = cfg.heartbeatSeconds * 1000;
  const rows = [];
  const keys = [];
  let kept = 0;
  for (const b of batches) {
    const tracked = await rpc(cfg, "record_observations", { p_source: b.source, p_rows: b.rows, p_tool_slug: b.tool });
    kept += b.rows.length;
    const byPath = new Map(b.rows.map((o) => [o.path, o]));
    for (const t of Array.isArray(tracked) ? tracked : []) {
      // Only what the source sent on this run is written: a tracked field it
      // left out this time has no number to report.
      const row = readingFromObservation(byPath.get(t.path), t.bucket_id, { measuredAt, source: b.source });
      if (!row) continue;
      const skey = stateKey(cfg.url, `observed::${t.id}`);
      if (!shouldWrite(row, state.lastWritten[skey], { nowMs, heartbeatMs })) continue;
      rows.push(row);
      keys.push(skey);
    }
  }
  if (rows.length) {
    await insertReadings(cfg, rows);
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
  }
  log(`also reported: ${kept} field(s) kept${rows.length ? `, ${rows.length} tracked reading(s) written` : ""}`);
  return rows.length;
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
  // Gemini, Claude Enterprise, and Antigravity fall back to usage-percentage
  // rises for days not already covered by local transcripts.
  if (!dry && cfg.url && cfg.activity?.gemini !== false) {
    const seenDays = new Set(rows.map((r) => `${r.tool_slug}|${r.day}`));
    for (const slug of ["gemini-app", "claude-enterprise", "antigravity"]) {
      try {
        const derived = await readGeminiActivity(cfg, { bucketIdsBySlug, recentReadings }, { ...(cfg.activity?.geminiOptions || {}), slug });
        for (const row of derived) {
          const key = `${row.tool_slug}|${row.day}`;
          if (!seenDays.has(key)) { seenDays.add(key); rows.push(row); }
        }
      } catch (e) { log(`${slug} activity skipped:`, e.message.slice(0, 140)); }
    }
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
  const { readings, observed } = await collect(cfg);
  try { await syncObservations(cfg, observed, { dry }); }
  catch (e) { log("also reported skipped:", e.message.slice(0, 140)); }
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

if (argv.includes("--discover")) {
  await (async () => {
    // With the store stopped there is no catalog and no board to ask: every
    // preset discover.mjs knows is listed, and onBoard is null.
    let catalog = null;
    let board = null;
    try { [catalog, board] = await Promise.all([listCatalog(cfg), boardSlugs(cfg)]); }
    catch { catalog = null; board = null; }
    const result = discoverThisMachine({ config: cfg, catalogSlugs: catalog, boardSlugs: board });
    console.log(JSON_ONLY ? JSON.stringify(result) : formatDiscovery(result));
  })().catch(die);
} else if (argv.includes("--list-catalog")) {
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
