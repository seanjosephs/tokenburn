// compact-lib.mjs — pure helpers for the popover panel (dashboard/compact.html).
// No DOM, no store client, no imports beyond derive's dictionaries — node --test safe.
// compact.js does the wiring; everything decision-shaped lives here so it's testable.

import { COLORS, brandOf, rollupIsStale, hintFor, headroom, staleAction,
         refreshUrlFor, cardVerdict, paceState, pushIt, headroomVerdict, STATE_META,
         HELPER_ONLY_VIAS } from "./derive.js";

// hintFor moved to derive.js (the main table's ACTION column shares it);
// re-exported so compact.js and existing tests keep their import path.
export { hintFor };

// ---- tray mode (footer <select>, read later by the Rust tray) ----
export const TRAY_KEY = "tokentool.tray";
export const TRAY_MODES = ["icons", "percent", "constrained", "icon-only"];
export function validTrayMode(v) {
  return TRAY_MODES.includes(v) ? v : "icons";
}

// ---- popover pin + launch auto-wake flags ----
// localStorage keys keep the tokentool.* prefix (renaming would wipe settings).
// Both parse with flagOn: '1' = on, anything else (incl. absent) = off.
export const PINNED_KEY = "tokentool.pinned";
export const AUTOWAKE_KEY = "tokentool.autowake";
export const flagOn = (v) => v === "1";

// Pin button hover text — states the gesture it OFFERS, not the current state.
export function pinTitle(pinned) {
  return pinned
    ? "unpin: hide when clicking away"
    : "pin: keep this panel open";
}

