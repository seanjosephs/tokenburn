// strip.js — menu-bar strip renderer for the desktop app.
//
// The macOS tray shows a RENDERED IMAGE strip (not text): per fresh work tool,
// left-to-right USE-FIRST (most room first, like the drop-down), [BRAND logo glyph] [opt "E"] [NN%] [state glyph]
// where the state glyph is ⚡ behind / ✓ on pace / ⚠ over pace or wasting / ✕ depleted.
// Each service logo wears its own brand color so tools stay distinguishable at a
// glance (Claude orange, Claude Enterprise white-in-orange with a small "E",
// Antigravity blue, ChatGPT white); the % and state glyph carry the pace color.
// Stale work tools ride at the end with the brand logo still BRIGHT; staleness
// reads ONLY from the DIMMED last-known % (when one exists) + a hollow ring.
// Wallet/limited pools are excluded (popover-only). The strip sits directly on
// the user's menu bar, so no background is ever painted (transparent canvas).
//
// Split pure from paint:
//   layoutStrip(rollups, opts)  — PURE geometry, node --test safe, no canvas.
//   drawStrip(ctx, layout, ...) — thin painter: walks layout.items, canvas 2D
//                                 calls only, zero decisions.
//   renderStripFrames(...)      async convenience: canvas + logo Images ->
//                               { rest, lit, flashing } PNG dataURLs. Only
//                               touches DOM when CALLED, so importing this
//                               module in node is safe.
//   renderStripPNG(...)         thin wrapper over renderStripFrames that
//                               returns the rest frame alone.
//
// Menu bar height is 22pt -> everything here is @2x: canvas 44px tall,
// variable width. The Rust tray consumes the PNG at 0.5 scale.
//
// Ordering is USE-FIRST (locked with Sean 2026-07-09): the roomiest dial rides
// on the left, mirroring the drop-down's orderRollups. See freshWorkTools below.
//
// Interruptions (owner 2026-09-12, Bible #46): exactly two alerts ride the
// strip and nothing else escalates. Overflow (a cap at 100% while the usd
// wallet draws) swaps that tool's logo for the Tokenburn mark, and the mark
// flashes: the popover lays out a `rest` frame and a `lit` frame and Rust
// alternates them, because macOS throttles a hidden webview's timers too hard
// for a 1 Hz flash to live here. A renewal review coming due pins a small
// Tokenburn badge inside the logo's bottom-right corner, the same in both
// frames, so it never flashes; it clears only once a decision is recorded.
// Alerts arrive as { [tool]: { overflow, renewal, overdue } } from the
// strip_alerts view; no alerts means the strip is exactly what it was.

import { COLORS, brandOf, rollupIsStale, displayToolName } from "./derive.js";
import { logoFor } from "../vendor/logos/manifest.mjs";
import { stripMetric, stripHidden } from "./menubar-lib.mjs";

// ---- geometry constants (all @2x pixels) ----
export const HEIGHT = 44;          // 22pt menu bar @2x
const PAD = 8;                     // outer left/right padding
const GAP_IN = 8;                  // gap between items within one tool group
const GAP_GROUP = 20;              // gap between tool groups
const LOGO = 36;                   // logo glyph box (enlarged)
const FONT = 32;                   // percent text size, matched to the 36px logo
const TAG_FONT = 24;               // small identity suffix (e.g. "E" for Claude Enterprise)
const TAG_W = 16;                  // width reserved for the 1-char identity tag
const TAG_GAP = 4;                 // tight gap between logo and its identity tag
const CHAR_W = 19;                 // mono advance width at FONT (~0.6em)
const RING_D = 12;                 // hollow stale ring diameter
const GLYPH_W = 34;                // state-glyph advance (⚡/✓/⚠/✕), matched to FONT
const DEFAULT_MAX_WIDTH = 560;     // ~2x 280pt of menu bar real estate

