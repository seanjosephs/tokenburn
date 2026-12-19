// TT-098 (Sean 2026-10-03): a tool's icon opens the tool. On Ultra (the centre
// of a dial, the mark of a balance dial) and in the menu-bar popover (the icon
// on the left of each row), a click goes to the tool's usage page when one is
// known, otherwise its main page. Before, these icons were refresh controls
// that opened a page only for tools with a re-feed page, so Claude's never
// opened anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openUrlFor, refreshUrlFor } from "../src/derive.js";

const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const compact = readFileSync(new URL("../src/compact.js", import.meta.url), "utf8");

test("each tool opens its usage page when one is known, otherwise its main page", () => {
  // Both Claude tools are CLI-fed and refresh-only on icon click so they don't
  // jump into the wrong Chrome profile.
  assert.equal(openUrlFor("Claude Code"), null);
  assert.equal(openUrlFor("Claude Enterprise"), null);
  assert.equal(openUrlFor("Gemini"), "https://gemini.google.com/usage");
  assert.equal(openUrlFor("HeyGen"), "https://app.heygen.com/home?from=settings_sidebar&nav=Usage%20%26%20History");
  assert.equal(openUrlFor("Agent Opus"), "https://clip.opus.pro/dashboard");
  assert.match(openUrlFor("Google Flow"), /^https:\/\/one\.google\.com\/ai\/activity/);
  // no usage page on record: the main page
  assert.equal(openUrlFor("ChatGPT"), "https://chatgpt.com");
  assert.equal(openUrlFor("Mistral"), "https://mistral.ai");
  // a tool with no known site opens nothing
  assert.equal(openUrlFor("Nimbus Render"), null);
});

test("opening Claude does not make claude.ai a refresh page", () => {
  // the helper feeds Claude; its usage page re-feeds nothing (TT-073)
  assert.equal(refreshUrlFor("Claude Code"), null);
});

test("Ultra's dial and balance icons open the tool, and still refresh", () => {
  const fn = app.slice(app.indexOf("const refreshTool = (g) =>"), app.indexOf("const connect = async"));
  assert.match(fn, /const url = openUrlFor\(g\?\.tool\);\s*if \(url\) openSite\(url\);/);
  assert.match(fn, /inv\("run_helper"\)/);
  assert.match(app, /aria-label=\$\{`Open \$\{g\.tool\}`\}/);
  assert.match(app, /aria-label=\$\{`Open \$\{tool\}`\}/);
  assert.doesNotMatch(app, /aria-label=\$\{`Refresh \$\{(g\.)?tool\}`\}/);
  // the credit rail's icons too, whenever the tool has a page to open
  assert.match(app, /\$\{!editLayout && \(openUrlFor\(tool\) \|\| autoRefreshed\) \? html`<button type="button" onClick=\$\{\(\)=>onRefresh\?\.\(rollup\)\}/);
});

test("the popover's row icons open the tool, and still refresh", () => {
  const fn = compact.slice(compact.indexOf("window.handleIconClick"), compact.indexOf("function updatedStamp"));
  assert.match(fn, /const url = entry\.m\.visit \|\| openUrlFor\(entry\.r\.tool\);/);
  assert.match(fn, /if \(url\) openSite\(url\);\s*tauriInvoke\("run_helper"\);/);
  assert.match(compact, /import \{ groupByTool, COLORS, openUrlFor \} from "\.\/derive\.js";/);
});

test("the popover takes the first click, so an icon opens on the first try", () => {
  const rust = readFileSync(new URL("../../desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");
  const popover = rust.slice(rust.indexOf('WebviewWindowBuilder::new(&h, "popover"'), rust.indexOf('.build();', rust.indexOf('WebviewWindowBuilder::new(&h, "popover"')));
  assert.match(popover, /\.accept_first_mouse\(true\)/);
});

test("a redraw waits while a pointer is held on the rows, so the first click lands", () => {
  const fn = compact.slice(compact.indexOf("function render() {"), compact.indexOf("function render() {") + 120);
  assert.match(fn, /if \(pointerHeld\) \{ renderWaiting = true; return; \}/);
  assert.match(compact, /\$\("#rows"\)\?\.addEventListener\("pointerdown", \(\) => \{ pointerHeld = true; \}, true\);/);
  assert.match(compact, /if \(renderWaiting\) \{ renderWaiting = false; setTimeout\(render, 0\); \}/);
  assert.match(compact, /window\.addEventListener\("pointerup", releasePointer, true\);/);
});
