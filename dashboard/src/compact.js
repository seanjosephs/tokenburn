// compact.js — the popover panel behind the menu-bar icon (dashboard/compact.html),
// and the future kiosk base. Vanilla JS, no React, no build step.
// Data layer mirrors app.js: local-config.js -> localStorage["tokentool"],
// supabase-js from the vendored bundle, realtime + 30s poll + 1s countdown tick.
// Besides bucket_status it reads strip_alerts (what the menu-bar strip flags;
// the strip itself only exists in-app) and, in-app only, renewal_queue (which
// reviews still owe a banner).
// Every Tauri touchpoint is guarded — this page must work in a plain browser.

import { createClient } from "../vendor/esm/@supabase/supabase-js@2.110.0/es2022/supabase-js.bundle.mjs";
import { groupByTool, COLORS } from "./derive.js";
import { TRAY_KEY, TRAY_MODES, validTrayMode, fmtCountdown, agoText, hintFor,
         monogram, nextResetSec, rowModel, nextWindowLabel, orderRollups,
         shouldKickHelper, HELPER_KICK_KEY,
         PINNED_KEY, AUTOWAKE_KEY, flagOn, pinTitle, wakeTargets, refreshTargets } from "./compact-lib.mjs";
import { SETTINGS_KEY, STRIP_WINDOWS, windowPrefFor, stripHidden } from "./menubar-lib.mjs";

const $ = (s, r = document) => r.querySelector(s);
const ASSET_V = String(Date.now()); // per-app-launch asset cache-bust for lazy imports
const CFG_KEY = "tokentool";

// ---- config (identical contract to app.js: password never persists) ----
// Same local-first contract as app.js: with nothing configured, the store on this
// machine is the target. Inside the Tauri shell the origin is tauri://localhost,
// so fall back to the well-known loopback port.
const LOCAL_PORT = 6601;
function localConfig() {
  const here = location.origin;
  const url = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(here)
    ? here : `http://127.0.0.1:${LOCAL_PORT}`;
  return { url, anonKey: "local", email: "local@tokenburn", local: true };
}
function readCfg() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(CFG_KEY) || "null"); } catch { stored = null; }
  if (stored && stored.password != null) { // purge legacy persisted passwords
    delete stored.password;
    localStorage.setItem(CFG_KEY, JSON.stringify(stored));
  }
  return window.TOKENTOOL_CONFIG || stored || localConfig();
}

// ---- guarded Tauri invoke: a no-op in a plain browser ----
// tauriInvokeStrict hands the command's rejection back to the caller;
// tauriInvoke (every call site that predates it) keeps resolving null on any
// failure, browser or not. Two callers need the error itself: the tray push,
// which falls back to set_tray_image only when set_tray_frames is missing from
// the binary, and the renewal banner, which must not mark a review notified
// when the notify invoke itself failed.
function tauriInvokeStrict(cmd, args) {
  let inv = null;
  try {
    const t = window.__TAURI__;
    inv = (t && t.core && t.core.invoke) || (t && t.invoke);
  } catch { inv = null; }
  if (typeof inv !== "function") return Promise.reject(new Error("tauri invoke unavailable"));
  try { return Promise.resolve(inv(cmd, args)); } catch (e) { return Promise.reject(e); }
}
function tauriInvoke(cmd, args) {
  return tauriInvokeStrict(cmd, args).catch(() => null);
}

// Tauri 2.11 rejects an invoke of a command the binary does not ship with
// "Command <name> not found" (webview/mod.rs) and one its ACL does not grant
// with "<name> not allowed ..." (ipc/authority.rs). Either means the running
// app predates the command, which is the only failure a fallback is for. A
// command that exists but fails (a bad PNG, say) must stay a failed push.
function commandUnavailable(err) {
  const text = String(err?.message ?? err ?? "");
  return /\bnot (found|allowed)\b/i.test(text);
}

// ---- optional vendored logo manifest (another lane ships it; absence is fine) ----
let LOGOS = null;
async function loadLogos() {
  try {
    const m = await import("../vendor/logos/manifest.mjs");
    LOGOS = m.LOGOS || m.MANIFEST || m.manifest || m.default || null;
  } catch { LOGOS = null; }
}
function logoSrc(tool) {
  if (!LOGOS) return null;
  const v = LOGOS[tool];
  if (!v) return null;
  if (typeof v !== "string") return v.src || v.path || null;
  if (v.startsWith("data:") || v.includes("/")) return v;
  return `./vendor/logos/${v}`; // bare filename, relative to compact.html
}

