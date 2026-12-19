#!/usr/bin/env node
// The extension half of the Mac run, as facts with no values.
//
//   node release/verify/extension-check.mjs     (Tokenburn quit first)
//
// The extension writes to 127.0.0.1:6601, the port Tokenburn.app uses. With the
// app quit, this stands a scratch store from this checkout on that port, its
// data in a temporary folder, with every preset added. It prints a short tick
// list to the terminal and waits for Enter while you visit the pages in Chrome.
// Then it reports, on stdout:
//
//   - each extension-fed dial: lit (with source and age) or still waiting
//   - each page Capture this page saved: the tool, the site, refresh, last read
//   - how many numbers each captured page offered, found or tracked
//
// and stops the store and deletes the folder. Your own store is never opened:
// it is not running, and this one is a different folder.
import { fetchStoreFacts, storeFactLines, observationLines, startScratchStore, addAllPresets, answers, INSTALLED_PORT, scrub } from "./lib.mjs";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.TOKENBURN_EVIDENCE_PORT) || INSTALLED_PORT;
const tell = (l = "") => process.stderr.write(`${l}\n`);

const TICKS = [
  "In Chrome, open the Tokenburn extension's options page and press Connect.",
  "Visit each page you pay for, signed in, and wait a few seconds on each:",
  "    Gemini        https://gemini.google.com/usage",
  "    Google Flow   https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0",
  "    HeyGen        https://app.heygen.com/home?from=settings_sidebar&nav=Usage%20%26%20History",
  "    Agent Opus    https://clip.opus.pro/dashboard",
  "On one usage page of a tool with no command-line tool or API key (Grok,",
  "    Midjourney, Suno or another you pay for), open the extension, press",
  "    Capture this page, pick the tool, and press Save.",
];

const siteOf = (u) => { try { return new URL(u).hostname; } catch { return "?"; } };

export function recipeLines(recipes, tools) {
  if (!recipes.length) return ["  none saved"];
  const nameOf = new Map(tools.map((t) => [t.id, t.name]));
  return recipes.map((r) => {
    const timer = r.refresh_minutes == null ? "manual refresh" : `every ${r.refresh_minutes} min`;
    const last = r.last_status ? `last read ${r.last_status.replace("_", " ")}` : "not read yet";
    return `  ${scrub(nameOf.get(r.tool_id) ?? "a removed tool")} · ${scrub(siteOf(r.url))}, ${timer}, ${last}`;
  });
}

async function main() {
  if (await answers(PORT)) {
    tell(`Something is answering on port ${PORT}, most likely Tokenburn itself.`);
    tell("Quit Tokenburn (menu bar icon, Quit), then run this again. Nothing was changed.");
    process.exit(2);
  }
  let store = null;
  process.on("SIGINT", () => { store?.stop(); process.exit(130); });
  try {
    store = await startScratchStore({ port: PORT });
    const { added, total } = await addAllPresets(store.url);
    tell("");
    tell(`A scratch store is answering on port ${PORT} with ${added} of ${total} presets. Your own store is untouched.`);
    tell("");
    TICKS.forEach((t) => tell(t.startsWith("    ") ? t : `[ ] ${t}`));
    tell("");
    tell("When you are done, press Enter here.");
    await new Promise((resolve) => {
      process.stdin.once("data", resolve);
      process.stdin.once("end", resolve);
      process.stdin.resume();
    });
    process.stdin.pause();

    const facts = await fetchStoreFacts(store.url);
    const extensionBuckets = new Set(facts.sources.filter((s) => s.method === "browser_extension").map((s) => s.bucket_id));
    const lines = storeFactLines({ buckets: facts.buckets.filter((b) => extensionBuckets.has(b.bucket_id)), sources: facts.sources });
    const get = async (p) => (await fetch(`${store.url}${p}`)).json();
    const [recipes, tools] = await Promise.all([
      get("/rest/v1/page_recipes?select=tool_id,url,refresh_minutes,last_status&order=created_at.asc"),
      get("/rest/v1/tools?select=id,name"),
    ]);
    const pageObs = (facts.observations || []).filter((o) => String(o.source).startsWith("page:"));

    const say = (l = "") => console.log(l);
    say(`extension-fed dials: ${lines.filter((l) => l.startsWith("  lit")).length} lit of ${lines.length}`);
    for (const l of lines) say(l);
    say("");
    say(`captured pages: ${recipes.length}`);
    for (const l of recipeLines(recipes, tools)) say(l);
    say("");
    say("numbers offered by captured pages (counts only):");
    for (const l of observationLines(pageObs)) say(l);
  } finally {
    store?.stop();
    tell("");
    tell("The scratch store is stopped and deleted. Open Tokenburn again, then on the");
    tell("extension's options page press Connect, so it forgets the scratch store's dials.");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { tell(`extension check failed: ${scrub(e.message)}`); process.exit(1); });
}