// ---- launch auto-wake (opt-in, default off) ----
// The visit URLs worth opening on app launch: stale WORK dials (pools never
// wake) whose stale remedy is a page visit (web-fed; local-file-fed tools like
// Codex re-feed from the helper, not a website). Deduped, order preserved.
export function wakeTargets(rollups) {
  const urls = [];
  for (const r of rollups || []) {
    if (r.status === "wallet" || r.status === "limited") continue;
    if (!rollupIsStale(r)) continue;
    const url = staleAction(r).url;
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

function localFileFed(r) {
  const vias = (r?.buckets || []).map((b) => b.via).filter(Boolean);
  return vias.length > 0 && vias.every((v) => HELPER_ONLY_VIAS.includes(v));
}

function faceMeta(state) {
  return state ? STATE_META[state] : null;
}

function rollupFaceMeta(r) {
  const verdictMeta = faceMeta(cardVerdict(r)?.state);
  if (verdictMeta) return verdictMeta;
  if (r?.push) return STATE_META.burn;
  if (r?.status === "ready" || r?.status === "usable") return STATE_META.ready;
  if (r?.status === "conserve") return STATE_META.conserve;
  if (r?.status === "critical") return STATE_META.critical;
  if (rollupIsStale(r)) return STATE_META.stale;
  return null;
}

// Manual refresh is broader than launch autowake: click refresh means "refresh
// everything this app knows how to refresh from a page visit." Helper-fed dials
// are handled by run_helper, not a web page.
export function refreshTargets(rollups) {
  const urls = [];
  for (const r of rollups || []) {
    if (!r || r.status === "wallet" || r.status === "limited") continue;
    if (localFileFed(r)) continue;
    const url = refreshUrlFor(r.tool);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

// ---- time formatting ----
// Popover countdown: coarse at distance, seconds when it's close enough to watch.
export function fmtCountdown(sec) {
  if (sec == null) return "—";
  if (sec <= 0) return "now";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600),
        m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

// "updated Xh ago" for stale rows; null iso -> null (caller says "no readings yet").
export function agoText(iso, nowMs) {
  if (!iso) return null;
  const sec = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (sec < 60) return "just now";
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// "refreshes Jul 28" for monthly credit pools.
export function refreshDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric" });
}

// Soonest upcoming reset for one rollup, live against the wall clock
// (rollup.nextResetSeconds is frozen at query time; reset_at lets us tick).
export function nextResetSec(rollup, nowMs) {
  const secs = (rollup.buckets || [])
    .filter((b) => b.reset_kind !== "none" && b.reset_at)
    .map((b) => Math.round((new Date(b.reset_at).getTime() - nowMs) / 1000))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  return secs.length ? secs[0] : null;
}

// ---- ordering: USE-FIRST (locked with Sean 2026-07-09) ----
// The tray/drop-down auto-sorts so the dial you should reach for is on top:
// most headroom (least constrained) first. Free rate-limit dials rank above
// paid pools; stale / no-reading sink to the bottom (you can't spend against a
// dial you can't read). This replaces the old most-constrained-first "what's
// about to bite me" convention. The desktop keeps its manual drag order.
const isPoolRollup = (r) => r.status === "wallet" || r.status === "limited";

// Headroom the row actually SHOWS: for a rate cap that's its 5-hour (primary)
// window; for a pool it's the effective balance. Sort keys off this so order
// tracks what's on screen.
function displayHeadroom(r) {
  if (isPoolRollup(r)) return r.effective;
  const pw = primaryWindow(r);
  const hr = pw ? headroom(pw) : null;
  return hr != null ? hr : r.effective;
}

export function orderRollups(rollups) {
  // Locked with Sean 2026-07-09: hourly/rate CAPS on top, credit POOLS at the
  // bottom — a category split, not pure headroom (a 94% pool still sits below
  // the caps). Within each band: live readings first by headroom DESC (most
  // room = use-first), then stale / no-reading alphabetically.
  const dead = (r) => rollupIsStale(r) || displayHeadroom(r) == null;
  return [...(rollups || [])].sort((a, b) =>
    (isPoolRollup(a) ? 1 : 0) - (isPoolRollup(b) ? 1 : 0)   // caps band before pools band
    || (dead(a) ? 1 : 0) - (dead(b) ? 1 : 0)                // live before dead within band
    || ((displayHeadroom(b) ?? -1) - (displayHeadroom(a) ?? -1)) // headroom DESC
    || String(a.tool).localeCompare(String(b.tool)));
}

// ---- row text pieces ----
export function creditsText(b) {
  if (!b || b.remaining == null) return "no reading";
  const v = +b.remaining;
  if (b.unit === "usd") return `$${v.toFixed(2)}`;
  const n = Number.isInteger(v) ? v : Math.round(v);
  return `${n} ${b.unit || "credits"}`;
}

export function monogram(tool) {
  return String(tool || "?").split(" ")[0].slice(0, 2).toUpperCase();
}

// The bucket a fresh tool's sublabel talks about: the binding quota.
function bottleneckBucket(r) {
  if (r.bottleneck != null) {
    const hit = (r.buckets || []).find((b) => b.label === r.bottleneck);
    if (hit) return hit;
  }
  return (r.buckets || [])[0] || null;
}

// A "monthly credit pool" = counted credits on a window too long to watch tick.
const CREDIT_POOL_MIN_SEC = 48 * 3600;

// ---- startup / self-healing freshness ----
// "If it doesn't have information when you start it, it immediately forces
// the pull" (owner). The local helper is cheap to run, covers the helper-fed
// dials (Codex + Claude fallback), and is rate-limited so a genuinely quiet
// tool doesn't spawn a process on every glance. Shared via localStorage
// between the main window and popover (same origin).
export const HELPER_KICK_KEY = "tokentool.lastHelperKick";
export const KICK_MIN_INTERVAL_MS = 120_000;
export function shouldKickHelper(rollups, lastKickMs, nowMs) {
  if (lastKickMs != null && nowMs - lastKickMs < KICK_MIN_INTERVAL_MS) return false;
  return (rollups || []).some((r) =>
    rollupIsStale(r) && r.status !== "wallet" && r.status !== "limited");
}

// ---- window cycling (owner: "if I click on Claude Code it should be weekly
// cap, and then if I click it again, it should switch over to the 5-hour cap") ----
// The resetting windows of a rollup, binding (bottleneck) first, then by
// soonest reset. Tools with one window (or pools) return <=1 — not clickable.
export function windowsOf(r) {
  const resetting = (r?.buckets || []).filter((b) => b.reset_kind !== "none");
  const soonness = (b) => (b.reset_at ? new Date(b.reset_at).getTime() : Infinity);
  const sorted = [...resetting].sort((a, b) => soonness(a) - soonness(b));
  if (r?.bottleneck) {
    const i = sorted.findIndex((b) => b.label === r.bottleneck);
    if (i > 0) sorted.unshift(sorted.splice(i, 1)[0]);
  }
  return sorted;
}

// The window a cap row LEADS with by default (Sean 2026-07-09: "default to
// 5-hour caps") — the 5-hour cap is the immediate burn signal; cycling reveals
// the weekly/other windows. Falls back to the soonest-resetting window.
export function primaryWindow(r) {
  const wins = windowsOf(r);
  return wins.find((b) => /5[\s-]?hour|hourly/i.test(b.label || "")) || wins[0] || null;
}

// The label to show after clicking a row currently showing `current`.
// Cycles through windowsOf order, wrapping; null when there's nothing to cycle.
export function nextWindowLabel(r, current) {
  const wins = windowsOf(r);
  if (wins.length < 2) return null;
  const i = wins.findIndex((b) => b.label === current);
  return wins[(i + 1) % wins.length].label;
}

// ---- the row model: everything the DOM needs, computed once per rollup ----
// { tool, pct, status, color, brand, push, dim, hollow, line1, line2, sub, hint, live }
// Rows are icon-identified (full-color brand mark, no name text — owner's call):
// line1 = what binds ("weekly cap" / credits / "stale · 1h ago"),
// line2 = when it moves ("resets 1h 14m" / "refreshes Jul 28" / the visit hint).
// sub = line1 · line2 (kept for compatibility). live=true -> line2 ticks per second.
export function rowModel(r, nowMs, opts = {}) {
  // Click-to-cycle: when a specific window is selected, the row's %, lines,
  // and marker all describe THAT window (windows/windowIdx feed the "1/2").
  const wins = windowsOf(r);
  const isPoolOrStale = rollupIsStale(r) || r.status === "wallet" || r.status === "limited";
  const selected = !isPoolOrStale && opts.windowLabel
    ? wins.find((b) => b.label === opts.windowLabel) || null
    : null;
  // Default the shown window to the 5-hour cap ALWAYS (Sean 2026-07-09) — even
  // when it has no current reading. An idle 5-hour renders as "no reading" and
  // the icon becomes a shortcut to reset it (handleIconClick opens .visit), so
  // the number never silently comes from a different window. Cycling picks
  // others. The row's %, state, and label always describe THIS window so they
  // can't disagree (a maxed window reads redline, never a contradictory "0% ⚡").
  const pw = !isPoolOrStale ? primaryWindow(r) : null;
  const shown = selected || pw;
  const winIdx = shown ? wins.indexOf(shown) : 0;
  // The shown window has NO metric at all (idle 5-hour): show "—", neutral
  // state. A credit window (remaining but no %) still has a reading, so it is
  // NOT treated as idle.
  const noReading = !isPoolOrStale && shown != null
    && headroom(shown) == null && shown.remaining == null;

  const pct = shown
    ? (headroom(shown) != null ? Math.round(headroom(shown)) : null)
    : (r.effective != null ? Math.round(r.effective) : null);
  const shownBucket = shown;
  const rowState = rollupIsStale(r)
    ? "stale"
    : isPoolOrStale
      ? (r.effective != null ? headroomVerdict(r.effective) : null)
      : noReading
        ? "stale"
        : paceState(shownBucket)?.state
          || (pct != null ? headroomVerdict(pct) : null);
  const rowMeta = rowState
    ? STATE_META[rowState]
    : rollupIsStale(r)
    ? STATE_META.stale
    : rollupFaceMeta(r);
  const base = {
    tool: r.tool,
    pct,
    status: r.status,
    color: rowMeta?.color || COLORS[r.status] || COLORS.ink,
    pctColor: rowMeta?.color || COLORS[r.status] || COLORS.ink,
    stateLabel: rowMeta?.label || null,
    glyph: rowMeta?.glyph || "",
    brand: brandOf(r.tool),
    push: rowState === "behind", // aligns with the shown window's blue BURN state, not the tool-level push flag
    dim: rollupIsStale(r),
    hollow: rollupIsStale(r),
    hint: null,
    live: false,
    windows: isPoolOrStale ? 0 : wins.length,
    windowIdx: winIdx,
    windowLabel: shown ? shown.label : (wins[0]?.label ?? null),
  };
  const lines = (line1, line2, extra = {}) => ({
    ...base, line1, line2,
    sub: line2 ? `${line1} · ${line2}` : line1,
    ...extra,
  });

  if (rollupIsStale(r) && r.status !== "wallet" && r.status !== "limited") {
    const ago = agoText(r.lastMeasuredAt, nowMs);
    // shared remedy (derive.staleAction): web-fed -> clickable site visit
    // (extension captures on view); local-file-fed (Codex) -> point at refresh.
    const sa = staleAction(r);
    return lines(ago ? `stale · ${ago}` : "stale · no readings yet",
                 sa.text,
                 { hint: sa.text, live: true, visit: sa.url });
  }
  if (r.status === "wallet" || r.status === "limited") {
    const b = (r.buckets || []).find((x) => x.remaining != null) || bottleneckBucket(r);
    return lines(creditsText(b), null);
  }

  // fresh resetting tool — the shown window is the selected one (click-cycled)
  // or the 5-hour primary window by default
  const bb = shown || bottleneckBucket(r);
  const winSec = bb?.reset_at
    ? Math.max(0, Math.round((new Date(bb.reset_at).getTime() - nowMs) / 1000))
    : nextResetSec(r, nowMs);
  if (bb && bb.unit === "credits" && bb.remaining != null
      && winSec != null && winSec > CREDIT_POOL_MIN_SEC) {
    return lines(creditsText(bb), `refreshes ${refreshDate(bb.reset_at)}`);
  }
  const label = String(bb?.label || r.bottleneck || "quota").toLowerCase();
  // The 5-hour default has no current reading (idle between sessions): keep it
  // on screen as "no reading", and hand the icon the page/helper that re-feeds
  // it so a click resets it (Sean 2026-07-09). Never borrow a sibling window's %.
  if (noReading) {
    const sa = staleAction(r);
    return lines(label, sa?.url ? sa.text : "no reading. Click to refresh",
                 { hint: sa?.text || null, visit: sa?.url || null });
  }
  return lines(label, `resets ${fmtCountdown(winSec)}`, { live: true });
}

export function rowModels(rollups, nowMs, optsFor) {
  return orderRollups(rollups).map((r) => ({
    r,
    m: rowModel(r, nowMs, typeof optsFor === "function" ? optsFor(r) || {} : {}),
  }));
}

// ---- Unified extension-style drop-down row model (4-state pace parity) ----
export const DROPDOWN_PACE_COLORS = {
  on_pace: "#22C55E",
  burn: "#00E5FF",
  over_pace: "#C084FC",
  use_it_or_lose_it: "#FC8000",
  empty: "#EF4444",
  stale: "#6B7280",
};

export function fmtDropdownBalance(value, unit = "credits") {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (unit === "usd") return `$${n.toFixed(2).replace(/\.00$/, "")}`;
  return `${Math.round(n).toLocaleString("en-US")} ${unit || "credits"}`;
}

function shortWinLabel(label) {
  const s = String(label || "quota").trim().toLowerCase();
  if (/5[\s-]?hour|current session|hourly/.test(s)) return "5-hour";
  if (/week/.test(s)) return "weekly";
  if (/month/.test(s)) return "monthly";
  return s.replace(/\s*(window|cap|limit)$/i, "").slice(0, 12) || "quota";
}

function dropdownStateOf(b) {
  if (!b) return null;
  if (b.is_stale) return "stale";
  const hr = headroom(b);
  if (hr == null) return null;
  if (hr <= 0) return "empty";
  if (b.pct_window_elapsed == null || b.reset_kind === "none") return "on_pace";
  if (pushIt(b)) return "use_it_or_lose_it";
  const ps = paceState(b);
  if (!ps) return "on_pace";
  if (ps.state === "wasting") return "use_it_or_lose_it";
  if (ps.state === "behind") return "burn";
  if (ps.state === "danger") return "over_pace";
  if (ps.state === "depleted") return "empty";
  if (ps.state === "stale") return "stale";
  return "on_pace";
}

export function dropdownCellModel(b, nowMs) {
  if (!b) return null;
  const hr = headroom(b);
  const pct = hr == null ? null : Math.round(hr);
  const state = dropdownStateOf(b);
  const color = state ? DROPDOWN_PACE_COLORS[state] : DROPDOWN_PACE_COLORS.stale;
  const sec = b.reset_at ? Math.max(0, Math.round((new Date(b.reset_at).getTime() - nowMs) / 1000)) : null;
  const resetText = sec != null && b.reset_kind !== "none" ? `resets ${fmtCountdown(sec)}` : null;
  return {
    pct,
    state,
    color,
    stale: !!b.is_stale,
    resetText,
  };
}

export function dropdownRowModel(r, nowMs) {
  const isStale = rollupIsStale(r);
  const isPool = isPoolRollup(r);
  const cells = [];

  if (r.five && headroom(r.five) != null) {
    cells.push({ kind: "window", label: "5-hour", ...dropdownCellModel(r.five, nowMs) });
  }
  const weekBucket = (r.week && headroom(r.week) != null)
    ? r.week
    : (r.weekFable && headroom(r.weekFable) != null ? r.weekFable : null);
  if (weekBucket) {
    cells.push({ kind: "window", label: "weekly", ...dropdownCellModel(weekBucket, nowMs) });
  }
  if (!cells.length) {
    const other = (r.buckets || []).find((b) => b && b.reset_kind !== "none" && headroom(b) != null);
    if (other) {
      cells.push({ kind: "window", label: shortWinLabel(other.label), ...dropdownCellModel(other, nowMs) });
    }
  }
  if (!cells.length) {
    const isBalance = (b) =>
      b && (b.unit === "credits" || b.unit === "usd" || b.unit === "tokens" || b.reset_kind === "none")
      && !/reset credits/i.test(b.label || "") && b.remaining != null;
    const pool = (r.buckets || []).find(isBalance) || null;
    if (pool) {
      const stale = !!pool.is_stale;
      cells.push({
        kind: "balance",
        label: "balance",
        text: fmtDropdownBalance(pool.remaining, pool.unit || "credits"),
        color: stale ? DROPDOWN_PACE_COLORS.stale : DROPDOWN_PACE_COLORS.on_pace,
        stale,
        resetText: pool.reset_at && pool.reset_kind !== "none" ? `refreshes ${refreshDate(pool.reset_at)}` : null,
      });
    }
  }
  if (!cells.length) {
    cells.push({
      kind: "empty",
      label: isPool ? "balance" : "status",
      text: "—",
      color: DROPDOWN_PACE_COLORS.stale,
      stale: true,
      resetText: null,
    });
  }

  let staleLine = null;
  if (isStale && !isPool) {
    const sa = staleAction(r);
    staleLine = {
      age: agoText(r.lastMeasuredAt, nowMs),
      remedy: sa.text,
      visit: sa.url || null,
    };
  }

  return {
    tool: r.tool,
    brand: brandOf(r.tool),
    plan: r.plan || null,
    dim: isStale,
    staleLine,
    visit: staleLine?.visit || null,
    cells,
  };
}