// ---- state ----
let sb = null, channel = null, poller = null;
let buckets = [], rollups = [];
// strip_alerts by tool: { overflow, renewal, overdue }. A key is present only
// while at least one flag is true, so strip.js can test the key or the flags.
let alerts = {};
// Set ONLY when the user hits refresh (TT-034). The stamp is proof of an
// explicit refresh, never a passive auto-load — so it can't claim "updated just
// now" when nothing was actually re-fetched on the user's command.
let lastManualRefreshAt = null;

// ---- rendering ----
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function iconHTML(m) {
  const src = logoSrc(m.tool);
  const monoStyle = `color:${m.brand}`;
  const mono = (display) =>
    `<span class="mono-badge" style="${monoStyle};display:${display}">${esc(monogram(m.tool))}</span>`;
  if (!src) return mono("inline-flex");
  // onerror flips to the monogram twin — never a broken-image glyph
  return `<img class="logo" src="${esc(src)}" alt="" `
       + `onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'">`
       + mono("none");
}

// Icon-identified rows (no name text): the full-color brand mark IS the label.
// title= keeps the name one hover away; line1 = what binds, line2 = when it moves.
function rowHTML(m, i) {
  const cyclable = m.windows > 1;
  const mark = cyclable
    ? `<span class="wmark" title="click to switch window">${m.windowIdx + 1}/${m.windows}</span>` : "";
  const title = m.visit ? `${m.tool} — click to open and re-feed` : m.tool;
  const pctTitle = m.stateLabel ? `${m.stateLabel} indicator` : "availability";
  return `
  <div class="row${m.dim ? " dim" : ""}${cyclable ? " cyclable" : ""}${m.visit ? " visit" : ""}" data-i="${i}" data-tool="${esc(m.tool)}" title="${esc(title)}">
    <span class="icon" style="cursor:pointer" onclick="handleIconClick(event, ${i})">${iconHTML(m)}</span>
    <span class="lines" style="text-align:center">
      <span class="l1"><span data-l1>${esc(m.line1)}</span>${mark}</span>
      <span class="l2" data-l2>${esc(m.line2 ?? "")}</span>
    </span>
    <span class="push" title="${esc(m.stateLabel || "state")}" style="color:${esc(m.pctColor || m.color)}">${esc(m.glyph || "")}</span>
    <span class="pct" title="${esc(pctTitle)}" style="color:${esc(m.pctColor || m.color)}">${m.pct == null ? "—" : m.pct + "%"}</span>
  </div>`;
}

// Per-tool selected window (owner: click Claude Code -> weekly cap, click
// again -> 5-hour). Session-scoped; default = the binding window.
const winSel = new Map();

function render() {
  const list = $("#rows");
  if (!list) return;
  if (!rollups.length) {
    list.innerHTML = `<div class="empty">Nothing tracked yet. Open the dashboard, go to Settings, and add the tools you pay for.</div>`;
    list._models = [];
    fitWindow();
    return;
  }
  // "show" unchecked in settings = gone from the strip AND this list;
  // the settings panel still lists every tool so it can come back.
  const s = readSettings();
  const visible = rollups.filter((r) => !stripHidden(r.tool, s));
  if (!visible.length) {
    list.innerHTML = `<div class="empty">All tools hidden — use the gear to show them again.</div>`;
    list._models = [];
    updatedStamp();
    fitWindow();
    return;
  }
  // The tray auto-sorts USE-FIRST (most headroom on top; pools next; stale
  // last) — no manual order here. The desktop keeps its own drag order.
  const ordered = orderRollups(visible);

  const now = Date.now();
  const models = ordered.map((r) => ({
    r,
    m: rowModel(r, now, winSel.has(r.tool) ? { windowLabel: winSel.get(r.tool) } : {}),
  }));
  list.innerHTML = models.map(({ m }, i) => rowHTML(m, i)).join("");
  list._models = models; // rollup refs ride along for the 1s tick
  updatedStamp();
  fitWindow();
}

