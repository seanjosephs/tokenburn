// compact.js — the popover panel behind the menu-bar icon (dashboard/compact.html),
// and the future kiosk base. Vanilla JS, no React, no build step.
// Data layer mirrors app.js: the store on this machine through store-client.mjs,
// a 5s poll + 1s countdown tick.
// Besides bucket_status it reads strip_alerts (what the menu-bar strip flags;
// the strip itself only exists in-app) and, in-app only, renewal_queue (which
// reviews still owe a banner).
// Every Tauri touchpoint is guarded — this page must work in a plain browser.

import { createStore, localStoreUrl, RETIRED_CONFIG_KEY } from "./store-client.mjs";
import { groupByTool, COLORS, openUrlFor } from "./derive.js";
import { TRAY_KEY, TRAY_MODES, validTrayMode, fmtCountdown, agoText, hintFor,
         monogram, nextResetSec, dropdownRowModel, orderRollups,
         shouldKickHelper, HELPER_KICK_KEY,
         PINNED_KEY, AUTOWAKE_KEY, flagOn, pinTitle, wakeTargets, refreshTargets } from "./compact-lib.mjs";
import { SETTINGS_KEY, STRIP_WINDOWS, windowPrefFor, stripHidden } from "./menubar-lib.mjs";

const $ = (s, r = document) => r.querySelector(s);
const ASSET_V = String(Date.now()); // per-app-launch asset cache-bust for lazy imports
// Same store as app.js: the one on this machine, nothing to configure.
const STORE_URL = localStoreUrl(location.origin);
try { localStorage.removeItem(RETIRED_CONFIG_KEY); } catch {}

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
let sb = null, poller = null;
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

const PACE_SVG = {
  on_pace: `<svg class="picon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>`,
  burn: `<svg class="picon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.4 1.5L3.3 9h4.1l-.8 5.5L12.7 7H8.6l.8-5.5z"/></svg>`,
  over_pace: `<svg class="picon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.2l6.2 11H1.8L8 2.2z"/><path d="M8 6.4v3.4M8 11.4v.1" stroke-linecap="round"/></svg>`,
  use_it_or_lose_it: `<svg class="picon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8.6 1.4c.5 2.4-1.3 3.9-1.3 5.7 0 .8.4 1.5 1.1 1.8.5-.7.8-1.6.9-2.5 1.8 1.4 3 3.3 3 5.2a4.3 4.3 0 0 1-8.6 0c0-2.6 1.9-4.7 3.2-6.6.8-1.1 1.4-2.3 1.7-3.6z"/></svg>`,
};

const PACE_TITLE = {
  on_pace: "ON PACE",
  burn: "BURN",
  over_pace: "OVER PACE",
  use_it_or_lose_it: "USE IT OR LOSE IT",
  empty: "EMPTY",
  stale: "STALE",
};

function paceGlyphHTML(state) {
  if (!state || state === "stale") return "";
  if (state === "empty") return `<span class="pempty" aria-hidden="true">✕</span>`;
  return PACE_SVG[state] || "";
}

function cellHTML(c, idx) {
  if (c.kind === "window") {
    const titleParts = [PACE_TITLE[c.state] || "", c.resetText || ""].filter(Boolean);
    return `<span class="win" data-cell="${idx}"><span class="lbl">${esc(c.label)}</span>`
      + `<span class="pct" style="color:${esc(c.color)}" title="${esc(titleParts.join(" · "))}">${c.pct}%${paceGlyphHTML(c.state)}</span></span>`;
  }
  const title = c.resetText ? `${c.label}: ${c.resetText}` : c.label;
  return `<span class="win" data-cell="${idx}"><span class="lbl">${esc(c.label)}</span>`
    + `<span class="pct" style="color:${esc(c.color)}" title="${esc(title)}">${esc(c.text)}</span></span>`;
}

