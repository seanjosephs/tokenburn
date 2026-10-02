// The page the app shows when its store is not running. It must stand alone:
// the store being down is the reason it is on screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../cannot-start.html", import.meta.url), "utf8");
const rust = readFileSync(new URL("../../desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");

test("it loads nothing from the store or the network", () => {
  assert.doesNotMatch(page, /<script[^>]+src=/);
  assert.doesNotMatch(page, /https?:\/\//);
  assert.match(page, /src="\.\/vendor\/brand\/tokenburn-wordmark\.png"/);
});

test("it says what is needed and how to get it", () => {
  assert.match(page, /Node 22\.5 or newer/);
  assert.match(page, /brew install node/);
  assert.match(page, /TOKENBURN_NODE/);
  assert.match(page, /Tokenburn-store\.log/);
});

test("a two-digit minor version is not mistaken for an old one", () => {
  const src = page.match(/const m = node\.match[\s\S]*?;\n\s*const tooOld = [^\n]+/)[0];
  const tooOld = (node) => new Function("node", `${src}; return tooOld;`)(node);
  assert.equal(tooOld("v22.10.0"), false);
  assert.equal(tooOld("v22.5.0"), false);
  assert.equal(tooOld("v24.17.0"), false);
  assert.equal(tooOld("v22.4.1"), true);
  assert.equal(tooOld("v18.20.4"), true);
  assert.equal(tooOld(""), false);
});

test("the app shows it for every store problem and never leaves the window blank", () => {
  assert.match(rust, /reason: "no-node"/);
  assert.match(rust, /store_problem\("no-start"\)/);
  assert.match(rust, /store_problem\("slow"\)/);
  assert.match(rust, /tauri:\/\/localhost\/cannot-start\.html/);
  assert.doesNotMatch(rust, /the window will stay blank/);
});

// TT-097: a slow store is not a dead one. The page says it is still starting,
// with no deadline it has missed, and the app replaces it with the dashboard.
test("a slow start reads as still starting, not as a failure", () => {
  const branch = page.match(/if \(reason === "slow"\) \{[\s\S]*?\n  \}/)[0];
  assert.match(branch, /is still starting/);
  assert.match(branch, /opens here by itself/);
  assert.match(branch, /Tokenburn-store\.log/);
  assert.doesNotMatch(page, /within 30 seconds/);
  // the wait that shows it keeps going, and hands over to the dashboard
  assert.match(rust, /StoreWait::Slow if !said_slow =>/);
  assert.match(rust, /StoreWait::Ready => \{/);
});