let dragSrcEl = null;
let pointerDrag = null;
function saveCurrentOrder(list) {
  const newOrder = Array.from(list.querySelectorAll('.row')).map(r => r.dataset.tool);
  localStorage.setItem("tokentool.order", JSON.stringify(newOrder));
}
function handleDragStart(e) {
  const handle = e.target.closest(".drag-handle");
  if (!handle) return;
  const row = handle.closest(".row");
  if (!row) return;
  dragSrcEl = row;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', row.dataset.tool || '');
  row.style.opacity = '0.4';
}
function handleDragOver(e) {
  if (e.preventDefault) e.preventDefault();
  return false;
}
function handleDragEnter(e) {
  const row = e.target.closest(".row");
  if (row && row !== dragSrcEl) row.style.outline = '1px dashed #666';
}
function handleDragLeave(e) {
  const row = e.target.closest(".row");
  if (row) row.style.outline = 'none';
}
function handleDrop(e) {
  e.stopPropagation();
  const row = e.target.closest(".row");
  if (row && dragSrcEl && dragSrcEl !== row) {
    const list = document.getElementById("rows");
    const rows = Array.from(list.querySelectorAll('.row'));
    const srcIdx = rows.indexOf(dragSrcEl);
    const dstIdx = rows.indexOf(row);
    if (srcIdx < dstIdx) {
      row.parentNode.insertBefore(dragSrcEl, row.nextSibling);
    } else {
      row.parentNode.insertBefore(dragSrcEl, row);
    }
    saveCurrentOrder(list);
  }
  return false;
}
function handleDragEnd(e) {
  const rows = document.querySelectorAll('#rows .row');
  rows.forEach(r => { r.style.opacity = '1'; r.style.outline = 'none'; });
  render(); // re-render to resync dataset.i and full sort
}

function handlePointerDown(e) {
  const handle = e.target.closest(".drag-handle");
  if (!handle) return;
  const row = handle.closest(".row");
  const list = document.getElementById("rows");
  if (!row || !list) return;
  e.preventDefault();
  e.stopPropagation();
  pointerDrag = { row, list, pointerId: e.pointerId };
  row.style.opacity = "0.4";
  try { handle.setPointerCapture(e.pointerId); } catch {}
}

function handlePointerMove(e) {
  if (!pointerDrag) return;
  e.preventDefault();
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".row");
  if (!target || target === pointerDrag.row || target.parentNode !== pointerDrag.list) return;
  const rect = target.getBoundingClientRect();
  if (e.clientY > rect.top + rect.height / 2) {
    target.parentNode.insertBefore(pointerDrag.row, target.nextSibling);
  } else {
    target.parentNode.insertBefore(pointerDrag.row, target);
  }
}

function handlePointerUp(e) {
  if (!pointerDrag) return;
  const { row, list } = pointerDrag;
  pointerDrag = null;
  row.style.opacity = "1";
  saveCurrentOrder(list);
  render(); // resync dataset.i and preserve order through the normal renderer
}

function handleMouseDown(e) {
  if (pointerDrag) return;
  const handle = e.target.closest(".drag-handle");
  if (!handle) return;
  const row = handle.closest(".row");
  const list = document.getElementById("rows");
  if (!row || !list) return;
  e.preventDefault();
  e.stopPropagation();
  pointerDrag = { row, list, pointerId: null };
  row.style.opacity = "0.4";
}

function handleMouseMove(e) {
  if (!pointerDrag || pointerDrag.pointerId !== null) return;
  handlePointerMove(e);
}

function handleMouseUp(e) {
  if (!pointerDrag || pointerDrag.pointerId !== null) return;
  handlePointerUp(e);
}

window.handleDragHandleDown = handleMouseDown;

function wireDragAndDrop() {
  const list = document.getElementById("rows");
  if (!list) return;
  list.addEventListener('dragstart', handleDragStart, false);
  list.addEventListener('dragenter', handleDragEnter, false);
  list.addEventListener('dragover', handleDragOver, false);
  list.addEventListener('dragleave', handleDragLeave, false);
  list.addEventListener('drop', handleDrop, false);
  list.addEventListener('dragend', handleDragEnd, false);
  list.addEventListener('pointerdown', handlePointerDown, false);
  document.addEventListener('pointermove', handlePointerMove, false);
  document.addEventListener('pointerup', handlePointerUp, false);
  list.addEventListener('mousedown', handleMouseDown, false);
  document.addEventListener('mousemove', handleMouseMove, false);
  document.addEventListener('mouseup', handleMouseUp, false);
}

// Resize the Tauri window to the content's natural height (issues 2 & 3: open
// only as far as there is content, no empty space, no scrollbar until the max).
// No-op in a plain browser. Measures the .wrap's actual content extent —
// documentElement.scrollHeight is floored at the viewport height, so a window
// could GROW to content but never SHRINK back (dead space under the footer).
// rect.bottom is exact because rows/logos have fixed heights — no async reflow
// after innerHTML. Pass a number to force a height (e.g. the connect overlay,
// which is position:fixed and doesn't grow the doc). Kiosk mode is fullscreen
// and must never be resized to content — skip entirely.
function fitWindow(fixed) {
  if (!window.__TAURI__) return;
  if (document.body.classList.contains("kiosk")) return;
  let h = fixed;
  if (h == null) {
    const wrap = document.querySelector(".wrap");
    if (!wrap) return; // nothing to measure — keep the current size
    h = Math.ceil(wrap.getBoundingClientRect().bottom + 12); // + bottom padding allowance
  }
  tauriInvoke("set_popover_size", { height: h });
}