const STRIP_INK = "#FFFFFF";       // fallback ink for white-baked marks
const STALE_PCT_ALPHA = 0.45;      // last-known % dims when the data is stale
const STALE_RING_ALPHA = 0.6;
const BADGE = 14;                  // renewal badge box, pinned inside the logo's bottom-right corner
const OVERFLOW_REST_ALPHA = 0.25;  // the overflow mark in the rest frame; the lit frame paints it at 1

const enterpriseTagFor = (tool) => (tool === "Claude Enterprise" ? "E" : null);

// The Tokenburn mark rides the strip in three roles: as the logo swap while a
// tool overflows and as the renewal badge (owner 2026-09-12), and alone when
// there is nothing else to show, so the menu bar item never vanishes. Its image key is
// namespaced so no tool name can ever collide with it in the loader's map.
export const TOKENBURN_MARK = "tokenburn";
export const markKey = (mark) => `mark:${mark}`;
const MARK_FILES = new Map([
  [markKey(TOKENBURN_MARK), "./vendor/brand/tokenburn-mark-white.png"],
]);

// The set of statuses that count as a "work tool" (a rate-limited dial). Used
// only to pick work tools out of the rollups; ordering is use-first, below.
const WORK_RANK = { critical: 0, conserve: 1, usable: 2, ready: 3 };

const isStale = rollupIsStale; // shared predicate — popover/strip must agree

// Pools (wallet/limited) never appear in the bar, fresh OR stale — their
// detail lives popover-only. Everything else is a work tool.
const isPool = (r) => r?.status === "wallet" || r?.status === "limited";

// Fresh work tools, USE-FIRST (locked with Sean 2026-07-09) — same convention as
// the drop-down's orderRollups: the dial with the most room to spend rides on
// the LEFT, most headroom first. The sort tracks the % the strip actually paints
// (stripMetric's shown window, default 5-hour), so left-to-right order matches
// what's on screen. Ties break alphabetically. This replaces the old
// most-constrained-first "what's about to bite" order. (Stale tools still ride
// at the end via staleTools(); pools stay popover-only.)
function freshWorkTools(rollups, settings = {}) {
  return (rollups || [])
    .filter((r) => r && !isStale(r) && WORK_RANK[r.status] != null)
    .map((r) => ({ ...r, tool: displayToolName(r.tool) }))
    .sort((a, b) =>
      ((stripMetric(b, settings).pct ?? -1) - (stripMetric(a, settings).pct ?? -1))
      || String(a.tool).localeCompare(String(b.tool)));
}

// Stale WORK tools ride at the end, dimmed — never hidden (until the +N ladder).
function staleTools(rollups) {
  return (rollups || []).filter((r) => r && isStale(r) && !isPool(r))
    .map((r) => ({ ...r, tool: displayToolName(r.tool) }));
}

const monogram = (tool) =>
  String(tool || "?").split(" ")[0].slice(0, 2).toUpperCase() || "?";

// Alerts arrive keyed by tools.name (the strip_alerts view) while rollups are
// folded through displayToolName before layout, so fold the keys the same way
// and OR the flags when two names land on one display name (Codex + ChatGPT).
const NO_ALERT = Object.freeze({ overflow: false, renewal: false, overdue: false });
function normalizeAlerts(alerts) {
  const out = new Map();
  for (const [tool, a] of Object.entries(alerts || {})) {
    if (!a) continue;
    const key = displayToolName(tool);
    const cur = out.get(key) || NO_ALERT;
    out.set(key, {
      overflow: cur.overflow || !!a.overflow,
      renewal: cur.renewal || !!a.renewal,
      overdue: cur.overdue || !!a.overdue,
    });
  }
  return out;
}

