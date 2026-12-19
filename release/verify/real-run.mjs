#!/usr/bin/env node
// One real helper run on this machine, into a throwaway store.
//
//   node release/verify/real-run.mjs
//
// Starts a store from this checkout on a spare loopback port with its data in
// a temporary folder, adds every catalog preset to it, runs the real helper
// once against the real command-line tools and saved API keys on this machine,
// and prints which buckets a reading arrived for and where it came from. Then
// it stops the store and deletes the folder.
//
// The store an installed Tokenburn uses is never opened or written. Nothing
// printed is a balance, a percentage, a reset time or an account detail: the
// report says which dials lit and how, not what they read.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  scrub, findHelperConfig, readJson, fetchStoreFacts, storeFactLines, observationLines,
  startScratchStore, addAllPresets, INSTALLED_PORT,
} from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const HELPER = join(repoRoot, "helper", "src", "index.mjs");

const pickPort = () => {
  let p;
  do { p = 6500 + Math.floor(Math.random() * 400); } while (p === INSTALLED_PORT);
  return p;
};

function runHelper(env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [HELPER], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => c.kill("SIGKILL"), 180000);
    c.on("close", (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/** From the helper's log, the lines that state counts or problems, and no reading. */
export function helperFacts(out) {
  const lines = String(out).split("\n").map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/, "").trim()).filter(Boolean);
  const keep = lines.filter((l) => /^wrote \d+ reading|^also reported: \d+|nothing new to write|reader error|^error:|gave no readings|could not run|not signed in|signed out/i.test(l));
  return keep.map((l) => `  ${scrub(l)}`);
}

async function main() {
  const state = mkdtempSync(join(tmpdir(), "tokenburn-evidence-helper-"));
  const say = (l = "") => console.log(l);
  let store = null;
  const cleanup = () => {
    store?.stop();
    rmSync(state, { recursive: true, force: true });
  };
  process.on("SIGINT", () => { cleanup(); process.exit(130); });
  try {
    store = await startScratchStore({ port: pickPort() });
    const { url, health } = store;
    say(`scratch store: started from this checkout, ${health.migrationsRun ?? "?"} migrations applied, data in a temporary folder`);

    const { added, total, refused } = await addAllPresets(url);
    say(`presets added: ${added} of ${total}${refused.length ? ` (refused: ${refused.join(", ")})` : ""}`);

    // The real config supplies saved API keys and reader switches. The store it
    // names is overridden, so the run can only write to the scratch store.
    const found = findHelperConfig({ repoRoot });
    let configPath = found.path;
    if (!configPath || !readJson(configPath)) {
      configPath = join(state, "local-config.json");
      writeFileSync(configPath, "{}");
    }
    say(`helper config: ${found.where}`);

    const { code, out } = await runHelper({
      ...process.env,
      TOKENBURN_STORE_URL: url,
      TOKENBURN_HELPER_CONFIG: configPath,
      TOKENBURN_HELPER_STATE: state,
    });
    say(`helper run: exit ${code}`);
    for (const l of helperFacts(out)) say(l);

    const facts = await fetchStoreFacts(url);
    const lines = storeFactLines(facts);
    const lit = lines.filter((l) => l.startsWith("  lit")).length;
    const dark = lines.filter((l) => l.startsWith("  dark")).length;
    say("");
    say(`buckets after one real run: ${lit} lit, ${dark} dark (declared automatic, nothing arrived), ${lines.length - lit - dark} not fed by the helper`);
    for (const l of lines.filter((x) => !x.startsWith("  hand") && !x.startsWith("  wait"))) say(l);
    say("");
    say("also reported (fields kept beyond the mapped dials, counts only):");
    for (const l of observationLines(facts.observations)) say(l);
  } catch (e) {
    say(`real run failed: ${scrub(e.message)}`);
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