// Open a tool's site in the SYSTEM browser (stale row click): the Rust shell's
// open_url command inside the app, window.open in a plain browser.
function openSite(url) {
  if (!url || !/^https:\/\//.test(url)) return;
  if (window.__TAURI__) tauriInvoke("open_url", { url });
  else window.open(url, "_blank", "noopener");
}

// Row click: stale rows open the tool's site so a logged-in visit re-feeds the
// dial; fresh multi-window rows cycle which window is shown. Never both —
// stale rows have windows=0, so the two gestures can't collide.
function onRowClick(e) {
  const el = e.target.closest(".row");
  if (!el) return;
  const list = $("#rows");
  const entry = list?._models?.[+el.dataset.i];
  if (!entry) return;
  if (entry.m.visit) { openSite(entry.m.visit); return; }
  const next = nextWindowLabel(entry.r, entry.m.windowLabel);
  if (!next) return;
  winSel.set(entry.r.tool, next);
  render();
}

window.handleIconClick = function(e, i) {
  e.stopPropagation();
  const list = document.getElementById("rows");
  const entry = list?._models?.[i];
  if (!entry) return;
  const url = entry.m.visit || refreshTargets([entry.r])[0];
  if (url) { openSite(url); return; }
  tauriInvoke("run_helper");
  if (sb) load().catch(() => {});
};

function updatedStamp() {
  const el = $("#updated");
  if (el) el.textContent = lastManualRefreshAt ? `updated ${agoText(lastManualRefreshAt, Date.now())}` : "";
}

// live tick — countdowns and "ago" text move without a re-render
function tick() {
  const list = $("#rows");
  if (!list || !list._models) return;
  const now = Date.now();
  for (const el of list.querySelectorAll(".row")) {
    const entry = list._models[+el.dataset.i];
    if (!entry || !entry.m.live) continue;
    const fresh = rowModel(entry.r, now,
      winSel.has(entry.r.tool) ? { windowLabel: winSel.get(entry.r.tool) } : {});
    const l1 = el.querySelector("[data-l1]");
    const l2 = el.querySelector("[data-l2]");
    if (l1) l1.textContent = fresh.line1;
    if (l2) l2.textContent = fresh.line2 ?? "";
  }
  updatedStamp();
}

// ---- tray hook (inert in browser): re-render the menu-bar strip after data lands ----
// Two frames go up, not one (TT-053, owner 2026-09-12): a hidden webview's
// timers are throttled to a crawl on macOS, so the popover cannot drive a 1 Hz
// flash itself. strip.js renders a rest and a lit frame and Rust alternates
// them while `flashing` is true; every 15s tick re-pushes both, which is what
// stops the flash once the cap resets. An app binary older than
// set_tray_frames rejects the command; it still gets its menu bar through
// set_tray_image with the rest frame, and the downgrade is logged once so a
// strip that never flashes has a visible reason.
let trayFramesUnsupported = false;
async function pushTrayImage() {
  if (!window.__TAURI__) return;
  try {
    const strip = await import("./strip.js");
    const opts = { settings: readSettings(), alerts };
    const twoFrame = typeof strip.renderStripFrames === "function" && !trayFramesUnsupported;
    if (!twoFrame) {
      // single-image path: strip.js predating the two-frame render, or a binary
      // that already told us set_tray_frames is not there
      if (typeof strip.renderStripPNG !== "function") return;
      const png = await strip.renderStripPNG(document, rollups, null, opts);
      if (png) await tauriInvokeStrict("set_tray_image", { png });
      return;
    }
    const { rest, lit, flashing } = await strip.renderStripFrames(document, rollups, null, opts) || {};
    if (!rest) return;
    try {
      await tauriInvokeStrict("set_tray_frames", { rest, lit: lit || rest, flashing: !!flashing });
    } catch (e) {
      if (!commandUnavailable(e)) throw e;
      trayFramesUnsupported = true;
      console.warn("[tray] set_tray_frames is not in this app binary; using set_tray_image (no flash) for the rest of this session", e);
      await tauriInvokeStrict("set_tray_image", { png: rest });
    }
  } catch (e) {
    // Keep the last image — but say so. A bare swallow here hid a dead menu bar
    // through an entire session: the strip rendered fine and the invoke was
    // being rejected, with nothing anywhere to show for it.
    console.warn("[tray] strip push failed; keeping the previous image", e);
  }
}

// ---- settings (menu-bar prefs; localStorage-backed, shared with the strip) ----
function readSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {}; } catch { return {}; }
}
function writeSettings(s) { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }
function setToolWindow(tool, win) {
  const s = readSettings();
  s.stripWindow = { ...(s.stripWindow || {}), [tool]: win };
  writeSettings(s); pushTrayImage();
}
function setToolShown(tool, shown) {
  const s = readSettings();
  s.stripHidden = { ...(s.stripHidden || {}) };
  if (shown) delete s.stripHidden[tool]; else s.stripHidden[tool] = true;
  writeSettings(s);
  render(); // the popover list honors hidden too — reflect it immediately
  pushTrayImage();
}