// One concrete layout attempt. Decisions (what to show) are made by the
// caller's degradation ladder; this just places boxes.
//   showPct      — include the NN% text item per fresh tool
//   showStalePct — include the DIMMED last-known NN% per stale tool
//   staleMode    — 'full' (bright logo [+ dimmed %] + ring) | 'ring' | 'none'
//   plusN        the '+N' text of the overflow collapse (the caller trims `fresh` itself)
//   env.alerts   normalised alert map (display name -> flags); env.phase 'rest' | 'lit'
function build(fresh, stale, { showPct, showStalePct = false, staleMode, plusN = 0 }, settings = {}, { alerts = new Map(), phase = "rest" } = {}) {
  const items = [];
  let x = PAD;
  let groups = 0;
  const gap = () => { if (groups++) x += GAP_GROUP; };
  const mid = (h) => Math.round((HEIGHT - h) / 2);
  const alertFor = (tool) => alerts.get(tool) || NO_ALERT;

  // The renewal badge: the Tokenburn mark at 14px in COLORS.heat, the brand
  // orange (owner 2026-09-13: the mark wears its own colour on every surface,
  // so it never reads as a pace state), opacity 1 in both frames so it never
  // flashes (owner 2026-09-12). Carries no width of its own when pinned to a
  // logo; standalone placement advances x below.
  const badge = (bx, by, tool, a) => ({ kind: "badge", x: bx, y: by, w: BADGE, h: BADGE,
    tool, mark: TOKENBURN_MARK, color: COLORS.heat, opacity: 1, overdue: !!a.overdue });

  // One logo box with the two alerts applied. Normal logos keep their own brand
  // color (and Claude Enterprise adds a small "E" right beside its mark).
  // Overflow swaps the vendored logo for the Tokenburn mark, tinted the state
  // color, dim in the rest frame and full in the lit frame so Rust's alternation
  // reads as a flash while the % and glyph stay put. Renewal pins the orange
  // badge inside the logo's bottom-right corner.
  const logo = (r, overflowTintColor) => {
    const a = alertFor(r.tool);
    const it = {
      kind: "logo", x, y: mid(LOGO), w: LOGO, h: LOGO,
      tool: r.tool,
      color: a.overflow ? overflowTintColor : brandOf(r.tool),
      value: monogram(r.tool),
      opacity: 1,
    };
    if (a.overflow) {
      it.mark = TOKENBURN_MARK;
      it.opacity = phase === "lit" ? 1 : OVERFLOW_REST_ALPHA;
    }
    items.push(it);
    if (a.renewal) items.push(badge(it.x + LOGO - BADGE, it.y + LOGO - BADGE, r.tool, a));
    const tag = !a.overflow ? enterpriseTagFor(r.tool) : null;
    if (tag) {
      x += LOGO + TAG_GAP;
      items.push({
        kind: "tag", x, y: mid(TAG_FONT), w: TAG_W, h: TAG_FONT,
        tool: r.tool, value: tag, color: "#F4F4F5", opacity: 1,
      });
      x += TAG_W + GAP_IN;
    } else {
      x += LOGO + GAP_IN;
    }
  };

  for (const r of fresh) {
    gap();
    // per-tool setting: which window drives the % and state glyph (default 5-hour)
    const m = stripMetric(r, settings);
    // Product logos keep their own brand colors; overflowTintColor is used only
    // when an overflow alert swaps the logo for the white Tokenburn mark.
    logo(r, m.color);

    const pct = showPct && m.pct != null ? `${m.pct}%` : null;
    if (pct) {
      const w = pct.length * CHAR_W;
      items.push({ kind: "text", x, y: mid(FONT), w, h: FONT,
        tool: r.tool, value: pct, color: m.color, opacity: 1 });
      x += w + GAP_IN;
    }

    // The state GLYPH replaces the old status dot + separate ⚡ bolt (owner
    // 2026-07-09): canonical pace glyph, colored to match.
    if (m.glyph) {
      items.push({ kind: "glyph", x, y: mid(FONT), w: GLYPH_W, h: FONT,
        tool: r.tool, value: m.glyph, color: m.color, opacity: 1 });
      x += GLYPH_W;
    }
  }

  if (staleMode !== "none") {
    for (const r of stale) {
      gap();
      if (staleMode === "full") {
        // Logo stays BRIGHT — identity is always visible; staleness reads
        // ONLY from the dimmed last-known % (when one exists) + hollow ring.
        logo(r, STRIP_INK);

        // same per-tool window setting as fresh tools (default 5-hour) — the
        // dimmed last-known % must agree with what the fresh readout showed
        const m = stripMetric(r, settings);
        const pct = showStalePct && m.pct != null ? `${m.pct}%` : null;
        if (pct) {
          const w = pct.length * CHAR_W;
          items.push({ kind: "text", x, y: mid(FONT), w, h: FONT,
            tool: r.tool, value: pct, color: COLORS.ink, opacity: STALE_PCT_ALPHA });
          x += w + GAP_IN;
        }
      }
      items.push({ kind: "ring", x, y: mid(RING_D), w: RING_D, h: RING_D,
        tool: r.tool, color: COLORS.stale, opacity: STALE_RING_ALPHA });
      x += RING_D;
    }
  }

  if (plusN > 0) {
    gap();
    const value = `+${plusN}`;
    const w = value.length * CHAR_W;
    items.push({ kind: "text", x, y: mid(FONT), w, h: FONT,
      tool: null, value, color: COLORS.stale, opacity: 1 });
    x += w;
  }

  // Alerts for tools that got no logo in this build: hidden by settings, a pool
  // (popover-only), absent from the rollups, or dropped by the ladder. They
  // ride at the end as standalone marks, one per tool, so a display preference
  // can never hide a review that is due (owner 2026-09-12) or an overflow
  // (TT-086, Sean 2026-09-19). A loose overflow is the same flashing Tokenburn
  // mark a drawn logo would have become, in the over-pace purple since there is
  // no metric to take a state colour from; a renewal on the same tool pins its
  // badge inside that mark's corner, exactly as it would on a logo.
  const drawn = new Set(items.filter((i) => i.kind === "logo").map((i) => i.tool));
  const byName = (a, b) => String(a).localeCompare(String(b));
  const looseOverflow = [...alerts].filter(([tool, a]) => a.overflow && !drawn.has(tool))
    .map(([tool]) => tool).sort(byName);
  if (looseOverflow.length) {
    gap();
    looseOverflow.forEach((tool, i) => {
      if (i) x += GAP_IN;
      const a = alertFor(tool);
      const it = { kind: "logo", x, y: mid(LOGO), w: LOGO, h: LOGO, tool,
        color: COLORS.conserve, value: monogram(tool), mark: TOKENBURN_MARK,
        opacity: phase === "lit" ? 1 : OVERFLOW_REST_ALPHA };
      items.push(it);
      if (a.renewal) items.push(badge(it.x + LOGO - BADGE, it.y + LOGO - BADGE, tool, a));
      x += LOGO;
    });
  }
  const marked = new Set(looseOverflow);
  const loose = [...alerts].filter(([tool, a]) => a.renewal && !drawn.has(tool) && !marked.has(tool))
    .map(([tool]) => tool).sort(byName);
  if (loose.length) {
    gap();
    loose.forEach((tool, i) => {
      if (i) x += GAP_IN;
      items.push(badge(x, mid(BADGE), tool, alertFor(tool)));
      x += BADGE;
    });
  }

  const width = items.length ? x + PAD : 0;
  // flashing reflects what is DRAWN, so Rust is never told to alternate two
  // identical frames: a pinned logo's swap or a standalone overflow mark.
  const flashing = items.some((i) => i.kind === "logo" && i.mark != null);
  return { width, height: HEIGHT, items, flashing };
}

