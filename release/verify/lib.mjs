// Shared by the evidence scripts in this folder. Everything here exists so a
// report can state facts about a machine and a store without carrying a
// balance, a date of use, an account name, a key or a home directory.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const INSTALLED_PORT = 6601;

/** True when this ES module is the entry script, resolving symlinks such as /var -> /private/var on macOS. */
export function isMain(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try { return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1); }
  catch { return fileURLToPath(metaUrl) === argv1; }
}

/** Home directory, login name and anything shaped like an address, id or key, out. */
export function scrub(text, { homeDir = homedir(), user = process.env.USER || "" } = {}) {
  let s = String(text);
  if (homeDir && homeDir.length > 1) s = s.split(homeDir).join("~");
  if (user && user.length > 2) s = s.split(user).join("<user>");
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>");
  s = s.replace(/\b(?:sk|pk|rk|key|ghp|gho|ghs|github_pat|xai|fal|org|user|acct|team)[-_][A-Za-z0-9_-]{12,}/g, "<key>");
  return s;
}

/**
 * The helper's config file, from wherever this machine keeps it. `where` is a
 * description fit for a report (never the path); `path` is for passing on.
 */
export function findHelperConfig({ env = process.env, home = homedir(), repoRoot, exists = existsSync } = {}) {
  const candidates = [
    ["TOKENBURN_HELPER_CONFIG", env.TOKENBURN_HELPER_CONFIG],
    ["your checkout (helper/local-config.json)", env.TOKENBURN_EVIDENCE_CHECKOUT && join(env.TOKENBURN_EVIDENCE_CHECKOUT, "helper", "local-config.json")],
    ["this checkout (helper/local-config.json)", repoRoot && join(repoRoot, "helper", "local-config.json")],
    ["the installed app (Application Support)", join(home, "Library", "Application Support", "Tokenburn", "local-config.json")],
  ];
  for (const [where, path] of candidates) if (path && exists(path)) return { where, path };
  return { where: "none found, defaults used", path: null };
}

export function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

const AUTOMATIC = new Set(["local_file", "api_endpoint", "api_header"]);

/**
 * What a store holds, as lines for a report: one per active bucket, saying
 * where its reading came from and how long ago it was delivered, and never
 * what the reading was.
 * @param {{buckets: object[], sources: object[], now?: number}} input
 *   buckets: rows of bucket_status; sources: rows of ingestion_sources
 */