// ---- settings panel (gear): menu-bar dial prefs ----
let settingsOpen = false;
function toggleSettings() {
  settingsOpen = !settingsOpen;
  $("#settings")?.classList.toggle("on", settingsOpen);
  if (settingsOpen) renderSettings();
  const panel = $("#settingspanel"), rows = $("#rows"), footer = document.querySelector("footer");
  if (panel) panel.style.display = settingsOpen ? "block" : "none";
  if (rows) rows.style.display = settingsOpen ? "none" : "";
  if (footer) footer.style.display = settingsOpen ? "none" : "";
  fitWindow();
}
function renderSettings() {
  const panel = $("#settingspanel");
  if (!panel) return;
  const s = readSettings();
  panel.innerHTML =
    `<div class="sethead">Menu bar</div>
     <p class="setnote">Which window each tool shows in the menu bar, and whether it shows at all — unchecked tools leave the menu bar and this panel's list. Every tool stays listed here.</p>` +
    rollups.map((r) => {
      const tool = r.tool;
      const win = windowPrefFor(tool, s), shown = !stripHidden(tool, s);
      // window choice only means something for tools with 5-hour/weekly
      // windows — a credit pool (Flow, Agent Opus) has nothing to pick
      const hasWindows = !!(r.five || r.week);
      const winCell = hasWindows
        ? `<select class="setwin" data-tool="${esc(tool)}" aria-label="${esc(tool)} window">
            ${STRIP_WINDOWS.map((w) => `<option value="${w.key}"${w.key === win ? " selected" : ""}>${w.label}</option>`).join("")}
          </select>`
        : `<span class="setwin-none">credits</span>`;
      return `<div class="setrow">
        <span class="setname" title="${esc(tool)}">${esc(tool)}</span>
        ${winCell}
        <label class="setshow"><input type="checkbox" class="setshowcb" data-tool="${esc(tool)}"${shown ? " checked" : ""}/>show</label>
      </div>`;
    }).join("") +
    `<div class="sethead" style="margin-top:16px">Tools &amp; APIs</div>
     <p class="setnote">Choosing your AIs and linking API keys will live here. For now tools are added by the helper (<code>--instantiate</code>) or captured by the extension; the repo's connector kit covers wiring any new source.</p>`;
  panel.querySelectorAll(".setwin").forEach((sel) =>
    sel.addEventListener("change", () => setToolWindow(sel.dataset.tool, sel.value)));
  panel.querySelectorAll(".setshowcb").forEach((cb) =>
    cb.addEventListener("change", () => setToolShown(cb.dataset.tool, cb.checked)));
}

// ---- data ----
async function load() {
  // strip_alerts rides alongside bucket_status rather than after it so the
  // popover paints no later than it did before the view existed.
  const [bs, sa] = await Promise.all([sb.from("bucket_status").select("*"), selectStripAlerts()]);
  if (bs.error) throw bs.error;
  // A retired bucket (is_active false: a soft removal, its readings stay as
  // cost history) renders nowhere. The dashboard drops it in mergeBucketRows;
  // the popover read bucket_status raw and kept showing ChatGPT's dead 5-hour
  // and never-fed 3-hour windows and a cancelled probe's $40 (TT-062).
  buckets = (bs.data || []).filter((b) => b.is_active !== false);
  rollups = groupByTool(buckets);
  alerts = sa;
  render();
  pushTrayImage();
  maybeKickHelper();
  maybeAutowake();
  postRenewalBanners();
}

// strip_alerts (migration 51): one row per tool with something to say. An
// older store has no such view, and that is not an error here: with an empty
// map the strip renders exactly as it did before the view existed, so the miss
// is swallowed on purpose and never reaches the popover.
async function selectStripAlerts() {
  try {
    const { data, error } = await sb.from("strip_alerts").select("*");
    if (error || !Array.isArray(data)) return {};
    return alertsByTool(data);
  } catch { return {}; }
}
function alertsByTool(rows) {
  const map = {};
  for (const r of rows) {
    if (!r || !r.tool) continue;
    const overflow = !!r.overflow_active, renewal = !!r.renewal_marked, overdue = !!r.renewal_overdue;
    if (!overflow && !renewal && !overdue) continue; // a key means "something to say"
    map[r.tool] = { overflow, renewal, overdue };
  }
  return map;
}