/**
 * PURE layout: resolve the full strip geometry with no canvas access.
 * @param rollups  output of derive.groupByTool()
 * @param opts.maxWidth  max strip width in @2x px (default 560 ≈ 280pt)
 * @param opts.settings  menu-bar prefs (per-tool window, hidden tools)
 * @param opts.alerts    { [tool]: { overflow, renewal, overdue } } from the
 *                       strip_alerts view; absent or empty means today's strip
 * @param opts.phase     'rest' (default) | 'lit': which flash frame to lay out.
 *                       Only the overflow mark's opacity differs between the
 *                       two, so the width is identical by construction.
 * @returns {{ width, height, flashing,
 *            items: Array<{kind:'logo'|'badge'|'text'|'glyph'|'ring'|'mark',
 *            x, y, w, h, tool, value?, mark?, color, opacity}> }}
 *          flashing: true when a drawn logo carries the overflow mark, i.e.
 *          the two frames actually differ and Rust should alternate them.
 *
 * With nothing to show (no tools yet, only pools, or every tool hidden) the
 * strip is the Tokenburn mark alone, never empty: the strip IS the menu bar
 * item, and an empty image left nothing to click to open the popover.
 *
 * Degradation ladder when the strip is wider than maxWidth:
 *   1. drop the STALE tools' dimmed last-known % first
 *   2. drop all NN% text items
 *   3. collapse stale tools to hollow rings only (logos dropped)
 *   4. keep the N roomiest (use-first) fresh tools + a '+N' text item
 *      (N chosen as the largest that fits; +N counts every hidden tool).
 *      An overflowing tool is never one of the cut: its mark is the
 *      interruption, so the next roomiest tool goes instead (owner 2026-09-12).
 *   Renewal badges never drop: one whose logo is gone rides standalone at
 *   the end of whatever the ladder kept.
 */