// Mirrors the Chrome extension popup: brand icon, Tool Name + Plan subtitle on
// the left, side-by-side 5-hour & weekly (or balance) columns on the right.
function rowHTML(m, i) {
  const opens = openUrlFor(m.tool);
  const iconTitle = opens ? `Open ${m.tool}: ${opens.replace(/^https:\/\//, "")}` : `Refresh ${m.tool}`;
  const sub = m.staleLine
    ? `<span class="plan stale-sub">${esc(m.staleLine.age ? `stale · ${m.staleLine.age}` : m.staleLine.remedy)}</span>`
    : (m.plan ? `<span class="plan">${esc(m.plan)}</span>` : "");
  const title = m.staleLine
    ? `${m.tool}: ${m.staleLine.remedy}`
    : [m.tool, m.plan].filter(Boolean).join(" · ");
  const cells = m.cells.map((c, idx) => cellHTML(c, idx)).join("");
  return `
  <div class="row${m.dim ? " dim" : ""}${m.visit ? " visit" : ""}" data-i="${i}" data-tool="${esc(m.tool)}" title="${esc(title)}">
    <span class="icon" title="${esc(iconTitle)}" onclick="handleIconClick(event, ${i})">${iconHTML(m)}</span>
    <span class="name">${esc(m.tool)}${sub}</span>
    <span class="metrics">${cells}</span>
  </div>`;
}

// A redraw replaces every row. The first click on a popover that is not yet
// focused focuses it, the focus reloads, and the redraw used to land between
// that click's mouse-down and mouse-up, so the click never fired: on macOS 26
// the first click on a row icon opened nothing and the second worked (TT-098).
// While a pointer is held on the rows, a redraw waits for the release.
let pointerHeld = false;
let renderWaiting = false;