// ---- renewal banner (TT-053): one native notification per due review ----
// Rust posts it (`notify` wraps the notification plugin) and the store
// remembers it (renewal_reviews.notified_at, migration 51), so a restart cannot
// re-fire. The mark is written only after the notify invoke resolved without
// error: a failed invoke is retried on the next tick, one that resolved is
// never repeated. "Resolved" is narrower than "posted": the plugin hands the
// banner to macOS asynchronously and discards the OS result (lib.rs `notify`
// states the same contract), so a post the OS dropped cannot be seen from
// here and that review is marked all the same. In-app only: a plain browser
// has no banner surface and would burn the one-shot mark on nothing.
//
// The 15s tick can overlap a post still in flight (the first send waits on the
// macOS permission prompt), so each review id carries its session lifecycle:
//   posting  the notify is in flight; an overlapping tick skips it
//   posted   notify resolved but the mark did not land; only the mark retries
//   marked   done; a stale row list from an overlapping tick skips it
// A failed notify drops the id so the next tick posts again, with one
// exception: a binary that predates `notify` rejects every invoke (the same
// pairing the tray push downgrades on), and re-posting it on every tick would
// only fill the console. That ends banners for the session; the reviews stay
// unmarked, so a rebuilt binary posts them on its first tick.
const bannerState = new Map();
let notifyUnsupported = false;
// An older store has no notified_at column and rejects the select; that is
// not an error, since nothing there can remember a mark. Any other failure of
// this select is a banner that never posts with no trace anywhere, the same
// silence that once hid a dead menu bar (see pushTrayImage), so it is said
// once per session.
let bannerSelectWarned = false;
function bannerSelectMiss(err) {
  const text = String(err?.message ?? err ?? "");
  if (/notified_at|does not exist/i.test(text)) return;
  if (bannerSelectWarned) return;
  bannerSelectWarned = true;
  console.warn("[notify] renewal_queue select failed; no banner will post", err);
}
async function postRenewalBanners() {
  if (!window.__TAURI__ || notifyUnsupported) return;
  let rows = [];
  try {
    // Filtering on notified_at server-side is also the guard: a store without
    // the column rejects the select, and a store that cannot remember a mark
    // must not be posted to.
    const { data, error } = await sb.from("renewal_queue").select("*")
      .eq("status", "pending").eq("is_due", true).is("notified_at", null)
      .order("due_at", { ascending: true });
    if (error) { bannerSelectMiss(error); return; }
    if (!Array.isArray(data)) return;
    rows = data;
  } catch (e) { bannerSelectMiss(e); return; }
  for (const r of rows) {
    const id = r?.review_id;
    if (!id) continue;
    const was = bannerState.get(id);
    if (was === "posting" || was === "marked") continue;
    bannerState.set(id, "posting");
    try {
      if (was !== "posted") {
        const { title, body } = renewalBannerText(r);
        await tauriInvokeStrict("notify", { title, body });
      }
      bannerState.set(id, "posted");
      const { error } = await sb.rpc("mark_review_notified", { p_review_id: id });
      if (error) throw error;
      bannerState.set(id, "marked");
    } catch (e) {
      // still "posting" here means the notify invoke failed; "posted" means
      // the mark RPC did, and only the mark is retried for that one
      const notifyFailed = bannerState.get(id) === "posting";
      if (notifyFailed) bannerState.delete(id);
      if (notifyFailed && commandUnavailable(e)) {
        notifyUnsupported = true;
        console.warn("[notify] notify is not in this app binary; renewal banners are off for this session", e);
        return;
      }
      console.warn("[notify] renewal banner not marked; it retries on the next tick", e);
    }
  }
}

// "Claude Max 20x renews Sep 10 · $200.00" over "Decide in Tokenburn. Nothing
// is sent to Anthropic." The second line is the honesty rule the renewal card
// already carries: the app records, it does not act. renewal_on is a date-only
// string, so it is formatted in UTC; parsed as local time it would read a day
// early anywhere west of Greenwich (app.js's fmtDateOnly pins UTC for the
// same reason).
function renewalBannerText(r) {
  const label = String(r.label || r.primary_tool || "A subscription");
  const when = r.renewal_on
    ? new Date(r.renewal_on).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    : null;
  const price = r.price != null && Number.isFinite(Number(r.price)) ? `$${Number(r.price).toFixed(2)}` : null;
  const title = [`${label} renews${when ? ` ${when}` : ""}`, price].filter(Boolean).join(" · ");
  const body = `Decide in Tokenburn. Nothing is sent to ${r.provider || "the provider"}.`;
  return { title, body };
}