function idleLayout() {
  const y = Math.round((HEIGHT - LOGO) / 2);
  return { width: PAD * 2 + LOGO, height: HEIGHT, flashing: false,
    items: [{ kind: "mark", x: PAD, y, w: LOGO, h: LOGO, mark: TOKENBURN_MARK, color: STRIP_INK, opacity: 1 }] };
}

export function layoutStrip(rollups, opts = {}) {
  const maxWidth = opts.maxWidth ?? DEFAULT_MAX_WIDTH;
  const settings = opts.settings || {};
  const env = { alerts: normalizeAlerts(opts.alerts), phase: opts.phase === "lit" ? "lit" : "rest" };
  const shown = (rollups || []).filter((r) => r && !stripHidden(r.tool, settings));
  const fresh = freshWorkTools(shown, settings);
  const stale = staleTools(shown);
  // a due review or an overflow on a hidden tool still earns a marks-only strip
  const anyAlert = [...env.alerts.values()].some((a) => a.renewal || a.overflow);
  if (!fresh.length && !stale.length && !anyAlert) return idleLayout();

  const ladder = [
    { showPct: true, showStalePct: true, staleMode: "full" },
    { showPct: true, showStalePct: false, staleMode: "full" },
    { showPct: false, showStalePct: false, staleMode: "full" },
    { showPct: false, showStalePct: false, staleMode: "ring" },
  ];
  for (const step of ladder) {
    const l = build(fresh, stale, step, settings, env);
    if (l.width <= maxWidth) return l;
  }
  // overflow collapse: largest N of the roomiest (use-first) fresh tools that
  // fits. An overflowing tool is never among the cut: its flashing mark IS the
  // interruption (owner 2026-09-12, Bible #46), and a cap at 100% sits last in
  // use-first order, exactly where the cut lands, so it is pinned and the next
  // roomiest tool goes instead. `kept` filters `fresh`, so order holds.
  const pinned = new Set(fresh.filter((r) => env.alerts.get(r.tool)?.overflow));
  let last = null;
  for (let n = fresh.length; n >= Math.max(1, pinned.size); n--) {
    let room = n - pinned.size; // slots left for the unpinned, roomiest first
    const kept = fresh.filter((r) => pinned.has(r) || room-- > 0);
    const hidden = (fresh.length - kept.length) + stale.length;
    last = build(kept, stale, { showPct: false, staleMode: "none", plusN: hidden }, settings, env);
    if (last.width <= maxWidth) return last;
  }
  return last; // even the pinned tools overflow: show them anyway, tray clips
}

