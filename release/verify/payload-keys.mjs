#!/usr/bin/env node
// What each live source returns on this machine, as facts with no values.
//
//   node release/verify/payload-keys.mjs
//
// Runs every reader that asks a source directly (the Claude CLI, a second
// Claude login, the Codex app server, the Antigravity CLI, each API poller a
// key is saved for) exactly as the helper does, and prints, per source:
//
//   - which buckets the reader produced a reading for (catalog names only)
//   - the name and shape of every field in the reply (helper/src/observe.mjs
//     keyPaths), never a value
//
// It writes nothing to the store and prints no balance, percentage, date,
// account name or key. It is the part of release/verify/mac-evidence.sh that
// settles what a live reply really holds, where the committed fixtures can only
// say what one reply held once.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { keyPaths } from "../../helper/src/observe.mjs";
import { scrub, findHelperConfig, readJson } from "./lib.mjs";
import { readClaudeSdkReadings } from "../../helper/src/readers/claude-sdk.mjs";
import { readCodexAppServerReadings } from "../../helper/src/readers/codex-app-server.mjs";
import { readAntigravityReadings } from "../../helper/src/readers/antigravity.mjs";
import { readApiPollers, API_KEY_TOOLS } from "../../helper/src/readers/api-pollers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const home = homedir();

const section = (v) => (v && typeof v === "object" ? v : {});

async function main() {
  const found = findHelperConfig({ repoRoot });
  const file = (found.path && readJson(found.path)) || {};
  const where = found.path && !readJson(found.path) ? `${found.where}, unreadable` : found.where;
  const out = [];
  const say = (line = "") => out.push(line);
  say(`helper config: ${where}`);

  const notes = [];
  const log = (...a) => notes.push(scrub(a.join(" ")));
  const observed = [];
  const observe = (o) => observed.push(o);

  const claudeSdk = section(file.claudeSdk);
  const claudeEnterprise = section(file.claudeEnterprise);
  const enterpriseDir = claudeEnterprise.configDir || join(home, ".claude-enterprise");

  const runs = [
    ["claude (first login)", () => readClaudeSdkReadings({ config: claudeSdk, log, observe })],
    ["claude (second login)", () => {
      if (claudeEnterprise.enabled === false) return "switched off in config";
      if (!existsSync(enterpriseDir)) return "no second login folder on this machine";
      return readClaudeSdkReadings({ config: { ...claudeSdk, ...claudeEnterprise, configDir: enterpriseDir, tool: "claude-enterprise" }, log, observe });
    }],
    ["codex app server", () => readCodexAppServerReadings({ config: section(file.codexAppServer), log, observe })],
    ["antigravity", () => readAntigravityReadings({ config: section(file.antigravity), log, observe })],
    ["api pollers", () => readApiPollers({ config: { apiKeys: section(file.apiKeys) }, log, observe })],
  ];

  say("");
  say("api keys saved (names only):");
  const saved = Object.keys(section(file.apiKeys)).filter((k) => section(file.apiKeys)[k]);
  for (const key of Object.keys(API_KEY_TOOLS).sort()) say(`  ${key}: ${saved.includes(key) ? "saved" : "not saved"}`);
  const unknown = saved.filter((k) => !(k in API_KEY_TOOLS));
  if (unknown.length) say(`  saved but read by nothing: ${unknown.sort().join(", ")}`);

  for (const [name, run] of runs) {
    say("");
    say(`reader: ${name}`);
    const before = observed.length;
    let rows;
    try { rows = await run(); }
    catch (e) { say(`  error: ${scrub(e.message)}`); continue; }
    if (typeof rows === "string") { say(`  not run: ${rows}`); continue; }
    const labels = [...new Set((rows || []).map((r) => `${r.tool}::${r.bucketLabel} (${r.via}, ${r.confidence})`))].sort();
    say(`  readings for ${labels.length} bucket(s)${labels.length ? ":" : ""}`);
    for (const l of labels) say(`    ${l}`);
    const replies = observed.slice(before);
    if (!replies.length) say("  no reply to list (tool missing, signed out, no key, or the call failed)");
    for (const o of replies) {
      const keys = keyPaths(o.payload);
      say(`  reply from ${scrub(o.source)} for ${o.tool}: ${keys.length} field(s)`);
      for (const k of keys) say(`    ${k}`);
    }
  }

  if (notes.length) {
    say("");
    say("reader notes:");
    for (const n of notes) say(`  ${n}`);
  }
  console.log(out.join("\n"));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(scrub(e.stack || e.message)); process.exit(1); });
}