function render() {
  if (pointerHeld) { renderWaiting = true; return; }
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
    list.innerHTML = `<div class="empty">All tools hidden. Use the gear to show them again.</div>`;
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
    m: dropdownRowModel(r, now),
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

// Row click: stale rows open their re-feed page; fresh rows open their tool
// URL and ask the helper to refresh.
function onRowClick(e) {
  const el = e.target.closest(".row");
  if (!el) return;
  const list = $("#rows");
  const entry = list?._models?.[+el.dataset.i];
  if (!entry) return;
  if (entry.m.visit) { openSite(entry.m.visit); return; }
  const url = openUrlFor(entry.r.tool);
  if (url) openSite(url);
  tauriInvoke("run_helper");
  if (sb) load().catch(() => {});
}

// A tool's icon opens the tool (TT-098, Sean 2026-10-03): a stale row's
// re-feed page first, else its usage page, else its main page. It still asks
// the helper to run and reloads, which is all a helper-fed icon used to do.
window.handleIconClick = function(e, i) {
  e.stopPropagation();
  const list = document.getElementById("rows");
  const entry = list?._models?.[i];
  if (!entry) return;
  const url = entry.m.visit || openUrlFor(entry.r.tool);
  if (url) openSite(url);
  tauriInvoke("run_helper");
  if (sb) load().catch(() => {});
};

function updatedStamp() {
  const el = $("#updated");
  if (el) el.textContent = lastManualRefreshAt ? `updated ${agoText(lastManualRefreshAt, Date.now())}` : "";
}

// live tick — refresh reset countdown tooltips and "ago" text
function tick() {
  const list = $("#rows");
  if (!list || !list._models) return;
  const now = Date.now();
  for (const el of list.querySelectorAll(".row")) {
    const entry = list._models[+el.dataset.i];
    if (!entry) continue;
    const fresh = dropdownRowModel(entry.r, now);
    if (fresh.staleLine?.age) {
      const sub = el.querySelector(".plan.stale-sub");
      if (sub) sub.textContent = `stale · ${fresh.staleLine.age}`;
    }
    fresh.cells.forEach((c, idx) => {
      if (c.kind !== "window") return;
      const pctEl = el.querySelector(`[data-cell="${idx}"] .pct`);
      if (!pctEl) return;
      const titleParts = [PACE_TITLE[c.state] || "", c.resetText || ""].filter(Boolean);
      pctEl.title = titleParts.join(" · ");
    });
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
  const panel = $("#settingspanel"), rows = $("#rows"), legend = $("#legend"), footer = document.querySelector("footer");
  if (panel) panel.style.display = settingsOpen ? "block" : "none";
  if (rows) rows.style.display = settingsOpen ? "none" : "";
  if (legend) legend.style.display = settingsOpen ? "none" : "";
  if (footer) footer.style.display = settingsOpen ? "none" : "";
  fitWindow();
}
function renderSettings() {
  const panel = $("#settingsrows") || $("#settingspanel");
  if (!panel) return;
  const s = readSettings();
  panel.innerHTML =
    `<div class="sethead">Menu bar</div>
     <p class="setnote">Which window each tool shows in the menu bar, and whether it shows at all. Unchecked tools leave the menu bar and this panel's list. Every tool stays listed here.</p>` +
    rollups.map((r) => {
      const tool = r.tool;
      const win = windowPrefFor(tool, s), shown = !stripHidden(tool, s);
      // Offer only the windows this tool actually tracks (no 5-hour option on
      // a weekly-only tool, and no dropdown at all for credit pools or 1-window tools).
      const resetCount = (r.buckets || []).filter((b) => b.reset_kind !== "none").length;
      const opts = [];
      if (r.five) opts.push({ key: "five", label: "5-hour" });
      if (r.week) opts.push({ key: "week", label: "weekly" });
      if (resetCount > 1) opts.push({ key: "effective", label: "most constrained" });
      const selectedWin = opts.some((w) => w.key === win) ? win : opts[0]?.key;
      const winCell = opts.length >= 2
        ? `<select class="setwin" data-tool="${esc(tool)}" aria-label="${esc(tool)} window">
            ${opts.map((w) => `<option value="${w.key}"${w.key === selectedWin ? " selected" : ""}>${w.label}</option>`).join("")}
          </select>`
        : `<span class="setwin-none">${opts[0]?.label || "credits"}</span>`;
      return `<div class="setrow">
        <span class="setname" title="${esc(tool)}">${esc(tool)}</span>
        ${winCell}
        <label class="setshow"><input type="checkbox" class="setshowcb" data-tool="${esc(tool)}"${shown ? " checked" : ""}/>show</label>
      </div>`;
    }).join("") +
    `<div class="sethead" style="margin-top:16px">Tools &amp; APIs</div>
     <p class="setnote">Manage active tools in the main Tokenburn window under Settings, or capture any usage page with the Chrome extension.</p>`;
  panel.querySelectorAll(".setwin").forEach((sel) =>
    sel.addEventListener("change", () => setToolWindow(sel.dataset.tool, sel.value)));
  panel.querySelectorAll(".setshowcb").forEach((cb) =>
    cb.addEventListener("change", () => setToolShown(cb.dataset.tool, cb.checked)));
}

// ---- data ----
async function load() {
  // strip_alerts rides alongside bucket_status rather than after it so the
  // popover paints no later than it did before the view existed.
  const [bs, sa, tl] = await Promise.all([
    sb.from("bucket_status").select("*"),
    selectStripAlerts(),
    sb.from("tools").select("id,is_active").then((r) => r, () => null),
  ]);
  if (bs.error) throw bs.error;
  // A retired bucket (is_active false: a soft removal, its readings stay as
  // cost history) renders nowhere. The dashboard drops it in mergeBucketRows;
  // the popover read bucket_status raw and kept showing ChatGPT's dead 5-hour
  // and never-fed 3-hour windows and a cancelled probe's $40 (TT-062).
  buckets = (bs.data || []).filter((b) => b.is_active !== false);
  const activeToolIds = Array.isArray(tl?.data)
    ? new Set(tl.data.filter((t) => t.is_active !== false).map((t) => t.id))
    : null;
  if (activeToolIds) buckets = buckets.filter((b) => !b.tool_id || activeToolIds.has(b.tool_id));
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
// Rust posts it (lib.rs `notify`) and the store remembers it
// (renewal_reviews.notified_at, migration 51), so a restart cannot re-fire.
// In-app only: a plain browser has no banner surface and would burn the
// one-shot mark on nothing.
//
// `notify` answers with what macOS did (TT-095): "posted" once macOS accepted
// the banner, "asking" while its one-time permission request is up, "denied"
// when notifications are off for Tokenburn, or a rejection when macOS refused
// the post or did not answer. Only "posted" is marked. "asking" and "denied"
// sent nothing, so the review stays unmarked and this tick stops (every row
// would get the same answer); after Allow the next tick posts it. A rejection
// is retried on the next tick. A binary from before TT-095 resolves null on a
// send it could not confirm, which is marked as it always was.
//
// The 15s tick can overlap a post still in flight, so each review id carries
// its session lifecycle:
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
let bannerDeniedWarned = false;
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
        const sent = await tauriInvokeStrict("notify", { title, body });
        if (sent === "asking" || sent === "denied") {
          bannerState.delete(id);
          if (sent === "denied" && !bannerDeniedWarned) {
            bannerDeniedWarned = true;
            console.warn("[notify] notifications are off for Tokenburn; due renewal banners wait until they are turned on");
          }
          return;
        }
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

async function connect() {
  const c = createStore(STORE_URL);
  sb = c;
  await load();
  if (poller) clearInterval(poller);
  poller = setInterval(() => load().catch(() => {}), 5000);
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

// ---- store unreachable: the store starts with the app, so this is it failing
// to start, not a setting to fill in. Retry is the only thing to offer.
function showUnreachable(msg = "") {
  $("#ov")?.remove();
  document.body.insertAdjacentHTML("beforeend", `
   <div class="overlay" id="ov"><div class="card">
     <h2>Can't reach the store</h2>
     <p>Tokenburn keeps its data in a store on this machine, at ${esc(STORE_URL)}. It didn't answer.</p>
     <button type="button" id="retry">Try again</button>
     <div class="msg">${esc(msg)}</div>
   </div></div>`);
  fitWindow(440); // the overlay is position:fixed — give it a real height
  $("#retry").addEventListener("click", start);
}
// The desktop shell boots the store alongside the popover, so the first
// attempt can beat it to the port. Retry briefly before saying so.
async function start() {
  $("#ov")?.remove();
  for (let i = 0; i < 20; i++) {
    try { await connect(); render(); return; }
    catch (err) {
      if (i === 19) { sb = null; showUnreachable(err?.message || String(err)); return; }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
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
  $("#openDashboard")?.addEventListener("click", () => {
    if (window.__TAURI__) tauriInvoke("open_dashboard");
    else window.open("/", "_blank", "noopener");
  });
  $("#enterKiosk")?.addEventListener("click", () => {
    if (window.__TAURI__) tauriInvoke("enter_kiosk");
    else location.search = "?kiosk=1";
  });
  $("#quitApp")?.addEventListener("click", () => tauriInvoke("quit_app"));
  $("#rows")?.addEventListener("click", onRowClick);
  $("#rows")?.addEventListener("pointerdown", () => { pointerHeld = true; }, true);
  // pointerup comes before click; the waiting redraw runs after the click.
  const releasePointer = () => {
    if (!pointerHeld) return;
    pointerHeld = false;
    if (renderWaiting) { renderWaiting = false; setTimeout(render, 0); }
  };
  window.addEventListener("pointerup", releasePointer, true);
  window.addEventListener("pointercancel", releasePointer, true);
  window.addEventListener("blur", releasePointer);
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
  start();
}
main();

export { fmtCountdown, nextResetSec, COLORS }; // convenience re-exports for the console