// Self-healing: stale helper-fed dials at load -> run the helper NOW instead
// of waiting for the LaunchAgent's next tick. In-app only; rate-limited.
function maybeKickHelper() {
  if (!window.__TAURI__) return;
  const last = Number(localStorage.getItem(HELPER_KICK_KEY)) || null;
  if (!shouldKickHelper(rollups, last, Date.now())) return;
  localStorage.setItem(HELPER_KICK_KEY, String(Date.now()));
  tauriInvoke("run_helper");
}

// Launch auto-wake (OPT-IN, default off): on the first successful load of an
// app session, open each stale web-fed work dial's visit URL once — the
// extension re-feeds on page view (Gemini via its usage page, Flow via its
// credits page; no typing, nothing sent). Claude Code no longer appears here:
// since TT-073 it's helper-fed (get_usage), so staleAction's url is null for
// it and wakeTargets skips it, same as Codex always has. Mostly moot for
// Gemini/Flow now that the extension wakes those hourly on its own; kept for
// an instant on-launch top-up. Never in a plain browser; staggered so tabs
// don't shotgun.
let autowokeThisSession = false;
function maybeAutowake() {
  if (autowokeThisSession) return;
  autowokeThisSession = true; // one shot per launch, whatever happens below
  if (!window.__TAURI__) return;
  if (!flagOn(localStorage.getItem(AUTOWAKE_KEY))) return;
  wakeTargets(rollups).forEach((url, i) => setTimeout(() => openSite(url), i * 400));
}

async function connect(conf) {
  // Local mode: the store is reachable only over loopback, so there is no identity
  // to prove, no session to persist, and no realtime socket to open.
  const isLocal = !!conf.local;
  sb = createClient(conf.url, conf.anonKey, { auth: { persistSession: !isLocal, autoRefreshToken: !isLocal } });
  if (isLocal) {
    // nothing to sign in to
  } else if (conf.password) {
    const { error } = await sb.auth.signInWithPassword({ email: conf.email, password: conf.password });
    if (error) throw error;
  } else {
    // no password on hand: reconnect from the persisted session (refresh token)
    const { data } = await sb.auth.getSession();
    if (!data?.session) throw new Error("Signed out — enter your password to reconnect.");
  }
  if (!isLocal) {
    localStorage.setItem(CFG_KEY, JSON.stringify({ url: conf.url, anonKey: conf.anonKey, email: conf.email }));
  }
  await load();
  // replace, never stack, the realtime channel and poller on reconnect
  if (channel) { try { sb.removeChannel(channel); } catch { /* stale client */ } }
  if (!isLocal) {
    channel = sb.channel("tt-compact")
      .on("postgres_changes", { event: "*", schema: "public", table: "readings" }, () => load().catch(() => {}))
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, () => load().catch(() => {}))
      .subscribe();
  }
  if (poller) clearInterval(poller);
  poller = setInterval(() => load().catch(() => {}), isLocal ? 5000 : 30000);
}

// ---- refresh button: instant re-query, plus a helper kick inside the app ----
async function refresh() {
  const btn = $("#refresh");
  btn?.classList.add("spinning");
  tauriInvoke("run_helper"); // kick the local helper (Codex local-file read) in the app

  // Wake every known visit-fed surface, not only stale rows. The helper covers
  // local-file feeds; these URLs cover the browser-fed scrapers.
  refreshTargets(rollups).forEach((url, i) => setTimeout(() => openSite(url), i * 400));

  try { if (sb) await load(); } catch { /* keep last render */ }
  setTimeout(() => { if (sb) load().catch(() => {}); }, 6000);
  lastManualRefreshAt = new Date().toISOString();
  updatedStamp();
  setTimeout(() => btn?.classList.remove("spinning"), 600);
}

// ---- connect overlay (standalone.html's minimal form) ----
function showConfig(msg = "") {
  const c = readCfg() || {};
  $("#ov")?.remove();
  document.body.insertAdjacentHTML("beforeend", `
   <div class="overlay" id="ov"><form class="card" id="cfgform">
     <h2>Connect</h2>
     <p>Tokenburn has no servers. Point it at your own Supabase — nothing leaves your machine.</p>
     <label>Supabase URL</label><input name="url" value="${esc(c.url || "")}" placeholder="https://xxx.supabase.co" autocomplete="off"/>
     <label>Anon key</label><input name="anonKey" value="${esc(c.anonKey || "")}" placeholder="eyJ…" autocomplete="off"/>
     <label>Email</label><input name="email" value="${esc(c.email || "")}" autocomplete="username"/>
     <label>Password</label><input name="password" type="password" value="${esc(c.password || "")}" autocomplete="current-password"/>
     <button type="submit">Connect</button>
     <div class="msg">${esc(msg)}</div>
   </form></div>`);
  fitWindow(440); // the overlay is position:fixed — give it a real height
  $("#cfgform").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    // connect() persists url/anonKey/email itself — the password is used once and dropped
    try { await connect(f); $("#ov")?.remove(); render(); }
    catch (err) { $("#ov .msg").textContent = err.message || "Connection failed."; }
  });
}