// The image a layout item paints with: a namespaced mark key for the Tokenburn
// mark (overflow swap or badge), the tool name for a vendored logo, null for
// items that draw no image.
export function imageKey(it) {
  if (it.kind === "badge" || it.kind === "mark") return markKey(it.mark);
  if (it.kind === "logo") return it.mark ? markKey(it.mark) : it.tool;
  return null;
}

// Tint a white-baked image on a scratch canvas and hand back the sprite. The
// logo path tints in place with source-atop, which recolours everything already
// under its rect; a badge sits ON TOP of a logo, so it is tinted off to the
// side and composited as a finished sprite with the logo's pixels untouched.
function tintedSprite(ctx, img, w, h, color) {
  const doc = ctx.canvas?.ownerDocument;
  const off = doc ? doc.createElement("canvas") : new OffscreenCanvas(w, h);
  off.width = w; off.height = h;
  const o = off.getContext("2d");
  o.drawImage(img, 0, 0, w, h);
  o.globalCompositeOperation = "source-atop";
  o.fillStyle = color;
  o.fillRect(0, 0, w, h);
  return off;
}

/**
 * Thin painter — walks layout.items, canvas 2D calls only. No decisions.
 * @param ctx  CanvasRenderingContext2D (canvas sized layout.width x layout.height)
 * @param layout  from layoutStrip()
 * @param logoImages  { [imageKey(item)]: Image }, tools and marks alike. A
 *                    missing logo falls back to the monogram the layout item
 *                    already carries; a missing badge image falls back to a
 *                    solid dot in the badge colour.
 */