export function storeFactLines({ buckets, sources, now = Date.now() }) {
  const methods = new Map();
  for (const s of sources || []) {
    if (s.is_enabled === false) continue;
    if (!methods.has(s.bucket_id)) methods.set(s.bucket_id, new Set());
    methods.get(s.bucket_id).add(s.method);
  }
  const lines = [];
  const rows = (buckets || []).filter((b) => b.is_active !== false)
    .sort((a, b) => `${a.tool_name} ${a.label}`.localeCompare(`${b.tool_name} ${b.label}`));
  for (const b of rows) {
    const declared = [...(methods.get(b.bucket_id) || [])].sort();
    const how = declared.length ? declared.join("+") : "nothing declared";
    const name = `${b.tool_name} · ${b.label}`;
    if (b.measured_at) {
      const mins = Math.max(0, Math.round((now - Date.parse(b.measured_at)) / 60000));
      const age = mins < 120 ? `${mins} min` : mins < 2880 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`;
      lines.push(`  lit   ${name}: via ${b.via ?? "?"}, ${b.confidence ?? "?"}, measured ${age} ago${b.is_stale ? ", stale" : ""} (declared ${how})`);
    } else if (declared.some((m) => AUTOMATIC.has(m))) {
      lines.push(`  dark  ${name}: declared ${how}, no reading has arrived`);
    } else if (declared.includes("browser_extension")) {
      lines.push(`  wait  ${name}: fed by the browser extension, no reading yet`);
    } else {
      lines.push(`  hand  ${name}: typed in by hand, nothing entered yet`);
    }
  }
  return lines;
}

/** Fetch what storeFactLines needs from a store on loopback. */
export async function fetchStoreFacts(url, { fetch: doFetch = globalThis.fetch } = {}) {
  const get = async (path) => {
    const r = await doFetch(`${url}${path}`);
    if (!r.ok) throw new Error(`${path.split("?")[0]} answered ${r.status}`);
    return r.json();
  };
  const health = await get("/healthz");
  const buckets = await get("/rest/v1/bucket_status?select=bucket_id,tool_name,label,is_active,measured_at,via,confidence,is_stale");
  const sources = await get("/rest/v1/ingestion_sources?select=bucket_id,method,is_enabled");
  let observations = null;
  try { observations = await get("/rest/v1/source_observations?select=tool_slug,source,kind,status"); } catch { observations = null; }
  return { health, buckets, sources, observations };
}

/** Counts only: how many fields each source reported, by status. */
export function observationLines(observations) {
  if (observations == null) return ["  this store has no observations table (it predates 0.2.0)"];
  if (!observations.length) return ["  none kept"];
  const by = new Map();
  for (const o of observations) {
    const k = `${o.tool_slug ?? "a tool added by hand"} · ${o.source}`;
    const e = by.get(k) || { found: 0, tracked: 0, ignored: 0 };
    e[o.status] = (e[o.status] || 0) + 1;
    by.set(k, e);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, e]) => `  ${scrub(k)}: ${e.found} found, ${e.tracked} tracked, ${e.ignored} ignored`);
}

/** True when something answers on this port of the loopback address. */
export async function answers(port, { fetch: doFetch = globalThis.fetch } = {}) {
  try { await doFetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) }); return true; }
  catch { return false; }
}

/**
 * A store from this checkout on a loopback port, its data in a new temporary
 * folder. It continues only against the store it started (the data folder in
 * /healthz must be its own), so a store already on that port is never written.
 * stop() kills it and deletes the folder.
 */
export async function startScratchStore({ port, ms = 120000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "tokenburn-evidence-store-"));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(REPO_ROOT, "local", "src", "server.mjs")], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir },
    stdio: ["ignore", "ignore", "pipe"],
  });
  // The last of what the store said, so a start that fails says why.
  let said = "";
  child.stderr.on("data", (d) => { said = (said + d).slice(-600); });
  const why = () => (said.trim() ? `; the store said: ${scrub(said.trim().split("\n").slice(-3).join(" | "))}` : "");
  const stop = () => {
    try { child.kill("SIGKILL"); } catch {}
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      let health = null;
      try { const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(3000) }); if (r.ok) health = await r.json(); } catch {}
      if (health) {
        if (health.dataDir !== dir) throw new Error("another store answered on the scratch port; nothing was written");
        return { url, dir, health, stop };
      }
      if (child.exitCode != null) throw new Error(`the scratch store stopped while starting (exit ${child.exitCode})${why()}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`the scratch store never answered in ${Math.round(ms / 1000)}s${why()}`);
  } catch (e) { stop(); throw e; }
}

/** Add every catalog preset to a store. Returns { added, total, refused }. */
export async function addAllPresets(url) {
  const catalog = await (await fetch(`${url}/rest/v1/tool_catalog?select=slug&order=slug`)).json();
  let added = 0;
  const refused = [];
  for (const { slug } of catalog) {
    const r = await fetch(`${url}/rest/v1/rpc/instantiate_tool`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ p_slug: slug, p_plan: null }),
    });
    if (r.ok) added += 1; else refused.push(slug);
  }
  return { added, total: catalog.length, refused };
}

// node release/verify/lib.mjs --scrub  : stdin to stdout, scrubbed
if (process.argv[2] === "--scrub") {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { buf += d; });
  process.stdin.on("end", () => process.stdout.write(scrub(buf)));
}