// ---- pin button: pinned = the panel stays visible (no blur-hide) and drags
// by its header; unpinned = classic popover. State persists across restarts,
// but a pinned start does NOT summon the window — the tray click still does.
let pinned = flagOn(localStorage.getItem(PINNED_KEY));

// Tauri starts a drag only when mousedown lands on an element that ITSELF
// carries data-tauri-drag-region — children don't inherit. So the attribute
// goes on the header AND every non-interactive descendant (brand text, the
// updated stamp); buttons keep their clicks by never carrying it.
function applyDragRegion(hdr, on) {
  const els = [hdr, ...hdr.querySelectorAll("*")]
    .filter((el) => !el.closest("button, select, input, a"));
  for (const el of els) {
    if (on) el.setAttribute("data-tauri-drag-region", "");
    else el.removeAttribute("data-tauri-drag-region");
  }
}

function applyPin() {
  const btn = $("#pin");
  if (btn) {
    btn.classList.toggle("pinned", pinned);
    btn.title = pinTitle(pinned);
    btn.setAttribute("aria-pressed", String(pinned));
  }
  const hdr = document.querySelector("header");
  if (hdr) applyDragRegion(hdr, pinned);
  // Rust side: skip blur-hide while pinned; unpinning never hides immediately.
  tauriInvoke("set_popover_pinned", { pinned });
}

function wirePin() {
  $("#pin")?.addEventListener("click", () => {
    pinned = !pinned;
    localStorage.setItem(PINNED_KEY, pinned ? "1" : "0");
    applyPin();
  });
  applyPin(); // reflect the persisted state (and tell Rust) at startup
}

// ---- footer launch auto-wake checkbox (opt-in, default off) ----
function wireAutowake() {
  const cb = $("#autowake");
  if (!cb) return;
  cb.checked = flagOn(localStorage.getItem(AUTOWAKE_KEY));
  cb.addEventListener("change", () => {
    localStorage.setItem(AUTOWAKE_KEY, cb.checked ? "1" : "0");
  });
}

// ---- footer tray-mode select ----
function wireTrayMode() {
  const sel = $("#traymode");
  if (!sel) return;
  sel.innerHTML = TRAY_MODES.map((m) => `<option value="${m}">${m}</option>`).join("");
  sel.value = validTrayMode(localStorage.getItem(TRAY_KEY));
  sel.addEventListener("change", () => {
    localStorage.setItem(TRAY_KEY, validTrayMode(sel.value));
    pushTrayImage(); // re-render the strip in the new mode (no-op in browser)
  });
}

// ---- boot ----
async function main() {
  await loadLogos();
  wireTrayMode();
  wirePin();
  wireAutowake();
  $("#refresh")?.addEventListener("click", refresh);
  $("#settings")?.addEventListener("click", toggleSettings);
  $("#killapp")?.addEventListener("click", () => tauriInvoke("restart_app"));
  $("#rows")?.addEventListener("click", onRowClick);
  wireDragAndDrop();
  // fresh-when-observed: popover show (it gets focus) and wake both re-query
  window.addEventListener("focus", () => { if (sb) load().catch(() => {}); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && sb) load().catch(() => {});
  });
  window.addEventListener("resize", () => {
    if (document.body.classList.contains("kiosk")) {
      // Exited macOS fullscreen: width drops significantly from screen.width
      if (window.innerWidth < window.screen.width * 0.9) {
        tauriInvoke("exit_kiosk");
      }
    }
  });
  setInterval(tick, 1000);
  // Rust pokes this every ~15s (main-thread eval) so the menu-bar strip stays
  // fresh even while the popover is HIDDEN — macOS throttles a hidden webview's
  // own timers to a crawl, which is why the toolbar used to lag the dropdown.
  window.__tokenburnTick = () => { if (sb) load().catch(() => {}); };
  const cfg = readCfg();
  if (cfg && cfg.url && cfg.anonKey && cfg.email) {
    connect(cfg).catch((err) => showConfig(err.message));
  } else {
    showConfig();
  }
}
main();

export { fmtCountdown, nextResetSec, COLORS }; // convenience re-exports for the console