export function drawStrip(ctx, layout, { logoImages = {} } = {}) {
  const mono = `"JetBrains Mono", ui-monospace, monospace`;
  for (const it of layout.items) {
    ctx.save();
    ctx.globalAlpha = it.opacity ?? 1;
    if (it.kind === "logo") {
      const img = logoImages[imageKey(it)];
      if (img) {
        if (it.mark) {
          // Overflow swap: tint the white-baked Tokenburn mark to the state color.
          ctx.beginPath();
          ctx.rect(it.x, it.y, it.w, it.h);
          ctx.clip();
          ctx.drawImage(img, it.x, it.y, it.w, it.h);
          ctx.globalCompositeOperation = "source-atop";
          ctx.fillStyle = it.color;
          ctx.fillRect(it.x, it.y, it.w, it.h);
        } else {
          // Normal service logo: paint native brand colors untouched.
          ctx.drawImage(img, it.x, it.y, it.w, it.h);
        }
      } else {
        // Monogram fallback in the tool's brand color on transparent background.
        ctx.fillStyle = it.color;
        ctx.font = `700 ${Math.round(it.h * 0.5)}px ${mono}`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(it.value, it.x + it.w / 2, it.y + it.h / 2 + 1);
      }
    } else if (it.kind === "tag") {
      ctx.fillStyle = it.color;
      ctx.font = `800 ${it.h}px ${mono}`;
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(it.value, it.x, it.y + it.h / 2 + 1);
    } else if (it.kind === "text" || it.kind === "glyph") {
      ctx.fillStyle = it.color;
      ctx.font = `${it.h}px ${mono}`;
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(it.value, it.x, it.y + it.h / 2);
    } else if (it.kind === "ring") {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(it.x + it.w / 2, it.y + it.h / 2, it.w / 2 - 1, 0, Math.PI * 2);
      ctx.stroke();
    } else if (it.kind === "badge" || it.kind === "mark") {
      const img = logoImages[imageKey(it)];
      if (img) {
        ctx.drawImage(tintedSprite(ctx, img, it.w, it.h, it.color), it.x, it.y);
      } else {
        // no mark image: a solid dot in the badge colour still says a review is due
        ctx.fillStyle = it.color;
        ctx.beginPath();
        ctx.arc(it.x + it.w / 2, it.y + it.h / 2, it.w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

// Vendored logo path for a tool (same-origin; never fetched from the web).
// Uses the colored LOGOS variants so each service keeps its own brand color
// in the menu bar; the % and status symbol carry the pace state color.
export function logoURL(key) {
  const mark = MARK_FILES.get(key);
  if (mark) return mark;
  const file = logoFor(key);
  return file ? `./vendor/logos/${file}` : null;
}

// Default loader: fetch the vendored image (SVG or PNG), hand it to an Image via
// a blob URL (avoids SVG-in-<img> cross-origin taint; the file is same-origin
// anyway). Keys are tool names or markKey() values. Resolves null when the file
// is missing so the painter's fallback (monogram, or a dot for a badge) runs.
export function makeVendorLogoLoader(doc) {
  return async function loadLogo(key) {
    try {
      const src = logoURL(key);
      if (!src) return null;
      const res = await fetch(src);
      if (!res.ok) return null;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      try {
        return await new Promise((resolve, reject) => {
          const img = doc.createElement("img");
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = url;
        });
      } finally {
        // revoke after decode settles; drawImage keeps the decoded bitmap
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch {
      return null;
    }
  };
}

// Fetch every image a set of layout items needs, once per key. A failed load
// leaves the key absent so the painter's fallback runs for that item.
async function loadImages(loader, items) {
  const keys = [...new Set(items.map(imageKey).filter(Boolean))];
  const logoImages = {};
  await Promise.all(keys.map(async (k) => {
    try { logoImages[k] = (await loader(k)) || undefined; } catch { /* painter fallback */ }
  }));
  return logoImages;
}

// One frame: a canvas sized to the layout, painted, encoded. Transparent
// background on purpose: the strip sits directly on the user's menu bar.
function paintFrame(document, layout, logoImages) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, layout.width);
  canvas.height = layout.height;
  drawStrip(canvas.getContext("2d"), layout, { logoImages });
  return canvas.toDataURL("image/png");
}

/**
 * Async convenience: layout + paint -> the two tray frames as PNG dataURLs.
 * Rust alternates them while `flashing` is true (owner 2026-09-12); only the
 * overflow mark's opacity differs between frames, so the width never jumps.
 * @param document  the popover webview's document (never touched at import time)
 * @param rollups   output of derive.groupByTool()
 * @param logoLoader  async (imageKey) => Image|null; defaults to the vendored loader
 * @param opts  forwarded to layoutStrip (e.g. { maxWidth, settings, alerts })
 * @returns {{ rest: string, lit: string, flashing: boolean }}
 */
export async function renderStripFrames(document, rollups, logoLoader, opts = {}) {
  const rest = layoutStrip(rollups, { ...opts, phase: "rest" });
  const lit = layoutStrip(rollups, { ...opts, phase: "lit" });
  const loader = logoLoader || makeVendorLogoLoader(document);
  const logoImages = await loadImages(loader, [...rest.items, ...lit.items]);
  const restPNG = paintFrame(document, rest, logoImages);
  // nothing flashes: both frames are the same picture, so paint it once
  const litPNG = rest.flashing ? paintFrame(document, lit, logoImages) : restPNG;
  return { rest: restPNG, lit: litPNG, flashing: rest.flashing };
}

// One image for callers that still want a single tray icon (the set_tray_image
// fallback path for an older app binary): the rest frame.
export async function renderStripPNG(document, rollups, logoLoader, opts = {}) {
  return (await renderStripFrames(document, rollups, logoLoader, opts)).rest;
}
