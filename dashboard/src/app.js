import React, { useState, useEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import htm from "htm";
import { createStore, localStoreUrl, RETIRED_CONFIG_KEY } from "./store-client.mjs";
import { COLORS, brandOf, headroom, groupByTool, walletRunway, fmtDur, staleAction,
         rollupIsStale, wasteStats, dollarPerActiveDay, subscriptionsOf,
         creditsAtRisk, creditStaleLabel, ledgerCreditsAtRisk, gaugeGroups, activityBySubscription, toolForSlug, engagementByTool,
         tokenUsageBySubscription, paceState, windowRingModel, cardVerdict, headroomVerdict, STATE_META, fmtDurSec, visitUrlFor, openUrlFor, rowCashCost, sparkCap,
         subscriptionVerdict,
         ledgerWalletRunway, subscriptionMetaForRollup, ultraLayoutModel, ultraFocusDetailModel, ultraStatusGlyph,
         lastHeadroom, isGhostReading, settingsActivityRingModel, isCustomTool, isPoolGauge,
         mergeBucketRows, walletAwareCashEntries, renewalMarks, windowDays,
         displayToolName, ultraPlacementByName, ultraPlacementOptions, ultraPlacementFromLayout,
         offUltraOverBudget, extensionNeedsSetup } from "./derive.js";
// TT-099, its own statement so the line above stays shared with other changes.
import { cliUnfedNote } from "./derive.js";
import { logoFor } from "../vendor/logos/manifest.mjs";
import { shouldKickHelper, HELPER_KICK_KEY, agoText } from "./compact-lib.mjs";
import { monogramFontSize, ultraStageSlots, ultraStageState, formatBalance, balanceUnitLabel,
         gaugeBandModels, bandGeometry, bandLabelRadius, worstBandVerdict,
         resetCreditsBadgeModel, dialCreditChipModel,
         ultraEditReorder, ultraEditHide, ultraEditShow, ultraEditFlip, ultraEditToEntries } from "./ultra-lib.mjs";
import { observedForTools, observedModel } from "./observed-lib.mjs";
import { findMyToolsRows, findMyToolsEmpty } from "./discover-lib.mjs";
import { planOptions, resolvePlan, catalogAsOf, planMeta, defaultPlanName, purchasablePlans, planDisplayName } from "./catalog.js";
import { indexSubscriptions, resolveSubscription, normalizeConf, onboardDraftMissing,
         confFromSubscription, subscriptionPatchFromConf,
         NON_SUBSCRIPTION_FIELDS, localDateISO, validateCreditEntry,
         unifiedSubscriptionTimeline, subscriptionPlanChangeArgs, subscriptionDisplayConf,
         toolIdsForClientSub, attachSubscriptionArgs,
         completeSubscriptionDraft, ledgerEntriesNotBackedByGrants, creditGrantInsertPayload,
         subscriptionStorageKey, rekeyLocalRecord, rekeyLocalOrder, settingsMoney, settingsMoneyWhole,
         settingsRenewalLabel, settingsRenewalLines, settingsRunwayLines, normalizeSettingsNotes,
         appendSettingsNote, migrateSettingsNoteHistories, migrateSettingsNoteDrafts, openSettingsWorkspace,
         closeSettingsWorkspace, toggleSettingsAdjustment, mergeLocalLedger, nameFieldMode, ultraCostConf, withWindowCost, planMonthlyPrice,
         planEditorSeed, priceProvenance, planEditIntent,
         periodRibbon, periodChainFaults, creditCycleModel, formatPoolAmount,
         CUSTOM_UNITS, emptyCustomDraft, deriveCustomShape, describeCustomShape,
         validateCustomDraft, customOnboardArgs, presetDraft,
         numOrNull, dateOrNull, needsRestatement, planActionState, restateDraft, restatePlanArgs, restateOutcome,
         partitionSubscriptions, archivedSubscriptionRows, catalogFeedInfo,
         monthlyCommitmentForSub, heatmapDays30 ,
         poolForPurchase } from "./subs.js";

const html = htm.bind(React.createElement);
// Stale-dial click-through: system browser in the app, new tab in a browser.
function openSite(url){
  if (!url || !/^https:\/\//.test(url)) return;
  const t = window.__TAURI__;
  const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
  if (typeof inv === "function") { Promise.resolve(inv("open_url", { url })).catch(()=>{}); }
  else window.open(url, "_blank", "noopener");
}
// The store on this machine is the only store there is: no URL to enter, no
// key, nothing to sign in to. Loopback is the whole of its access control.
const STORE_URL = localStoreUrl(location.origin);
try { localStorage.removeItem(RETIRED_CONFIG_KEY); } catch {}

// ---- small helpers ----
const pctLeft = (b) => { const h = headroom(b); return h == null ? null : Math.round(h); };
// Wall-clock formatting in the USER'S LOCAL timezone (owner: every surface shows
// what happens next in clock time). Minutes precision.
const fmtWallTime = (x) => x == null ? "—" : new Date(x).toLocaleTimeString([], { hour:"numeric", minute:"2-digit" });
const fmtWallDay  = (x) => x == null ? "—" : new Date(x).toLocaleString([], { weekday:"short", hour:"numeric", minute:"2-digit" });
const liveLeft = (b, now) => b?.reset_at ? Math.max(0, Math.round((new Date(b.reset_at)-now)/1000)) : null;
function fmtAge(iso, now){
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso))/1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s/60)}m ago`;
  if (s < 86400) return `${Math.floor(s/3600)}h ago`;
  return `${Math.floor(s/86400)}d ago`;
}
const liveMin = (buckets, now) => (buckets||[]).map(b=>liveLeft(b,now)).filter(v=>v!=null&&v>0).sort((a,b)=>a-b)[0] ?? null;
const COCKPIT_ORDER_KEY = "tokentool.order";
const VALUE_ORDER_KEY = "tokentool.valueOrder";

function readOrder(key) {
  try { const v = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
function writeOrder(key, order) {
  localStorage.setItem(key, JSON.stringify(order));
}
function sizeSettingsNoteInput(input) {
  if (!input) return;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
}
function autoSizeSettingsNote(e) {
  sizeSettingsNoteInput(e.currentTarget);
}
function applyOrder(items, order, keyFn) {
  return [...items].sort((a, b) => {
    const ia = order.indexOf(keyFn(a));
    const ib = order.indexOf(keyFn(b));
    if (ia > -1 && ib > -1) return ia - ib;
    if (ia > -1) return -1;
    if (ib > -1) return 1;
    return 0;
  });
}
function movedOrder(items, order, keyFn, fromKey, toKey) {
  if (!fromKey || !toKey || fromKey === toKey) return order;
  const current = applyOrder(items, order, keyFn).map(keyFn);
  const fromIdx = current.indexOf(fromKey);
  const toIdx = current.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return order;
  const [item] = current.splice(fromIdx, 1);
  current.splice(toIdx, 0, item);
  return current;
}
const toDateInput = (iso) => iso ? new Date(iso).toISOString().slice(0, 10) : "";
const dateInputToIso = (date) => date ? new Date(`${date}T00:00:00`).toISOString() : null;

function Bar({ pct, color, thin }){
  return html`<div class="bar" style=${{maxWidth: thin?"80px":"120px", height: thin?"3px":undefined}}><i style=${{width:`${Math.max(2,Math.min(100,pct||0))}%`,background:color}}></i></div>`;
}
function Badge({ text, color }){
  return html`<span class="badge" style=${{color}}>${text}</span>`;
}

// Colored brand mark from the VENDORED manifest (../vendor/logos — committed
// SVGs, zero network), with the brand-tinted monogram as the fallback when a
// tool has no mark or the file fails to load (mirrors compact.js's onerror
// pattern). Never a remote fetch — that leaked the tool list to third parties.
function ToolIcon({ tool, size=26 }){
  const [broken, setBroken] = useState(false);
  const brand = brandOf(tool);
  const file = logoFor(tool);
  if (file && !broken)
    return html`<img src=${`./vendor/logos/${file}`} alt=${tool} title=${tool} width=${size} height=${size}
      onError=${()=>setBroken(true)}
      style=${{width:size,height:size,objectFit:"contain",flex:"0 0 auto",display:"block"}}/>`;
  const mono = tool.split(" ")[0].slice(0,2).toUpperCase();
  // The monogram scales with the wrapper. It used to be a hardcoded 10px inside
  // a box that ranges from 12 to 110 across this file, so Ultra's 110px mark
  // slot drew two tiny letters adrift in a 110px hole. Nobody had seen it
  // because logo coverage reached 26/26 and every tracked tool was a catalog
  // tool — TT-071 makes an owner-named tool, which can never have a committed
  // mark, an ordinary thing to have on the board.
  return html`<span title=${tool} style=${{position:"relative",width:size,height:size,display:"inline-flex",alignItems:"center",justifyContent:"center",flex:"0 0 auto"}}>
    <span style=${{color:brand,fontSize:monogramFontSize(size),fontWeight:700,lineHeight:1,letterSpacing:"-.02em"}}>${mono}</span>
  </span>`;
}

// ---- cockpit v2: split-ring tool cards + pace-collision rows ----
// (owner's design, 2026-07-04 — from token-burn-design-draft.html)
// Outer ring = 5-HOUR usage (5 segments, fill = USED, empty = headroom), inner
// ring = WEEKLY usage (7 segments). A white dot on each ring marks where the
// CLOCK is — fill edge past the dot = burning faster than time = conserve;
// fill short of the dot = surplus. Center is tool identity only; the % math
// sits beside the rings and reads "% left". Card chip = cardVerdict (weekly
// deficit beats a healthy 5-hour — supersedes Decision #13).
const fmtDays = (d) => d < 1 ? "under a day" : `${Math.round(d)} day${Math.round(d)===1?"":"s"}`;
const fmtMonthDay = (x) => x == null ? "—" : new Date(x).toLocaleString([], { month:"short", day:"numeric" });
// DATE columns (renewal_on, billing_anchor) carry no time. new Date("2026-08-21")
// parses as UTC midnight, so rendering it in a west-of-UTC zone silently shows
// the day BEFORE — a renewal date off by one is worse than no date at all.
// fmtMonthDay stays as-is for the timestamptz columns it was written for.
const fmtDateOnly = (x) => x == null ? "—" : new Date(x).toLocaleString([], { month:"short", day:"numeric", timeZone:"UTC" });
// Mirrors tokenburn_next_renewal() (migration 24): anchor + N whole cadence
// periods, N>=1, measured from the anchor every time (never chained) so a
// month-end anchor keeps its day-of-month — Jan 31 -> Feb 28 -> Mar 31, not
// Mar 28. Null anchor or cadence 'none' returns null, same as the SQL.
function tokenburnNextRenewal(billingAnchor, cadence, today){
  if (!billingAnchor || cadence == null || cadence === "none") return null;
  const [ay, am, ad] = billingAnchor.split("-").map(Number);
  const monthsPerStep = cadence === "annual" ? 12 : 1;
  const todayUTC = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  let n = 1, candidate;
  while (true) {
    const totalMonths = (am - 1) + n * monthsPerStep;
    const targetYear = ay + Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    candidate = new Date(Date.UTC(targetYear, targetMonth, Math.min(ad, daysInTargetMonth)));
    if (candidate.getTime() > todayUTC || n >= 600) break;
    n++;
  }
  return candidate;
}
// "Friday · Jul 10 · 3:00 AM" — weekly resets get the full day name (owner ask).
const fmtWallDayFull = (x) => x == null ? "—" : `${new Date(x).toLocaleString([], { weekday:"long" })} · ${new Date(x).toLocaleString([], { month:"short", day:"numeric" })} · ${fmtWallTime(x)}`;
const availOf = (g) => { const f = g.five && !g.five.is_stale ? pctLeft(g.five) : null; return f ?? (g.effective!=null?Math.round(g.effective):null); };
// Last reading regardless of staleness — a stale gauge should still show what
// it read last time (dimmed), not go blank. This intent predates migration 29
// and could not actually deliver: an EXPIRED window had its metrics nulled by
// bucket_status, so pctLeft found nothing to fall back to. lastHeadroom reaches
// the ungated value and makes the fallback real.
const lastPctOf = (g) => {
  const b = g.five;
  const f = b ? (pctLeft(b) ?? (lastHeadroom(b) != null ? Math.round(lastHeadroom(b)) : null)) : null;
  return f ?? (g.effective!=null?Math.round(g.effective):null);
};
const isPool = (g) => g.status==="wallet"||g.status==="limited";
const slugId = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-");

// One segmented ring: state-colored segmented track + usage fill + white clock dot.
// r/stroke per the draft: outer 40/7 (5 seg), inner 26/7 (7 seg); gap 3.
function SegRing({ id, r, segments, fillPct, elapsedPct, color, dim, stroke = 7 }){
  // The elapsed tick overhangs its band by a fixed 1.5 either side, so a
  // narrower ring keeps the same size marker rather than swallowing it.
  const tick = stroke / 2 + 1.5;
  const circ = 2 * Math.PI * r;
  const seg = circ / segments;
  const maskId = `${id}-m`;
  const boundedFill = fillPct != null ? Math.min(100, fillPct) : null;
  const boundedElapsed = elapsedPct != null ? Math.min(100, elapsedPct) : null;
  const deltaLen = (boundedFill != null && boundedElapsed != null) ? Math.abs(boundedElapsed - boundedFill) : 0;
  const deltaStart = (boundedFill != null && boundedElapsed != null) ? Math.min(boundedFill, boundedElapsed) : 0;
  
  return html`<g>
    <defs><mask id=${maskId}><circle cx="50" cy="50" r=${r} fill="none" stroke="white" strokeWidth="10"
      strokeDasharray=${`${(seg-3).toFixed(2)} 3`}/></mask></defs>
    <g mask=${`url(#${maskId})`}>
      <circle cx="50" cy="50" r=${r} fill="none" stroke=${color} strokeWidth=${stroke} opacity=${dim?0.18:0.28}/>
      ${boundedFill!=null && boundedFill>0 ? html`<circle cx="50" cy="50" r=${r} fill="none" stroke=${color} strokeWidth=${stroke}
        strokeDasharray=${`${(boundedFill/100*circ).toFixed(2)} ${circ.toFixed(2)}`} opacity=${dim?0.5:1}/>` : null}
      ${deltaLen > 0 ? html`<g transform=${`rotate(${(deltaStart*3.6).toFixed(1)} 50 50)`}>
        <circle cx="50" cy="50" r=${r} fill="none" stroke="url(#arc-stripes)" strokeWidth=${stroke}
          strokeDasharray=${`${(deltaLen/100*circ).toFixed(2)} ${circ.toFixed(2)}`}/>
      </g>` : null}
    </g>
    ${boundedElapsed!=null ? html`<g transform=${`rotate(${(boundedElapsed*3.6).toFixed(1)} 50 50)`}>
      <line x1=${50+r-tick} y1="50" x2=${50+r+tick} y2="50" stroke="#E8E6E1" strokeWidth="2.5" stroke-linecap="round" style=${{filter:"drop-shadow(0 0 3px rgba(0,0,0,.8))"}}/></g>` : null}
  </g>`;
}

function Gauge({ g, sel, now, onSel, onRefreshTool, flashNonce }){
  const stale = rollupIsStale(g);
  const pool = isPool(g);
  const verdict = stale ? { state:"stale" } : (pool ? null : cardVerdict(g));
  const meta = verdict ? STATE_META[verdict.state] : null;
  const wake = stale ? staleAction(g) : null;
  const openUrl = openUrlFor(g.tool);
  const id = slugId(g.tool);
  const winModel = (b) => { const m = windowRingModel(b); return m ? { fill:m.fillPct, elapsed:m.elapsedPct, ps:m.pace } : null; };
  const five = winModel(g.five);
  const week = winModel(g.week);
  // Pools with a real reset cadence (Agent Opus/Flow: reset_kind 'fixed', a
  // known cycle length) get the SAME pace math as the rate-limit windows —
  // used% vs. how far into the cycle we are — not just "how much is left."
  // Owner's ask (2026-07-09): a reminder to actually spend a pool that's
  // sitting mostly full halfway through its cycle, not just a "still fine"
  // signal keyed on headroom alone. Falls back to headroom-only for pools
  // with no cycle clock (HeyGen today: reset_kind 'none', no elapsed frac).
  const poolModelPace = pool ? winModel(g.monthly) : null;

  const ringColor = (w) => stale ? COLORS.stale : (w?.ps ? STATE_META[w.ps.state].color : COLORS.wallet);
  const statColor = (w) =>
    stale ? COLORS.stale
    : w?.ps ? STATE_META[w.ps.state].color
    : COLORS.ink;
  
  const bal = g.monthly?.remaining;
  const balance = bal!=null ? `${Number.isInteger(+bal)?bal:Math.round(+bal)}` : null;
  const poolAvail = pool ? pctLeft(g.monthly) : null;
  const poolFill = poolAvail != null ? Math.max(0, Math.min(100, 100 - poolAvail)) : null;
  const poolCirc = 2 * Math.PI * 42;
  const poolResetText = g.monthly?.reset_at ? `resets ${fmtMonthDay(g.monthly.reset_at)}` : balance == null ? "no reading" : "no expiry";
  const poolColor = stale ? COLORS.stale : (poolModelPace?.ps ? STATE_META[poolModelPace.ps.state].color : COLORS.usable);
  const icon = html`<${ToolIcon} tool=${g.tool} size=${28}/>`;

  return html`<div onClick=${onSel} title=${g.tool}
      class=${"border bg-panel px-5 py-4 cursor-pointer flex flex-col justify-between gap-4 rounded-xl transition-all hover:border-lineb "+(sel?"border-ignite shadow-[0_0_15px_rgba(0,229,255,0.15)]":"border-line")}
      style=${{opacity: stale?0.7:1, minWidth:260}}>
    <div class="flex items-start justify-between gap-2">
      <div><div class="font-bold text-[15px]">${g.tool}</div></div>
      ${(() => {
        // Unified 4-state ladder: windowed dials use the pace verdict (meta);
        // pools with a real cycle clock use the SAME pace verdict (used% vs.
        // cycle-elapsed%) so a pool sitting mostly full halfway through its
        // month reads "burn" (go spend it), not just a calm "plenty left."
        // Pools with no cycle clock (HeyGen: reset_kind 'none') fall back to
        // the headroom-only ladder (retires the old grey "calm").
        const poolSeconds = liveLeft(g.monthly, now);
        const bm = meta || (pool ? (poolModelPace?.ps ? STATE_META[poolModelPace.ps.state] : (poolAvail != null ? STATE_META[headroomVerdict(poolAvail, poolSeconds)] : null)) : null);
        return bm ? html`<span class="badge" style=${{color:bm.color}}>${bm.glyph ? bm.glyph + " " : ""}${bm.label}</span>` : null;
      })()}
    </div>
    <div class="flex items-center gap-5">
      <div class="relative flex-shrink-0" style=${{width:76,height:76}}>
        <svg viewBox="0 0 100 100" width="76" height="76" style=${{transform:"rotate(-90deg)",overflow:"visible"}}>
          ${pool
            ? html`<g><circle cx="50" cy="50" r="42" fill="none" stroke=${COLORS.line} strokeWidth="8"/>
                ${poolFill != null && poolFill > 0 ? html`<circle cx="50" cy="50" r="42" fill="none" stroke=${poolColor} strokeWidth="8"
                  strokeDasharray=${`${(poolFill / 100 * poolCirc).toFixed(2)} ${poolCirc.toFixed(2)}`} strokeLinecap="round" opacity=".8"/>` : null}
                ${poolModelPace?.elapsed!=null ? html`<g transform=${`rotate(${(Math.min(100,poolModelPace.elapsed)*3.6).toFixed(1)} 50 50)`}>
                  <circle cx="92" cy="50" r="3.5" fill="#E8E6E1" style=${{filter:"drop-shadow(0 0 3px rgba(0,0,0,.8))"}}/></g>` : null}</g>`
            : html`<g>
                ${week ? html`<${SegRing} id=${id+"-wk"} r=${26} segments=${7} fillPct=${week.fill} elapsedPct=${week.elapsed} color=${ringColor(week)} dim=${stale}/>` : null}
                ${five ? html`<${SegRing} id=${id+"-5h"} r=${42} segments=${5} fillPct=${five.fill} elapsedPct=${five.elapsed} color=${ringColor(five)} dim=${stale}/>` : null}
              </g>`}
        </svg>
        <span data-refresh-logo="true" class="absolute inset-0 flex items-center justify-center cursor-pointer" onClick=${(e)=>{
          e.stopPropagation();
          e.preventDefault();
          onRefreshTool?.(g);
        }} title=${openUrl ? `open ${g.tool}: ${openUrl.replace(/^https:\/\//, "")}` : wake?.url ? `wake: ${wake.text}` : "refresh data"}>
          ${icon}
        </span>
        ${flashNonce ? html`<span key=${flashNonce} class="flash-ping"></span>` : null}
        ${(g.attached||[]).length?html`<span class="absolute -bottom-1 -right-1 flex p-1 bg-obsidian rounded-full">${g.attached.map(a=>html`<${ToolIcon} key=${a.tool} tool=${a.tool} size=${12}/>`)}</span>`:null}
      </div>
      <div class="flex flex-col gap-3 min-w-0 flex-1">
        ${pool
          ? html`<div><div class="text-[12px] tracking-[.14em] uppercase text-dim font-bold mb-0.5">balance</div>
              <div class="mono font-bold text-[20px] tracking-tight" style=${{color:poolColor}}>${balance??"—"}<span class="text-[12px] text-faint ml-1 font-normal">${g.monthly?.unit||"cr"}</span></div>
              <div class="text-[12px] mt-1" style=${{color:stale?COLORS.stale:COLORS.reset}}>${poolResetText}</div></div>`
          : html`<div class="flex flex-col gap-3">
              <div class="flex items-end justify-between"><div class="text-[12px] tracking-[.14em] uppercase text-dim font-bold">5-hour</div>
                <div class="mono font-bold text-[14px]" style=${{color:statColor(five)}}>${five?`${pctLeft(g.five)??"—"}`:"—"}<span class="text-[12px] text-faint ml-1 font-normal">%</span></div></div>
              <div class="flex items-end justify-between"><div class="text-[12px] tracking-[.14em] uppercase text-dim font-bold">weekly</div>
                <div class="mono font-bold text-[14px]" style=${{color:statColor(week)}}>${week?`${pctLeft(g.week)??"—"}`:"—"}<span class="text-[12px] text-faint ml-1 font-normal">%</span></div></div>
            </div>`}
      </div>
    </div>
  </div>`;
}

function CockpitDetail({ g, now, burn }){
  if (!g) return null;
  const stale = rollupIsStale(g);
  const lblCls = "text-[12px] tracking-[.16em] uppercase text-ink";
  // Pace-collision row (owner's pick, Direction 02): one track, energy fill
  // left-to-right = tokens USED, a white PACE cursor at time-elapsed. Fill past
  // the cursor = deficit (conserve); fill short of it = surplus (burn/push).
  // The striped delta pill between them IS the argument, drawn.
  const winRow = (b, name, segments) => {
    if (!b) return null;
    const left = pctLeft(b);
    const sec = liveLeft(b, now);
    const ps = paceState(b);
    const meta = ps ? STATE_META[ps.state] : null;
    const color = meta?.color ?? COLORS.ink;
    const rowStale = ps?.state === "stale";
    const used = ps?.used ?? (left!=null ? 100-left : null);
    const elapsed = ps?.elapsed ?? null;
    const delta = ps?.delta ?? null;
    const isWeekly = name.startsWith("week");
    const kind = isWeekly ? "7 segments · 1 day each" : "5 segments · 1 hour each";
    return html`<div class="py-3.5" key=${name}>
      <div class="grid items-center gap-4" style=${{gridTemplateColumns:"80px 130px minmax(0,1fr)"}}>
        <div><div class=${lblCls} style=${rowStale?{color:COLORS.stale}:{}}>${name}</div>
          <div class="text-[12px] text-faint mt-0.5">${kind}</div></div>
        <span class="mono font-bold text-[26px]" style=${{color: rowStale?COLORS.stale:color}}>${left!=null?html`${left}<span class="text-[13px] font-normal text-faint ml-1">% left</span>`:"—"}</span>
        <span class="mono font-bold text-[17px] text-center min-w-0 leading-tight" style=${{color: rowStale?COLORS.stale:COLORS.reset}}>${
          !b.reset_at ? "no current window"
          : isWeekly ? html`${sec!=null?`${fmtDur(sec)} left`:""}<span class="block font-normal text-[13px]">${fmtWallDayFull(b.reset_at)}</span>`
          : html`${sec!=null?fmtDurSec(sec):""}<span class="font-normal text-[13px]"> · ${fmtWallTime(b.reset_at)}</span>`}</span>
      </div>
      ${used!=null && elapsed!=null && !rowStale ? html`<div class="relative mt-3 border border-lineb bg-obsidian" style=${{height:44}}>
        <div class="absolute left-0 top-0 bottom-0" style=${{width:`${used}%`,background:`linear-gradient(90deg, rgba(255,255,255,.07), ${color})`,opacity:.8,boxShadow:`0 0 20px ${color}55`}}></div>
        ${delta!=null && Math.abs(delta)>=1 ? html`<div class="absolute" style=${{
            left:`${Math.min(used,elapsed)}%`, width:`${Math.abs(used-elapsed)}%`, top:12, height:20,
            background:"repeating-linear-gradient(-45deg, rgba(255,255,255,.10) 0 7px, rgba(255,255,255,.02) 7px 13px)",
            border:`1px solid ${color}`, opacity:.9}}></div>` : null}
        <div class="absolute top-0 bottom-0" style=${{left:`${elapsed}%`,width:2,background:"#E8E6E1",zIndex:5,boxShadow:"0 0 14px rgba(0,0,0,.8)"}}>
          <span class="absolute text-[12px] font-extrabold tracking-[.12em]" style=${{top:3,left:"50%",transform:"translateX(-50%)",color:"#E8E6E1",textShadow:"0 0 4px #000"}}>PACE</span>
        </div>
        <div class="absolute inset-0" style=${{backgroundImage:"linear-gradient(to right, transparent calc(100% - 1px), rgba(232,230,225,.16) calc(100% - 1px))",backgroundSize:`calc(100%/${segments}) 100%`,zIndex:4,pointerEvents:"none"}}></div>
      </div>
      <div class="flex items-center gap-2 text-[12px] mt-2 flex-wrap">
          <span class="badge" style=${{color: delta>0?color:COLORS.wallet}}>${Math.round(used)}% used</span>
          <span class="badge" style=${{color:COLORS.reset}}>${Math.round(elapsed)}% elapsed</span>
          ${delta!=null && Math.abs(delta)>=1?html`<span class="badge" style=${{color}}>${delta>0?"+":"−"}${Math.abs(delta)} pts</span>`:null}
      </div>`:null}
    </div>`;
  };
  // monthly credit / balance rows for this tool. Flow intentionally has its
  // own card now, so attached rows are only kept for old persisted shapes.
  const poolRows = [];
  if (g.monthly) poolRows.push({ toolName:g.tool, r:g, b:g.monthly });
  for (const a of g.attached||[]) { const b = a.monthly || (a.buckets||[])[0]; if (b) poolRows.push({ toolName:a.tool, r:a, b }); }
  const poolRow = ({toolName, r, b}) => {
    const aStale = rollupIsStale(r) || b.is_stale;
    const rem = b.remaining;
    const burnRunway = burn && rem!=null ? walletRunway(rem, burn.filter(x=>(r.buckets||[]).some(bb=>bb.bucket_id===x.bucket_id))) : null;
    // Manual burn/runway derive (TT-036): no daily_burn rows exist for these
    // credit-only tools (not helper-fed) — fall back to the Value tab's own
    // ledger (the same localStorage the "+ edit" panel writes) for a runway
    // implied by the most recent rollover grant vs. the balance now.
    const runway = (burnRunway && burnRunway.days != null)
      ? burnRunway
      : (rem != null ? ledgerWalletRunway(rem,
          ledgerEntriesForRow(subscriptionMetaForRollup(r).key, [r.tool]), now.getTime()) : null);
    const sa = aStale ? staleAction(r) : null;
    return html`<div class="grid items-center gap-4 py-3" style=${{gridTemplateColumns:"80px 130px 1fr auto"}} key=${toolName+b.label}>
      <span class="flex flex-col items-start gap-0.5"><${ToolIcon} tool=${toolName} size=${16}/><span class=${lblCls} style=${aStale?{color:COLORS.stale}:{}}>monthly</span></span>
      <span class="mono font-bold text-[26px]" style=${{color:aStale?COLORS.stale:COLORS.ink}}>${
        rem!=null?html`${Number.isInteger(+rem)?rem:Math.round(+rem)}<span class="text-[13px] font-normal text-faint ml-1">${b.unit||"cr"}</span>`:"—"}</span>
      <span class="mono font-bold text-[17px] whitespace-nowrap text-center" style=${{color:aStale?COLORS.stale:COLORS.reset}}>${
        aStale&&sa?.url?html`<a href=${sa.url} class="underline decoration-dotted font-normal text-[13px]" onClick=${(e)=>{e.preventDefault();openSite(sa.url);}}>${sa.text}</a>`
        : b.reset_at?html`<span class="font-normal text-[13px]">refreshes </span>${fmtMonthDay(b.reset_at)}`:html`<span class="font-normal text-[13px]">no expiry</span>`}</span>
      <span class="text-[12px] text-faint text-right">${aStale?"no reading yet":(runway&&runway.days!=null?`≈ ${fmtDays(runway.days)} at your pace`:"")}</span>
    </div>`;
  };
  const sa = stale ? staleAction(g) : null;
  const verdict = stale ? { state:"stale" } : cardVerdict(g);
  const vMeta = verdict ? STATE_META[verdict.state] : null;
  return html`<div class="border border-line bg-panel px-6 py-4">
      <div class="flex items-center gap-3 pb-2 border-b border-line">
      <${ToolIcon} tool=${g.tool} size=${22}/>
      <span class="font-semibold text-[14px]">${g.tool}</span>
      ${stale?html`<span class="w-48 text-[12px]" style=${{color:COLORS.stale}}>stale · updated ${fmtAge(g.lastMeasuredAt, now)}${
        sa?.url?html` · <a href=${sa.url} class="underline decoration-dotted" onClick=${(e)=>{e.preventDefault();openSite(sa.url);}}>${sa.text}</a>`:html` · ${sa?.text??""}`}</span>`:null}
      <div class="flex-1"></div>
      ${vMeta?html`<span class="badge" style=${{color:vMeta.color}}>${vMeta.glyph?vMeta.glyph+" ":""}${vMeta.label}</span>`:null}
    </div>
    <div class="divide-y divide-line">
      ${winRow(g.five, "5-hour", 5)}
      ${winRow(g.week, "week", 7)}
      ${winRow(g.weekFable, "week · fable", 7)}
      ${poolRows.map(poolRow)}
    </div>
  </div>`;
}

function Cockpit({ rollups, now, burn, activity, onRefresh }){
  const groups = gaugeGroups(rollups);
  // Ordered by consistent USE first (30-day active days, most-used dial in the
  // top-left slot), not by rate-limit urgency — owner's call. Tools with no
  // local-session-log signal yet (web-only dials: Gemini, Google Flow) sort as
  // 0 active days, falling back to the old headroom/stale/pool tiebreak rather
  // than vanishing.
  const engagement = useMemo(()=>engagementByTool(activity, rollups), [activity, rollups]);
  const activeDaysOf = (g)=> engagement[g.tool]?.activeDays ?? 0;
  const rank = (g)=> rollupIsStale(g)?2:isPool(g)?3:1;
  const [selTool, setSelTool] = useState(null);
  // Refresh flash: clicking a dial's logo fires onRefresh AND pings that dial so
  // the click is never silent (owner 2026-07-09). The bumped nonce re-keys the
  // ping span so the animation replays on every click.
  const [flash, setFlash] = useState({ tool: null, n: 0 });
  const flashRefresh = (gg) => { setFlash((f) => ({ tool: gg.tool, n: f.n + 1 })); onRefresh?.(gg); };
  const [order, setOrder] = useState(() => {
    return readOrder(COCKPIT_ORDER_KEY);
  });
  const updateOrder = (newOrder) => {
    setOrder(newOrder);
    writeOrder(COCKPIT_ORDER_KEY, newOrder);
  };
  const [dragTool, setDragTool] = useState(null);
  const cardDragRef = useRef(null);
  const suppressCardClickRef = useRef(false);

  const baseSorted = [...groups].sort((a,b)=>(activeDaysOf(b)-activeDaysOf(a))||rank(a)-rank(b)||((availOf(a)??999)-(availOf(b)??999))||a.tool.localeCompare(b.tool));
  const sorted = [...baseSorted].sort((a,b) => {
    const ia = order.indexOf(a.tool);
    const ib = order.indexOf(b.tool);
    if (ia > -1 && ib > -1) return ia - ib;
    if (ia > -1) return -1;
    if (ib > -1) return 1;
    return 0;
  });
  const cardAtPoint = (x, y) =>
    document.elementFromPoint(x, y)?.closest?.("[data-cockpit-tool]") ?? null;
  const insertAfterTarget = (targetEl, x, y) => {
    const rect = targetEl.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const midY = rect.top + rect.height / 2;
    return Math.abs(y - midY) > rect.height / 4 ? y > midY : x > midX;
  };
  const reorderTool = (fromTool, toTool, after) => {
    if (!fromTool || !toTool || fromTool === toTool) return;
    const next = [...sorted];
    const fromIdx = next.findIndex((x) => x.tool === fromTool);
    if (fromIdx < 0) return;
    const [item] = next.splice(fromIdx, 1);
    let toIdx = next.findIndex((x) => x.tool === toTool);
    if (toIdx < 0) return;
    if (after) toIdx += 1;
    next.splice(toIdx, 0, item);
    updateOrder(next.map((x) => x.tool));
  };
  const startCardDrag = (g, e) => {
    if (e.target.closest?.("button,a,input,select,textarea,[contenteditable=true],[data-refresh-logo=true]")) return;
    cardDragRef.current = {
      tool: g.tool,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      targetEl: null,
      pointerId: e.pointerId,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };
  const moveCardDrag = (e) => {
    const d = cardDragRef.current;
    if (!d) return;
    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.dragging && dist < 8) return;
    d.dragging = true;
    setDragTool(d.tool);
    e.preventDefault();
    const targetEl = cardAtPoint(e.clientX, e.clientY);
    if (targetEl?.dataset?.cockpitTool && targetEl.dataset.cockpitTool !== d.tool) {
      d.targetEl = targetEl;
    }
  };
  const endCardDrag = (e) => {
    const d = cardDragRef.current;
    if (!d) return;
    const targetEl = cardAtPoint(e.clientX, e.clientY) || d.targetEl;
    if (d.dragging && targetEl?.dataset?.cockpitTool && targetEl.dataset.cockpitTool !== d.tool) {
      reorderTool(d.tool, targetEl.dataset.cockpitTool, insertAfterTarget(targetEl, e.clientX, e.clientY));
      suppressCardClickRef.current = true;
      setTimeout(() => { suppressCardClickRef.current = false; }, 80);
    } else if (!d.dragging) {
      setSelTool(d.tool);
    }
    cardDragRef.current = null;
    setDragTool(null);
  };
  const sel = sorted.find(g=>g.tool===selTool) ?? sorted[0];
  // `--instantiate` was the pre-picker path and no longer the answer; the guide
  // above this view says what to do, in the order that works (TT-093).
  if (!sorted.length) return html`<div class="text-dim p-8 text-center">No dials yet. Pick the tools you pay for in <b class="text-ink">Settings</b>, and they appear here.</div>`;
  return html`<div class="flex flex-col gap-4">
    <div class="grid gap-4 pt-1" style=${{gridTemplateColumns:"repeat(auto-fit, minmax(260px, 1fr))"}}>
      ${sorted.map((g) => html`
        <div key=${g.tool}
          data-cockpit-tool=${g.tool}
          onPointerDown=${(e) => startCardDrag(g, e)}
          onPointerMove=${moveCardDrag}
          onPointerUp=${endCardDrag}
          onPointerCancel=${endCardDrag}
          onClickCapture=${(e) => {
            if (!suppressCardClickRef.current) return;
            e.preventDefault();
            e.stopPropagation();
            suppressCardClickRef.current = false;
          }}
          class="relative group"
          style=${{ opacity: dragTool === g.tool ? 0.55 : 1, transition: "opacity 0.2s", cursor: dragTool === g.tool ? "grabbing" : "grab" }}>
          <${Gauge} g=${g} now=${now} sel=${sel===g} onSel=${()=>setSelTool(g.tool)} onRefreshTool=${flashRefresh} flashNonce=${flash.tool === g.tool ? flash.n : 0}/>
        </div>
      `)}
    </div>
    <${CockpitDetail} g=${sel} now=${now} burn=${burn}/>
  </div>`;
}

// ---- value v5 — the unified ledger (owner's design, 2026-07-04) ----
// ONE screen, one row per subscription, no view tabs: identity+cost ·
// 30-day output sparkline + volume · true cost $/hr · verdict — plus a
// synthesis line (auto, rule-based, honest) and an editable owner note.
// Page 1 answers "what do I use NOW"; this page answers "what do I KEEP".
// Verdicts still never come from rate-limit headroom (Decision #14).
const SUBCOST_KEY = "tokentool.subCost";
const SUBNOTE_KEY = "tokentool.subNotes";
const LEDGER_KEY = "tokentool.ledger"; // flexible dated entries per subscription (TT-036)
const LOCAL_ROW_KEYS_KEY = "tokentool.localRowKeys";
// `upgrade` (TT-049) takes the cyan already meaning "you have room to burn" —
// it is the same idea one level up: the plan, not the window, is the ceiling.
// Deliberately NOT orange/red; spending more on purpose is not a warning.
const VERDICT_COLOR = { keep: COLORS.ready, review: COLORS.conserve, collecting: COLORS.stale, free: COLORS.wallet, included: COLORS.reset, "cost-needed": COLORS.conserve, upgrade: COLORS.ignite };
// Settings row verdict signifier (Bible #36): fed by subscriptionVerdict alone,
// through its own glyph+color map — deliberately separate from VERDICT_COLOR,
// which still drives the chart/hero elsewhere on the row. Same shape as
// ultraStatusGlyph's map can carry an opposite meaning (⚡︎ = BURN there, KEEP
// here) and that is correct, not a collision — one engine per question.
// `included`/`cost-needed` are subscriptionsOf overrides, not verdicts the
// scorer itself returns, so per #36's letter ("nothing else") they get no
// symbol at all — the mark alone carries those rows.
// U+26A1 and U+2B06 are Emoji=Yes characters. VS15 asks for the text glyph,
// but if the font stack has no text presentation for them the system falls
// back to the colour emoji font, which paints its own yellow bolt and ignores
// the CSS colour entirely. Chrome resolved them; the app's webview did not,
// which is why this bolt was blue in a browser and yellow in Tokenburn.
// The three at-risk marks are drawn instead, so `color` is the only thing
// that decides what they look like. ✓ and ○ have no emoji form and stay text.
// keep and review wear Sean's own marks (2026-09-19): a flame-orange thumbs up
// and an ashy, burnt thumbs down, so the row says "worth it" or "look at this"
// and the KEEP bolt stops reading as Ultra's BURN bolt. The rest stay drawn.
const VERDICT_IMAGE = {
  keep: { src: "./vendor/brand/verdict-keep.png", label: "keep: this plan is earning its price" },
  review: { src: "./vendor/brand/verdict-review.png", label: "review: barely used against what it costs" },
};
const VERDICT_GLYPH = {
  keep: { path: "M62 2 12 82h32l-17 66 71-88H66L92 2Z", box: "0 0 110 150", color: "#00E5FF" },
  upgrade: { path: "M55 4 12 62h24v56h38V62h24L55 4Z", box: "0 0 110 130", color: "#00E5FF" },
  review: { path: "M55 6 2 122h106L55 6Zm-6 40h12v42H49V46Zm0 54h12v13H49v-13Z", box: "0 0 110 130", color: "#C084FC" },
  free: { path: "M8 62 28 42l18 18 48-48 20 20-68 68Z", box: "0 0 122 112", color: "#10b981" },
  collecting: { path: "M55 6 2 122h106L55 6Zm-6 40h12v42H49V46Zm0 54h12v13H49v-13Z", box: "0 0 110 130", color: "#C084FC" },
};
function DrawnVerdictMark({ kind, size=38 }) {
  const mark = VERDICT_GLYPH[kind];
  if (!mark?.path) return null;
  return html`<svg aria-hidden="true" width=${size} height=${size} viewBox=${mark.box}
    style=${{display:"block", flex:"0 0 auto", overflow:"visible"}}>
    <path d=${mark.path} fill=${mark.color}/>
  </svg>`;
}
function readSubCosts() {
  try {
    const data = JSON.parse(localStorage.getItem(SUBCOST_KEY)||"{}")||{};
    for (const key in data) {
      if (typeof data[key] === "number") data[key] = { price: data[key] };
    }
    return data;
  } catch { return {}; }
}

// Shared with CockpitDetail (the "Available now" tab) so a credit pool's
// runway fallback (ledgerWalletRunway) can read the same grants the Value
// tab's editor writes, without lifting ledger state up to the App shell.
function readLedger() {
  try { return JSON.parse(localStorage.getItem(LEDGER_KEY)||"{}")||{}; } catch { return {}; }
}

function readLocalRowKeys() {
  try { return JSON.parse(localStorage.getItem(LOCAL_ROW_KEYS_KEY)||"{}")||{}; } catch { return {}; }
}

function ledgerEntriesForRow(displayKey, toolNames = []) {
  const ledger = readLedger();
  const aliases = readLocalRowKeys();
  const stableKey = (toolNames || []).map((name) => aliases[name]).find((key) => key && ledger[key] != null);
  return ledger[stableKey] || ledger[displayKey] || [];
}

function SubIcons({ s, size=20 }){
  return html`<div class="flex items-center gap-1.5">${s.tools.map(t=>html`<${ToolIcon} key=${t} tool=${t} size=${size}/>`)}</div>`;
}

// 30 daily hands-on bars, colored by verdict; quiet days stay hairline-dark.
function Spark30({ bars, color, large=false, height }){
  if (!bars) return html`<span class="text-faint text-[12px]">collecting</span>`;
  const cap = sparkCap(bars.map(d=>d.minutes));
  const effectiveHeight = height ?? (large ? 82 : 30);
  return html`<div class=${large?"ultra-spark30":"flex items-end gap-[2px]"} style=${{height:effectiveHeight}}>
    ${bars.map(d=>{
      const overflow = d.minutes > cap;
      const h = overflow ? effectiveHeight : Math.max(2, Math.round(d.minutes/cap*effectiveHeight));
      return html`<div key=${d.day} title=${`${d.day} · ${(d.minutes/60).toFixed(1)}h · ${d.sessions} session${d.sessions===1?"":"s"}${overflow?" · off the chart, capped for scale":""}`}
        style=${{width:large?undefined:6,flex:large?"1 1 0":undefined,height:h,background:d.minutes>0?color:"#242426",
          borderTop: overflow ? "1px solid #E8E6E1" : undefined}}></div>`;
    })}
  </div>`;
}

function Heatmap30({ bars, endDay, color }) {
  const days = heatmapDays30(bars || [], endDay);
  const alphas = [0, 0.3, 0.52, 0.76, 1];
  return html`<div class="settings-heatmap-grid" role="img" aria-label="30-day activity heatmap">
    ${days.map((d) => {
      const tip = d.minutes === 0 && d.sessions > 0
        ? `${d.day} · ${d.sessions} active block${d.sessions === 1 ? "" : "s"}`
        : `${d.day} · ${(d.minutes / 60).toFixed(1)}h · ${d.sessions} session${d.sessions === 1 ? "" : "s"}`;
      return html`<span key=${d.day}
        class=${`settings-heatmap-cell ${d.level > 0 ? "is-on" : ""}`}
        title=${tip}
        style=${d.level > 0 ? { background: color, opacity: alphas[d.level] } : undefined}></span>`;
    })}
  </div>`;
}

function fmtTokenCount(n) {
  if (n == null || !isFinite(+n)) return null;
  const v = Number(n);
  if (v >= 1_000_000_000) return `${+(v / 1_000_000_000).toFixed(1)}B`;
  if (v >= 1_000_000) return `${+(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${+(v / 1_000).toFixed(1)}K`;
  return `${Math.round(v)}`;
}

// Auto-synthesis: an honest one-liner READ of the usage shape — pattern, not
// judgment. Never manufactures "drop it" from headroom or missing data.
export function synthesize(s, a, engagementReliable){
  if (!engagementReliable) return "activity feed not live yet; collecting, no verdict earned";
  if (s.cost == null && s.verdict === "free") return "free, nothing to decide";
  if (!a || s.days30 === 0) return "no hands-on use in the last 30 days";
  const total = a.days.reduce((n,d)=>n+d.minutes,0);
  const last7 = a.days.slice(-7).reduce((n,d)=>n+d.minutes,0);
  const daysTouched = s.days30;
  if (total > 0 && last7 === 0) return `gone quiet: ${daysTouched} active day${daysTouched===1?"":"s"} this month, none in the last week`;
  if (total > 0 && last7/total >= 0.6 && daysTouched > 2) return "usage concentrating into the last week, trending up, not fading";
  if (daysTouched >= 20) return `a daily driver: ${daysTouched} of the last 30 days`;
  return `steady: ${daysTouched} day${daysTouched===1?"":"s"} of the last 30, ${s.hours!=null?`${s.hours}h hands-on`:"hours collecting"}`;
}

// ---------------------------------------------------------------------------
// Renewal review card (TT-049). Consumes the queue migration 24 has been
// filling since July and that nothing has ever read.
//
// It shows SIGNALS, not a verdict: the pro/con evidence behind a renewal, so
// Sean decides. The signals come from subscriptionVerdict() — the same scorer
// the Value rows use — because two engines would eventually disagree on screen.
//
// Two honesty rules, both inherited from migration 24 and neither negotiable:
//   1. decide_renewal_review RECORDS a decision. It does not contact a
//      provider, change a plan, or move money. The copy must not imply it does.
//   2. Bible #34 — an App-Store-billed subscription is cancelled in iOS
//      Settings, never on the provider's website. managed_via carries that.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Restate step (TT-084). Owner ruling (Sean 2026-09-13): once a review is
// decided as Downgrade or Upgrade, ask for the plan, cycle, price and effective
// date and apply them, so True Cost stops charging the old price. Shared by the
// renewal card and the drawer's Plan tab so the two surfaces can never disagree
// about what a restatement is. It writes Tokenburn's ledger through
// restate_subscription_plan (migration 52) and never contacts a provider; every
// message it shows says so. `plans` is the provider's purchasable catalog;
// `server` is the subscriptions row when the caller has one (the drawer) and
// null on the card, where the queue row carries the same facts.
// ---------------------------------------------------------------------------
function RestatePlanStep({ review, server, plans, primaryTool, sb, today, onApplied, onLater }){
  const provider = review.provider ?? "the provider";
  const nameFor = (p) => defaultPlanName(review.provider, p, primaryTool ?? review.primary_tool);
  const [draft, setDraft] = useState(() => restateDraft({ review, server, plans, decision: review.decision, today, nameFor }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const choices = draft.choices;
  const preset = draft.planId ? choices.find(c => c.id === draft.planId) ?? null : null;
  const annual = draft.cadence === "annual";
  const unit = (c) => c === "annual" ? "yr" : "mo";
  const oldPrice = server?.price ?? review.price;
  const oldCadence = server?.cadence ?? review.cadence;
  const oldText = oldPrice != null ? `${settingsMoney(oldPrice)}/${unit(oldCadence)}` : "the old price";
  const pickPlan = (id) => {
    if (id === "custom") { setDraft(d => ({ ...d, planId: null, label: d.label || server?.label || review.label || "" })); return; }
    const p = choices.find(c => c.id === id);
    if (!p) return;
    const cadence = draft.cadence === "annual" && p.priceYr != null ? "annual" : "monthly";
    setDraft(d => ({ ...d, planId: p.id, label: nameFor(p), cadence,
      price: cadence === "annual" ? null : p.price, priceYr: cadence === "annual" ? p.priceYr : null }));
  };
  const setCadence = (cadence) => {
    if (cadence === "annual" && preset && preset.priceYr == null) return;
    setDraft(d => ({ ...d, cadence,
      price: cadence === "annual" ? null : (preset ? preset.price : (d.price ?? d.priceYr)),
      priceYr: cadence === "annual" ? (preset ? preset.priceYr : (d.priceYr ?? d.price)) : null }));
  };
  const apply = async () => {
    const price = numOrNull(annual ? draft.priceYr : draft.price);
    const label = String(draft.label ?? "").trim();
    const nothing = `Nothing was changed and nothing was sent to ${provider}.`;
    if (price == null || !isFinite(price) || price < 0) { setErr(`enter the price as a number. ${nothing}`); return; }
    if (!dateOrNull(draft.effectiveOn)) { setErr(`enter the effective date. ${nothing}`); return; }
    if (!preset && !label) { setErr(`a custom plan needs a name. ${nothing}`); return; }
    setBusy(true); setErr(""); setDone("");
    try {
      const conf = { planId: preset?.id ?? null, label: label || nameFor(preset), cadence: draft.cadence,
                     price: annual ? null : price, priceYr: annual ? price : null };
      const args = restatePlanArgs(review.review_id, conf, draft.effectiveOn, catalogAsOf(review.provider, conf.planId));
      const { error } = await sb.rpc("restate_subscription_plan", args);
      if (error) throw error;
      const newText = `${settingsMoney(price)}/${unit(draft.cadence)}`;
      const text = restateOutcome({ effectiveOn: draft.effectiveOn, today }) === "applied"
        ? `Ledger restated: ${review.label} is ${conf.label} at ${newText} from ${draft.effectiveOn}. Nothing was sent to ${provider}.`
        : `Scheduled: ${review.label} becomes ${conf.label} at ${newText} on ${draft.effectiveOn}. The ledger keeps ${oldText} until then. Nothing was sent to ${provider}.`;
      setBusy(false); setDone(text);
      onApplied?.(review.subscription_id, text);
    } catch (e) {
      setBusy(false);
      setErr(`couldn't restate the plan: ${e.message || "unknown error"}. ${nothing}`);
    }
  };
  const later = () => {
    onLater?.(review.subscription_id,
      `Recorded "${review.decision}" for ${review.label}. The ledger still says ${oldText}. Come back to this row's Plan tab once you have made the change with ${provider}. Nothing was sent to ${provider}.`);
  };
  return html`<div class="settings-restate flex flex-col gap-2">
    <div class="settings-band settings-restate-band" style=${{padding:"12px 14px"}}>
      <label class="settings-band-cell" style=${{flex:"0 0 200px"}}>
        <span class="settings-band-label">plan</span>
        <select value=${preset ? preset.id : "custom"} disabled=${busy} onChange=${e=>pickPlan(e.target.value)}>
          ${choices.map(c=>html`<option value=${c.id} key=${c.id}>${c.label}</option>`)}
        </select>
      </label>
      <label class="settings-band-cell" style=${{flex:"0 0 170px"}}>
        <span class="settings-band-label">name</span>
        <input value=${draft.label ?? ""} disabled=${busy} onChange=${e=>{ const v = e.target.value; setDraft(d=>({...d, label:v})); }}/>
      </label>
      <div class="settings-band-cell" style=${{flex:"0 0 108px"}}>
        <span class="settings-band-label">cycle</span>
        <div class="settings-adjust-cadence settings-restate-cadence" role="group" aria-label="cadence">
          <button class=${annual ? "" : "is-active"} aria-pressed=${!annual} disabled=${busy} onClick=${()=>setCadence("monthly")}>MO</button>
          <button class=${annual ? "is-active" : ""} aria-pressed=${annual} disabled=${busy || !!(preset && preset.priceYr == null)}
            title=${preset && preset.priceYr == null ? "this plan has no yearly price in the catalog" : ""}
            onClick=${()=>setCadence("annual")}>YR</button>
        </div>
      </div>
      <label class="settings-band-cell" style=${{flex:"0 0 150px"}}>
        <span class="settings-band-label">price</span>
        <span class="mono settings-adjust-money"><span>$</span><input value=${(annual ? draft.priceYr : draft.price) ?? ""} disabled=${busy}
          onChange=${e=>{ const v = e.target.value; setDraft(d=>annual?{...d, priceYr:v}:{...d, price:v}); }}/><span>/${unit(draft.cadence)}</span></span>
      </label>
      <label class="settings-band-cell" style=${{flex:"0 0 150px"}}>
        <span class="settings-band-label">effective</span>
        <input type="date" value=${draft.effectiveOn ?? ""} disabled=${busy} onChange=${e=>{ const v = e.target.value; setDraft(d=>({...d, effectiveOn:v})); }}/>
      </label>
      <div class="settings-band-spacer"></div>
      <div class="settings-band-cell settings-band-actions">
        <span class="settings-band-label">update</span>
        <div class="settings-plan-actions">
          <button class="settings-plan-action" disabled=${busy} title="Writes the plan change into Tokenburn's ledger from the effective date. It never contacts the provider." onClick=${apply}>${busy ? "applying" : "Apply"}</button>
          <button class="settings-plan-action" disabled=${busy} title="Keep the decision recorded and update the plan from this row's Plan tab later." onClick=${later}>Later</button>
        </div>
      </div>
    </div>
    <div class="text-[12px] text-faint">Applies from the effective date: every day before it keeps the old price, every day from it carries the new one. A future date schedules it and the ledger rolls that day. This writes Tokenburn's ledger only; it never contacts ${provider}.</div>
    ${err ? html`<div class="text-[12px] px-3 py-2 border" style=${{color:COLORS.conserve, borderColor:COLORS.conserve+"55", background:COLORS.conserve+"11"}}>${err}</div>` : null}
    ${done ? html`<div class="text-[12px]" style=${{color:COLORS.ready}}>${done}</div>` : null}
  </div>`;
}

const DECISIONS = [
  { id: "keep",      label: "Keep",      hint: "renew as-is" },
  { id: "upgrade",   label: "Upgrade",   hint: "the tier is the constraint" },
  { id: "downgrade", label: "Downgrade", hint: "a smaller tier covers it" },
  { id: "cancel",    label: "Cancel",    hint: "stop paying for it" },
];
// Renewal decision (TT-087). Owner ruling (Sean 2026-09-14): the decision
// lives inside the expanded row, not on a card below the fold. When a review is
// due, this block heads the row's Plan tab: the signals, then Keep, Upgrade,
// Downgrade, Cancel. Keep records and clears the mark; Cancel records, then
// ends the plan in this ledger behind an End it step (Sean 2026-09-19); Upgrade and
// Downgrade record and the restate step (TT-084) appears beneath on the reload
// that acknowledges the review, since needsRestatement then holds. Settings is
// active tools plus the picker, nothing else.
//
// Two honesty rules, both inherited from migration 24 and neither negotiable:
//   1. decide_renewal_review RECORDS a decision. It does not contact a
//      provider, change a plan, or move money. The copy must not imply it does.
//   2. Bible #34: an App-Store-billed subscription is cancelled in iOS
//      Settings, never on the provider's website. managed_via carries that.
function RenewalDecision({ review, siblings, row, grants, peers, sb, onChanged, onEndPlan }){
  const [busy, setBusy] = useState("");
  const [endArmed, setEndArmed] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const r = review;
  const cost = r.price != null ? +r.price : (row?.cost ?? null);
  const { verdict, signals } = subscriptionVerdict({
    cost,
    activeDays: row?.days30 ?? 0,
    hours: row?.hours ?? null,
    perHr: row?.perHr ?? null,
    ceilingPct: row?.ceilingPct ?? null,
    confidence: row?.confidence ?? null,
    cycles: row?.cycles ?? 0,
    engagementReliable: true,
    purchases: (grants || []).filter(g => g.origin === "purchase"),
    peers, label: r.label, selfId: r.subscription_id,
  });
  const tone = VERDICT_COLOR[verdict] ?? COLORS.dim;
  const apple = r.managed_via === "apple_app_store";
  const site = r.primary_tool ? visitUrlFor(r.primary_tool) : null;
  const provider = r.provider ?? "the provider";
  const when = r.is_overdue
    ? `renewal passed ${fmtDateOnly(r.renewal_on)} (decision still open)`
    : `renews ${fmtDateOnly(r.renewal_on)} · ${r.days_until_renewal} day${r.days_until_renewal === 1 ? "" : "s"}`;
  const decide = async (decision) => {
    setBusy(decision); setErr(""); setDone("");
    try {
      // One answer per renewal, not per row: migration 24 raises a t-7 and a
      // t-1 review for the same charge, and when both are due the second would
      // ask the same question again the moment the first was answered. Every
      // pending sibling with this renewal_on takes the same decision.
      const targets = [r, ...(siblings || []).filter(x => x.review_id !== r.review_id && x.status === "pending" && x.renewal_on === r.renewal_on)];
      for (const t of targets) {
        const { error } = await sb.rpc("decide_renewal_review", { p_review_id: t.review_id, p_decision: decision });
        if (error) throw error;
      }
      // Cancel is the one decision that also acts on the ledger (Sean
      // 2026-09-19): it ends the plan here exactly as the band's Cancel does.
      // It still never contacts the provider, and the copy says so.
      if (decision === "cancel" && onEndPlan && !(await onEndPlan()))
        throw new Error("the decision was recorded but the plan was not ended; use Cancel on the band below");
      // Deliberately past-tense about the RECORD, not about the subscription.
      setDone(decision === "cancel"
        ? `Recorded "cancel" and ended ${r.label} in Tokenburn from today. Nothing was sent to ${provider}: you still cancel it there.`
        : decision === "downgrade" || decision === "upgrade"
        ? `Recorded "${decision}" for ${r.label}. Nothing was sent to ${provider}: you still make the change there. Once you have, restate the plan below so True Cost stays right.`
        : `Recorded "${decision}" for ${r.label}. Tokenburn never contacts ${provider}; make any billing change there directly.`);
      onChanged?.();
    } catch (e) { setErr(`couldn't record that decision: ${e.message || "unknown error"}`); }
    setBusy("");
  };
  const badge = verdict === "collecting"
    ? html`<${DrawnVerdictMark} kind="collecting" size=${28}/>`
    : html`<span class="mono" style=${{display:"inline-flex", alignItems:"center", gap:7, fontSize:13, fontWeight:700, letterSpacing:".12em",
                                textTransform:"uppercase", padding:"3px 10px", borderRadius:999, color:tone,
                                background:tone+"24", border:`1px solid ${tone}6b`, whiteSpace:"nowrap"}}>
        <span style=${{width:7, height:7, borderRadius:"50%", background:"currentColor", display:"inline-block"}}></span>${verdict}
      </span>`;
  return html`<div class="settings-plan-intent settings-renewal-due flex flex-col gap-2.5 border-l-2 pl-2.5 py-2"
    style=${{borderColor: r.is_overdue ? COLORS.conserve : COLORS.heat, background:"rgba(252,128,0,.05)"}}>
    <div style=${{display:"flex", alignItems:"baseline", gap:12, flexWrap:"wrap"}}>
      <span class="text-[12px] tracking-[.24em] uppercase text-dim">Renewal to decide</span>
      ${badge}
      <span class="mono text-dim" style=${{fontSize:15}}><b class="text-ink font-semibold">${settingsMoney(cost)}</b>/${r.cadence === "annual" ? "yr" : "mo"} · ${when}</span>
      ${r.is_overdue ? html`<span class="mono" style=${{fontSize:13, color:COLORS.conserve}}>to decide</span>` : null}
    </div>
    ${signals.length ? html`<div style=${{display:"flex", flexDirection:"column", gap:5}}>
      ${signals.map(sg => html`<div key=${sg.key} style=${{display:"flex", gap:10, alignItems:"flex-start"}}>
        <span class="mono font-bold" style=${{fontSize:14, lineHeight:1.45, flex:"0 0 auto",
              color: sg.tone === "pro" ? COLORS.ready : COLORS.conserve}}>${sg.tone === "pro" ? "+" : "−"}</span>
        <span style=${{fontSize:14, lineHeight:1.45, color:"#c9c9cf"}}>${sg.text}</span>
      </div>`)}
    </div>` : html`<div class="text-faint" style=${{fontSize:14}}>No signals yet. Not enough measured use behind this plan to argue either way.</div>`}
    <div style=${{display:"flex", alignItems:"center", gap:9, flexWrap:"wrap"}}>
      ${DECISIONS.map(d => html`<button key=${d.id} title=${d.hint} disabled=${!!busy}
        onClick=${()=>{ if (d.id === "cancel") { setEndArmed(true); return; } setEndArmed(false); decide(d.id); }}
        class="mono uppercase tracking-[.1em]"
        style=${{fontSize:13, fontWeight:700, padding:"7px 13px", borderRadius:7, cursor: busy ? "default" : "pointer",
                 color: d.id === verdict ? tone : COLORS.dim,
                 background: d.id === verdict ? tone+"1f" : "transparent",
                 border:`1px solid ${d.id === verdict ? tone+"7a" : "#3f3f46"}`, opacity: busy ? .5 : 1}}>
        ${busy === d.id ? "…" : d.label}
      </button>`)}
      <span class="text-faint" style=${{fontSize:13, marginLeft:4}}>records your decision; Cancel also ends the plan here. Nothing is sent to ${provider}.</span>
    </div>
    ${endArmed ? html`<div class="settings-band" style=${{padding:0, border:0, background:"transparent"}}><div class="settings-plan-actions" style=${{alignItems:"center"}}>
      <span class="text-dim" style=${{fontSize:13}}>Ends ${r.label} from today and closes its period. Nothing is deleted, and Reactivate undoes it.</span>
      <button class="settings-plan-action is-end" disabled=${!!busy}
        onClick=${async ()=>{ await decide("cancel"); setEndArmed(false); }}>${busy==="cancel"?"ending…":"End it"}</button>
      <button class="settings-plan-action" disabled=${!!busy} onClick=${()=>setEndArmed(false)}>Go back</button>
    </div></div>` : null}
    <div class="text-faint" style=${{fontSize:13}}>
      ${apple
        ? html`Billed through Apple. Cancel or change it in <b class="text-dim">iOS Settings → Subscriptions</b>, not on ${provider}'s site.`
        : site
          ? html`Manage it at <a href=${site} class="hover:underline text-dim"
              onClick=${(e)=>{e.preventDefault(); openSite(site);}}>${site.replace(/^https:\/\//, "")}</a>.`
          : html`Manage it with ${provider} directly.`}
    </div>
    ${err ? html`<div class="text-[12px] px-3 py-2 border" style=${{color:COLORS.conserve, borderColor:COLORS.conserve+"55", background:COLORS.conserve+"11"}}>${err}</div>` : null}
    ${done ? html`<div class="text-[12px]" style=${{color:COLORS.ready}}>${done}</div>` : null}
  </div>`;
}

function ValueReport({ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionPeriods, subscriptionWindowCost, renewals, creditGrants, ultraPlacement, ingestionSources, observations, slugByToolId, now, sb, onChanged, focusSubscription, onFocusConsumed, routeState, onRouteStateChange }){
  const settingsByName = keyByName(settings, tools);
  const waste = cycleWaste != null ? wasteStats(cycleWaste) : null;
  const wasteByTool = waste ? Object.fromEntries(waste.tools.map(t=>[t.tool, t])) : {};
  // Subscription cost (TT-041 step 4). Precedence, strongest first:
  //   1. the `subscriptions` table   — the source of truth once migration 21 is
  //                                    applied and a row covers these tools
  //   2. localStorage tokentool.subCost — the store this tab used to own; still
  //                                    the fallback, and still MIRRORED on every
  //                                    write so Ultra (which reads it directly)
  //                                    keeps working untouched
  //   3. tool_settings.monthly_cost  — the original per-tool seed
  //
  // The mirror is deliberate and temporary. Ultra is the daily cockpit and is
  // not being modified this session; when a single shared resolver replaces all
  // three merge sites, the mirror is what gets removed.
  const [subCosts, setSubCosts] = useState(() => readSubCosts());
  const [stagedKeys, setStagedKeys] = useState(() => new Set());
  const subIndex = useMemo(
    () => indexSubscriptions(subscriptions || [], subscriptionTools || [], tools || []),
    [subscriptions, subscriptionTools, tools]);
  const subsLive = Array.isArray(subscriptions);
  const seedFor = (toolNames) => { let m=null; for (const t of toolNames){ const c=settingsByName[t]?.monthly_cost; if(c!=null) m=Math.max(m??0,+c);} return m; };
  // Time-weighted true cost (TT-048 step 2): what a tool's subscription
  // actually cost across the trailing 30-day window, prorated over any
  // subscription_periods it spans — not what it costs TODAY applied flatly
  // across the whole window. Falls back to tool_settings.monthly_cost (the
  // pre-migration-32 flat rate) when the RPC has nothing for this tool yet
  // (row not server-backed, or the call failed) — same "absent = fall back,
  // never guess" posture as the rest of this loader.
  const windowCostForTool = (toolName) => {
    const sub = subIndex.byToolName.get(toolName);
    const win = sub ? subscriptionWindowCost?.[sub.id] : null;
    return win != null ? win : (settingsByName[toolName]?.monthly_cost ?? null);
  };
  const windowSettingsByName = useMemo(
    () => Object.fromEntries((tools || []).map(t => [t.name, { monthly_cost: windowCostForTool(t.name) }])),
    [tools, subIndex, subscriptionWindowCost, settings]);
  // engagement per TOOL: real activity (local session logs) first; daily_burn
  // presence as the fallback when migration 13 isn't applied yet.
  // This was a hand-rolled copy of engagementByTool, and being a copy is how it
  // kept counting 31 days after the shared one was meant to be fixed. It feeds
  // subscriptionVerdict, so its count is what printed "You lean on it — 31 of
  // the last 30 days". One implementation now, bounded by nowMs.
  const engagement = useMemo(()=>{
    if (activity && activity.length) return engagementByTool(activity, rollups, now.getTime(), { days: 30 });
    if (burn == null) return {};
    const toolByBucket = {};
    rollups.forEach(r => (r.buckets||[]).forEach(b => { if (b.bucket_id) toolByBucket[b.bucket_id] = r.tool; }));
    const rows = burn.map(x => ({ ...x, tool_name: toolByBucket[x.bucket_id] })).filter(x => x.tool_name);
    return dollarPerActiveDay(windowSettingsByName, rows, now.getTime(), { days: 30 });
  }, [activity, burn, rollups, windowSettingsByName]);

  // Engagement is trustworthy only once the activity table (migration 13) is
  // feeding — the daily_burn fallback misses tools whose burn feed is off, so
  // verdicts stay "collecting" rather than wrongly flagging (e.g.) Claude.
  const engagementReliable = !!(activity && activity.length);
  // TT-058: rows key on the subscription id through subIndex; a tool the
  // index cannot place keeps the provider·plan text key as its fallback.
  const raw = subscriptionsOf(rollups, { engagement, waste: wasteByTool, engagementReliable, burn, subIndex });
  // Server row per client key, resolved through TOOL NAMES so a plan rename
  // (migration 23 renamed ChatGPT's) cannot break the link.
  const resolveSubFor = (s) => (subsLive ? resolveSubscription(s, subIndex) : { sub: null, status: "unwritable" });
  const serverSubFor = (s) => resolveSubFor(s).sub;
  const localKeyFor = (s) => subscriptionStorageKey(s, serverSubFor(s), tools);
  const storedFor = (record, s) => {
    const stableKey = localKeyFor(s);
    if (stableKey && Object.prototype.hasOwnProperty.call(record || {}, stableKey)) return record[stableKey];
    return record?.[s.key];
  };
  // The server conf wins, but credits/creditCost/metered have no column in
  // `subscriptions`, so they are merged back from the local store rather than
  // vanishing the moment a row goes server-backed.
  const confFor = (s) => {
    const stableKey = localKeyFor(s);
    const local = normalizeConf(storedFor(subCosts, s));
    const server = serverSubFor(s);
    if (!server) return (stableKey in subCosts || s.key in subCosts) ? local : seedFor(s.tools);
    // TT-048 step 2: the server conf's price/priceYr is today's rate, applied
    // flatly across the window — exactly the restatement migration 32 exists
    // to stop. withWindowCost swaps in the time-weighted window sum when the
    // RPC returned one, the same swap Ultra makes (TT-096).
    const base = withWindowCost(confFromSubscription(server), server, subscriptionWindowCost);
    return subscriptionDisplayConf(base, local, {
      staged: stagedKeys.has(stableKey),
      extraFields: NON_SUBSCRIPTION_FIELDS,
    });
  };
  const costs = {};
  raw.forEach(s => { costs[s.key] = confFor(s); });
  const subs = subscriptionsOf(rollups, { costs, engagement, waste: wasteByTool, engagementReliable, burn, subIndex });
  const [saveErr, setSaveErr] = useState("");

  // Every write goes to `subscriptions` when a row backs this key, AND mirrors
  // to localStorage. The mirror is what keeps Ultra correct without touching it:
  // it still reads tokentool.subCost directly and never learns the table exists.
  //
  // Local writes first, unconditionally, so the UI stays responsive and a failed
  // network call can never lose an edit — the server write is a follow-up, and
  // its failure surfaces rather than reverting what was typed.
  const writeLocal = (s, patch) => {
    const key = localKeyFor(s);
    const migrated = rekeyLocalRecord(subCosts, s.key, key);
    const prev = typeof migrated[key] === "object" ? migrated[key] : {};
    const next = { ...migrated, [key]: patch == null ? {} : { ...prev, ...patch } };
    setSubCosts(next); localStorage.setItem(SUBCOST_KEY, JSON.stringify(next));
    setStagedKeys((keys) => new Set(keys).add(key));
    return next[key];
  };
  // TT-084: after a restatement the server row is the truth, and the local
  // draft would layer the old plan and price straight back over it
  // (planEditorSeed reads local over server). Drop the plan fields so the
  // editor reseeds from the server; keep the fields the table has no column
  // for, which live only here.
  const dropLocalDraft = (s) => {
    const key = localKeyFor(s);
    const migrated = rekeyLocalRecord(subCosts, s.key, key);
    const prev = migrated[key] && typeof migrated[key] === "object" ? migrated[key] : {};
    const kept = {};
    for (const f of NON_SUBSCRIPTION_FIELDS) if (prev[f] != null) kept[f] = prev[f];
    const next = { ...migrated, [key]: kept };
    setSubCosts(next); localStorage.setItem(SUBCOST_KEY, JSON.stringify(next));
    setStagedKeys((keys) => { const rest = new Set(keys); rest.delete(key); return rest; });
  };
  const onRestated = (subId) => {
    const s = raw.find(x => serverSubFor(x)?.id === subId);
    if (s) dropLocalDraft(s);
    onChanged?.();
  };
  // The drawer's restate block: Later hides it for this row until the next
  // reload (ledgerRow is not a component, so the flag lives here), and the
  // outcome line stays on the row after the block itself has gone.
  const [restateCollapsed, setRestateCollapsed] = useState(() => new Set());
  const [restateNote, setRestateNote] = useState(null);
  const pushToServer = async (s, conf, intent) => {
    if (!sb) return;
    const { sub: server, status } = resolveSubFor(s);
    try {
      if (server) {
        // Existing tool with a server subscription already: update in place,
        // unchanged from before this fix.
        const complete = completeSubscriptionDraft(server, conf);
        const args = subscriptionPlanChangeArgs(server.id, {
          ...complete,
          label: complete.label || server.label || s.plan || s.provider,
        }, intent || "change", catalogAsOf(s.provider, complete.planId));
        const { error } = await sb.rpc("update_subscription_plan", args);
        if (error) throw error;
      } else if (status === "unmatched") {
        // Tool exists (instantiate_tool ran, e.g. the helper CLI's
        // --instantiate) but never got a subscription row (onboard_subscription
        // never ran for it) — attach one now instead of silently staying
        // local-only forever.
        const toolIds = toolIdsForClientSub(s, subIndex);
        if (toolIds.length !== (s.tools || []).length) return; // a tool name didn't resolve (stale prop): stay local-only, no partial attach
        const label = String(conf?.label || "").trim();
        if (!label) return; // Clear, or a cadence/price tweak before any plan was ever picked: nothing to create, stay silent exactly as today
        const args = attachSubscriptionArgs(toolIds, { ...conf, label }, catalogAsOf(s.provider, conf?.planId));
        const { error } = await sb.rpc("attach_subscription_to_tools", args);
        if (error) throw error;
      } else {
        return; // 'split' or 'unwritable': local-only, unchanged — out of scope
      }
      setSaveErr("");
      setDrawerStatus({ kind: "ok", text: "Plan saved." });
      setStagedKeys((keys) => { const next = new Set(keys); next.delete(localKeyFor(s)); return next; });
      onChanged?.();
    } catch (e) { setSaveErr(`Plan not saved to the server: ${e.message||"unknown error"}. Your draft is still here.`); }
  };
  // ---- TT-048: which edits fork plan history ----
  // Only price, plan and cadence change what a subscription COST, so only they
  // can fork a period. A start date or a note cannot, and is pushed straight
  // through exactly as before — asking about them would be noise.
  const materialDiff = (s, conf) => {
    const server = serverSubFor(s);
    if (!server) return false;                       // local-only row: nothing to fork
    const complete = completeSubscriptionDraft(server, conf);
    const patch = subscriptionPatchFromConf(complete, { catalogAsOf: complete.catalogAsOf ?? catalogAsOf(s.provider, complete.planId) });
    const num = (v) => (v == null || v === "") ? null : Number(v);
    return num(patch.price) !== num(server.price)
        || (patch.cadence || null) !== (server.cadence || null)
        || (patch.catalog_plan_id != null && patch.catalog_plan_id !== server.catalog_plan_id);
  };
  // Staged, not blocked: writeLocal has already run, so nothing typed is ever
  // lost. What waits is only the SERVER write, which is the one that writes
  // history — and it waits exactly as long as it takes to say which kind of
  // edit this was.
  const [pendingIntent, setPendingIntent] = useState(null);
  const pushOrAsk = (s, conf) => {
    if (!s) return;
    const server = serverSubFor(s);
    // Editing an already-canceled subscription amends historical details without
    // prompting to fork a new active period.
    if (server?.status === "canceled") {
      pushToServer(s, conf, "correction");
      return;
    }
    if (materialDiff(s, conf)) {
      setPendingIntent({ key: localKeyFor(s), conf, fromPrice: server?.price ?? null });
      return;
    }
    // A rename is material to the DB trigger even though it is not material
    // here — migration 32 lists `label` alongside price and cadence, so left
    // to the default intent it closes the open period and opens a new one
    // stamped 'price_change' at a price that never moved. It changes the name,
    // not the charge, so it amends the open period instead. No prompt: there
    // is no change-or-correction question to ask about a name.
    const intent = server ? planEditIntent(server, completeSubscriptionDraft(server, conf)) : null;
    pushToServer(s, conf, intent);
  };
  const commitIntent = (intent) => {
    const pend = pendingIntent;
    if (!pend) return;
    setPendingIntent(null);
    const s = raw.find(x => localKeyFor(x) === pend.key);
    if (s) pushToServer(s, pend.conf, intent);
  };

  // Inline plan editor (the one-page fold): pick a plan on the Value row itself.
  // patch=null clears the plan.
  const updateCost = (key, patch) => {
    const s = raw.find(x => x.key === key);
    if (!s) return;
    const conf = writeLocal(s, patch);
    if (patch == null) { pushToServer(s, {}); return; }   // clearing a plan is not a price history event
    pushOrAsk(s, conf);
  };
  // TT-060: a typed field stages on every keystroke and commits on blur.
  // updateCost pushes to the server on every call, so binding it to a text
  // input's onChange re-armed the change-vs-correction prompt on each
  // character and could send an intermediate number — the "2" on the way to
  // "250" — as a real price change, forking the period chain against it. The
  // credits editor already separates typing from saving; this is the same
  // split for the plan fields.
  const stageCost = (key, patch) => {
    const s = raw.find(x => x.key === key);
    if (s) writeLocal(s, patch);
  };
  const commitCost = (key) => {
    const s = raw.find(x => x.key === key);
    if (!s) return;
    const stored = storedFor(subCosts, s);
    pushOrAsk(s, typeof stored === "object" ? stored : (stored != null ? { price: stored } : {}));
  };
  const [openKey, setOpenKey] = useState(() => routeState?.openKey ?? null);
  const [drawerTab, setDrawerTab] = useState(() => routeState?.drawerTab || "plan");
  const [drawerStatus, setDrawerStatus] = useState(null);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogFeed, setCatalogFeed] = useState("all");
  const settingsListRef = useRef(null);
  const settingsScrollRef = useRef(0);
  const closeWorkspace = () => {
    setDrawerStatus(null);
    setEntryDraft({ rollover: true, date: localDateISO() });
    setEntryErrors({});
    setPendingIntent(null);
    closeSettingsWorkspace({
      listRef: settingsListRef,
      scrollRef: settingsScrollRef,
      setPlanEditKey,
      setOpenKey,
      requestFrame: requestAnimationFrame,
    });
  };
  const openRow = (localKey, tabName = "plan") => {
    setDrawerTab(tabName);
    setDrawerStatus(null);
    setEntryDraft({ rollover: true, date: localDateISO() });
    setEntryErrors({});
    setPendingIntent(null);
    if (openKey === localKey) {
      closeWorkspace();
      return;
    }
    openSettingsWorkspace({
      localKey,
      listRef: settingsListRef,
      scrollRef: settingsScrollRef,
      setPlanEditKey,
      setOpenKey,
      requestFrame: (cb) => requestAnimationFrame(() => {
        const el = settingsListRef.current?.querySelector?.(`[data-value-key="${CSS?.escape ? CSS.escape(localKey) : localKey}"]`);
        if (el?.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
        else cb?.();
      }),
    });
  };
  useEffect(() => {
    if (!openKey) return;
    const onKey = (e) => { if (e.key === "Escape") closeWorkspace(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openKey]);
  const [planEditKey, setPlanEditKey] = useState(null); // which drawer's plan controls are unfolded (drawer Edit button)
  // activity roll-ups per subscription: 30 daily bars + 30-day totals, keyed
  // the same way subs is (subIndex), or the bars would never find their row.
  const actBySub = useMemo(()=> activity && activity.length ? activityBySubscription(activity, rollups, now.getTime(), { days:30, subIndex }) : null, [activity, rollups, subIndex]);
  const tokBySub = useMemo(()=> tokenUsage && tokenUsage.length ? tokenUsageBySubscription(tokenUsage, rollups, now.getTime(), { days:30, subIndex }) : null, [tokenUsage, rollups, subIndex]);
  // For the off-Ultra overflow ring: null when placement is automatic (no
  // explicit list, so no tool is really "off"), else a Map of on-dashboard
  // tool names.
  const ultraPlacementMap = useMemo(() => ultraPlacementByName(ultraPlacement, tools), [ultraPlacement, tools]);

  const activeBuiltRows = subs.map(s=>{
    const a = actBySub?.[s.key] ?? null;
    const tv = tokBySub?.[s.key]?.totals ?? null;
    const days30 = a ? a.totals.activeDays : s.activeDays;
    const hours = a ? +(a.totals.minutes/60).toFixed(1) : null;
    const convos = a ? a.totals.sessions : null;
    const projects = a ? a.totals.projects : null;
    const perDay = s.cost!=null && days30>0 ? +(s.cost/days30).toFixed(2) : null;
    const perHr = s.cost!=null && hours>0 ? +(s.cost/hours).toFixed(2) : null;
    return { ...s, days30, hours, convos, projects, perDay, perHr, bars:a?.days??null, act:a, tokenUsage:tv };
  });
  const existingSubIds = new Set(activeBuiltRows.map((r) => serverSubFor(r)?.id).filter(Boolean));
  const syntheticArchived = subsLive ? archivedSubscriptionRows({
    subscriptions,
    subscriptionTools,
    tools,
    existingSubIds,
  }) : [];
  const rows = [...activeBuiltRows, ...syntheticArchived];
  const [valueOrder, setValueOrder] = useState(() => readOrder(VALUE_ORDER_KEY));
  const orderedRows = applyOrder(rows, valueOrder, localKeyFor);
  const { active: activeRows, archived: archivedRows } = partitionSubscriptions(
    orderedRows,
    (row) => serverSubFor(row)?.status === "canceled",
  );
  const [settingsTab, setSettingsTab] = useState(() => {
    if (routeState?.settingsTab) return routeState.settingsTab;
    return activeRows.length === 0 && archivedRows.length === 0 ? "add" : "active";
  });
  const [tabTouched, setTabTouched] = useState(() => !!routeState?.settingsTab);
  useEffect(() => {
    if (!tabTouched && activeRows.length === 0 && archivedRows.length === 0) setSettingsTab("add");
  }, [activeRows.length, archivedRows.length, tabTouched]);
  useEffect(() => {
    onRouteStateChange?.({ settingsTab, openKey, drawerTab });
  }, [settingsTab, openKey, drawerTab]);
  const selectSettingsTab = (next) => {
    setTabTouched(true);
    setSettingsTab(next);
    if (next === "add") closeWorkspace();
  };
  const moveRowBy = (localKey, delta) => {
    const idx = activeRows.findIndex((r) => localKeyFor(r) === localKey);
    const toIdx = idx + delta;
    if (idx < 0 || toIdx < 0 || toIdx >= activeRows.length) return;
    moveValueRow(localKey, localKeyFor(activeRows[toIdx]));
  };
  // Nothing tracked yet? Then the headroom note talks about rows that do not
  // exist. Sending someone here from the setup guide's "Open Settings" should
  // land straight on "Add a tool" until the first tool is added.
  const hasLedger = activeRows.length > 0 || archivedRows.length > 0;

  // ---- renewal card inputs (TT-049) ----
  // The queue keys on subscriptions.id; the Value rows key on provider·plan.
  // serverSubFor already bridges the two (through tool NAMES, so a plan rename
  // cannot break the link), so reuse it rather than matching on labels.
  const rowsBySubId = useMemo(() => {
    const m = {};
    for (const s of rows) { const srv = serverSubFor(s); if (srv) m[srv.id] = s; }
    return m;
  }, [rows, subIndex, subsLive]);
  // Renewal marks on the hero (TT-083), the same selector Ultra uses.
  const marks = useMemo(() => renewalMarks(renewals), [renewals]);
  // A mark's click from Ultra arrives as focusSubscription. ValueReport mounts
  // fresh on the tab switch, so this runs on first render with the rows already
  // built. A subscription the ledger cannot place (unmatched, unwritable) lands
  // on the resting list, where the renewal card still shows it. Consumed either
  // way so it cannot re-fire.
  useEffect(() => {
    if (!focusSubscription) return;
    const row = rowsBySubId[focusSubscription.subscriptionId];
    if (row) openRow(localKeyFor(row));
    onFocusConsumed?.();
  }, [focusSubscription?.n, rowsBySubId]);
  const grantsBySubId = useMemo(() => {
    const m = {};
    for (const g of creditGrants || []) (m[g.subscription_id] ?? (m[g.subscription_id] = [])).push(g);
    return m;
  }, [creditGrants]);
  // Peers for the "eclipsing" signal: every OTHER paid plan and how quiet it is.
  // Labelled by TOOL, not plan — Agent Opus's plan string is literally "Max
  // plan", which in a sentence about quiet tools reads as nobody in particular.
  // `id` is what excludes a plan from its own peer list (see renewalSignals).
  const renewalPeers = useMemo(() => rows
    .filter(s => s.cost)
    .map(s => ({ id: serverSubFor(s)?.id ?? null, label: s.tools?.[0] || s.plan || s.provider || s.key,
                 cost: s.cost, activeDays: s.days30 ?? 0 })), [rows, subIndex, subsLive]);
  const [valueDragKey, setValueDragKey] = useState(null);
  const [valueDragOverKey, setValueDragOverKey] = useState(null);
  const valueDragRef = useRef(null);
  const moveValueRow = (fromKey, toKey) => {
    const next = movedOrder(rows, valueOrder, localKeyFor, fromKey, toKey);
    setValueOrder(next);
    writeOrder(VALUE_ORDER_KEY, next);
  };
  const valueRowAtPoint = (x, y) =>
    document.elementFromPoint(x, y)?.closest?.("[data-value-key]") ?? null;
  const startValueDrag = (key, e) => {
    const handle = e.target.closest?.(".value-drag-handle");
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    valueDragRef.current = {
      key,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      pointerId: e.pointerId,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };
  const moveValueDrag = (e) => {
    const d = valueDragRef.current;
    if (!d) return;
    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.dragging && dist < 6) return;
    d.dragging = true;
    setValueDragKey(d.key);
    e.preventDefault();
    const cards = [...(settingsListRef.current?.querySelectorAll?.("[data-value-key]") || [])];
    const targetEl = cards.find((el) => {
      const r = el.getBoundingClientRect();
      return e.clientY >= r.top && e.clientY <= r.bottom;
    }) || valueRowAtPoint(e.clientX, e.clientY);
    const overKey = targetEl?.dataset?.valueKey;
    if (overKey && overKey !== d.key) {
      const r = targetEl.getBoundingClientRect();
      const fromIdx = cards.findIndex((el) => el.dataset?.valueKey === d.key);
      const toIdx = cards.indexOf(targetEl);
      const midY = r.top + r.height / 2;
      if ((fromIdx < toIdx && e.clientY >= midY) || (fromIdx > toIdx && e.clientY <= midY) || fromIdx < 0) {
        moveValueRow(d.key, overKey);
      }
    }
  };
  const endValueDrag = () => {
    if (!valueDragRef.current) return;
    valueDragRef.current = null;
    setValueDragKey(null);
    setValueDragOverKey(null);
  };

  // owner notes: the subjective half of the keep/drop call, persisted like
  // subCosts (client-side, same key style — migrate both to a table if
  // multi-device ever matters).
  const [notes, setNotes] = useState(() => { try { return JSON.parse(localStorage.getItem(SUBNOTE_KEY)||"{}")||{}; } catch { return {}; } });
  const [noteDrafts, setNoteDrafts] = useState(() => ({}));
  // Every key this row's local records may sit under from before the current
  // stable key, each with the tool it was written for: the alias the last
  // migration left per tool, the bare tools:<id> key an unwritable row used,
  // and each rollup's own pre-TT-058 provider·plan text key (a shared charge
  // has more than one: Gemini's and Flow's). Recent stable keys come first so
  // a first-wins record migration keeps the newest draft.
  const priorSourcesFor = (s, aliases) => {
    const out = [];
    for (const toolName of s.tools || []) {
      if (aliases[toolName]) out.push({ key: aliases[toolName], tool: toolName });
      const id = subIndex.toolIdByName.get(toolName);
      if (id) out.push({ key: `tools:${id}`, tool: toolName });
    }
    for (const r of s.rollups || []) out.push({ key: subscriptionMetaForRollup(r).key, tool: r.tool });
    return out;
  };
  const saveNote = (s) => {
    const key = localKeyFor(s);
    const draft = noteDrafts[key] ?? "";
    if (!draft.trim()) return false;
    const aliases = readLocalRowKeys();
    const priorKeys = priorSourcesFor(s, aliases).map((x) => x.key);
    const migrated = migrateSettingsNoteHistories(notes, [s.key, ...priorKeys], key, localDateISO());
    const next = { ...migrated, [key]: appendSettingsNote(migrated[key], draft, localDateISO()) };
    setNotes(next); localStorage.setItem(SUBNOTE_KEY, JSON.stringify(next));
    setNoteDrafts((current) => ({ ...current, [key]: "" }));
    return true;
  };

  // Flexible ledger (TT-036): per-subscription dated entries beyond the plan —
  // money re-ups (Claude API), credit grants (HeyGen/Opus), token buys (Flow) —
  // each with qty, what you paid, a date, and whether it rolls over. localStorage
  // now, shaped 1:1 for a future spend_entries table.
  const [ledger, setLedger] = useState(readLedger);
  const writeLedger = (next) => { setLedger(next); localStorage.setItem(LEDGER_KEY, JSON.stringify(next)); };
  const [entryDraft, setEntryDraft] = useState(() => ({ rollover: true, date: localDateISO() }));
  const [entryErrors, setEntryErrors] = useState({});
  const rowKeySignature = raw.map((s) => `${s.key}>${localKeyFor(s)}`).join("|");
  useEffect(() => {
    let nextSubCosts = subCosts;
    let nextLedger = ledger;
    let nextNotes = notes;
    let nextOrder = valueOrder;
    const aliases = readLocalRowKeys();
    const noteMigrations = [];
    let aliasesChanged = false;
    for (const s of raw) {
      const stableKey = localKeyFor(s);
      const priorSources = priorSourcesFor(s, aliases);
      const priorKeys = priorSources.map((x) => x.key);
      const sourceKeys = [s.key, ...priorKeys];
      noteMigrations.push({ sourceKeys, stableKey });
      // subCost: first source wins (the newest stable key is listed first);
      // ledger: histories concatenate, each entry stamped with its tool;
      // notes: histories merge; order: the row keeps its position.
      for (const key of sourceKeys) nextSubCosts = rekeyLocalRecord(nextSubCosts, key, stableKey);
      nextLedger = mergeLocalLedger(nextLedger, [{ key: s.key, tool: s.tools?.[0] }, ...priorSources], stableKey);
      nextNotes = migrateSettingsNoteHistories(nextNotes, sourceKeys, stableKey, localDateISO(now));
      for (const key of sourceKeys) nextOrder = rekeyLocalOrder(nextOrder, key, stableKey);
      for (const toolName of s.tools || []) {
        if (aliases[toolName] !== stableKey) { aliases[toolName] = stableKey; aliasesChanged = true; }
      }
    }
    if (nextSubCosts !== subCosts) {
      setSubCosts(nextSubCosts);
      localStorage.setItem(SUBCOST_KEY, JSON.stringify(nextSubCosts));
    }
    if (nextLedger !== ledger) writeLedger(nextLedger);
    if (nextNotes !== notes) {
      setNotes(nextNotes);
      localStorage.setItem(SUBNOTE_KEY, JSON.stringify(nextNotes));
    }
    if (nextOrder !== valueOrder) {
      setValueOrder(nextOrder);
      writeOrder(VALUE_ORDER_KEY, nextOrder);
    }
    setNoteDrafts((current) => noteMigrations.reduce(
      (migrated, { sourceKeys, stableKey }) => migrateSettingsNoteDrafts(migrated, sourceKeys, stableKey),
      current,
    ));
    if (aliasesChanged) localStorage.setItem(LOCAL_ROW_KEYS_KEY, JSON.stringify(aliases));
  }, [rowKeySignature]);

  // Tool/pool management (ported from the retired Settings tab, TT-036 #2):
  // add-a-tool from the catalog, delete a tracked tool, and edit a live DB
  // credit-pool balance — all folded into this row's own "+ edit" panel so
  // the Value tab is self-sufficient without a separate Settings surface.
  const [catalog, setCatalog] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  // managed_via is where the charge actually lives, and it decides where the
  // renewal card sends you to cancel (migration 24) — a wrong pick at
  // onboarding misdirects that card permanently, which is why it has to be
  // editable afterwards.
  //
  // A narrow PATCH rather than update_subscription_plan: that RPC has no
  // managed_via parameter (migration 34), so routing through it would leave
  // the channel unchanged while rewriting price, label, cadence, plan id and
  // anchor from whatever the draft happened to hold. This column is also NOT
  // in the period trigger's materiality list (migration 32:149-155), so the
  // write cannot fork, amend or gap the period chain — verified against the
  // schema: the period count is identical either side of it.
  // TT-061 / Bible #42. NOT the drawer's existing "Cancel" button — that records
  // a decision on an open renewal review and changes nothing about the charge.
  // This ends the plan: status='canceled' and the open period closed, so every
  // window before today keeps the cost it always had and every window after it
  // reads 0. Nothing is deleted, which is the whole point — the FK graph would
  // cascade a real delete straight through the period chain.
  const [endingPlan, setEndingPlan] = useState(null);
  const endPlan = async (s) => {
    const server = serverSubFor(s);
    if (!sb || !server) return;
    setBusy(`end:${s.key}`); setSaveErr("");
    try {
      const { error } = await sb.rpc("cancel_subscription", { p_subscription_id: server.id });
      if (error) throw error;
      setEndingPlan(null);
      onChanged?.();
      return true;
    } catch (e) {
      setSaveErr(`Plan not ended: ${e.message || "unknown error"}. Nothing was changed.`);
      return false;
    } finally { setBusy(""); }
  };
  // The always-on Renew and Downgrade (Sean 2026-09-19): the same record
  // RenewalDecision writes, taken before the review comes due. Every review of
  // that renewal takes the decision, so neither the t-7 nor the t-1 asks again.
  // A recorded downgrade makes needsRestatement hold, and the restate step
  // appears under the band on the reload. Records only (migration 24).
  const decidePlan = async (s, reviews, decision) => {
    if (!sb || !reviews?.length) return;
    setBusy(`decide:${decision}:${s.key}`); setSaveErr("");
    try {
      for (const r of reviews) {
        const { error } = await sb.rpc("decide_renewal_review", { p_review_id: r.review_id, p_decision: decision });
        if (error) throw error;
      }
      onChanged?.();
    } catch (e) {
      setSaveErr(`Decision not recorded: ${e.message || "unknown error"}. Nothing was changed.`);
    } finally { setBusy(""); }
  };
  // TT-069: the inverse of endPlan. reactivate_subscription reopens the charge
  // from today and leaves the cancelled stretch as a lawful gap (it costs 0 and
  // nothing before it is re-billed). Mirrors endPlan's shape exactly.
  const reactivatePlan = async (s) => {
    const server = serverSubFor(s);
    if (!sb || !server) return;
    setBusy(`reactivate:${s.key}`); setSaveErr("");
    try {
      const { error } = await sb.rpc("reactivate_subscription", { p_subscription_id: server.id });
      if (error) throw error;
      onChanged?.();
    } catch (e) {
      setSaveErr(`Plan not reactivated: ${e.message || "unknown error"}. Nothing was changed.`);
    } finally { setBusy(""); }
  };
  const toggleToolActive = async (tool) => {
    if (!sb || !tool?.id) return;
    const retiring = tool.is_active !== false;
    setBusy(`tool:${tool.id}`); setSaveErr("");
    try {
      const { error } = await sb.rpc(retiring ? "retire_tool" : "reactivate_tool", { p_tool_id: tool.id });
      if (error) throw error;
      onChanged?.();
    } catch (e) {
      setSaveErr(`Tool not ${retiring ? "deactivated" : "restored"}: ${e.message || "unknown error"}.`);
    } finally { setBusy(""); }
  };
  const saveManagedVia = async (s, value) => {
    const server = serverSubFor(s);
    if (!sb || !server || value === server.managed_via) return;
    setBusy(`managed:${s.key}`); setSaveErr("");
    try {
      const { error } = await sb.from("subscriptions").update({ managed_via: value }).eq("id", server.id);
      if (error) throw error;
      onChanged?.();
    } catch (e) {
      setSaveErr(`Billing channel not saved: ${e.message || "unknown error"}.`);
    } finally { setBusy(""); }
  };
  const manualBucketIds = useMemo(() => new Set(
    (ingestionSources || []).filter(src => src.method === "manual").map(src => src.bucket_id),
  ), [ingestionSources]);
  const sourceMethodByBucketId = useMemo(() => {
    const m = new Map();
    for (const src of ingestionSources || []) {
      if (src.is_enabled === false) continue;
      if (!m.has(src.bucket_id) || src.method === "browser_extension") m.set(src.bucket_id, src.method);
    }
    return m;
  }, [ingestionSources]);
  const balanceBuckets = useMemo(()=> (rollups||[]).flatMap(r => (r.buckets||[])
    // Include credits/usd buckets, custom tools, any bucket whose ingestion
    // source is manual (so minutes/percent catalog tools like Midjourney,
    // Descript, OpusClip, Windsurf are editable), and Antigravity buckets so
    // they can also be updated by hand when the agy CLI is absent.
    .filter(b => b.bucket_id && (
      b.unit === "credits"
      || b.unit === "usd"
      || isCustomTool(r.tool)
      || manualBucketIds.has(b.bucket_id)
      || r.tool === "Antigravity"
    ))
    .map(b => ({ ...b, tool: r.tool, provider: r.provider, plan: r.plan }))), [rollups, manualBucketIds]);
  const balanceBucketsByTool = useMemo(()=> {
    const m = {};
    for (const b of balanceBuckets) (m[b.tool] ?? (m[b.tool] = [])).push(b);
    return m;
  }, [balanceBuckets]);
  const balanceSeedKey = balanceBuckets.map(b=>`${b.bucket_id}:${b.remaining??""}:${b.allotment??""}`).join("|");
  const [balanceDrafts, setBalanceDrafts] = useState({});
  useEffect(()=>{ (async ()=>{
    try { const r = await sb.from("tool_catalog").select("slug,name,provider,default_method,default_feasibility").order("name"); setCatalog(r.error?[]:r.data); }
    catch { setCatalog([]); }
  })(); },[]);
  useEffect(()=>{
    setBalanceDrafts(prev => {
      const next = { ...prev };
      for (const b of balanceBuckets) {
        if (!next[b.bucket_id]) {
          const seeded = {
            label: b.label || "monthly credits",
            remaining: formatPoolAmount(b.remaining, b.unit),
            allotment: formatPoolAmount(b.allotment, b.unit),
            resetAt: toDateInput(b.reset_at),
            rollover: !!b.rollover,
          };
          // Keep the seeded values verbatim. Saving a balance used to write every
          // one of these back whether or not you touched them, which walked
          // anchor_at forward to the NEXT reset and forced reset_interval to
          // '1 month' — silently converting a yearly cycle to a monthly one.
          // Now only fields that differ from _seed are written.
          next[b.bucket_id] = { ...seeded, _seed: seeded };
        }
      }
      return next;
    });
  }, [balanceSeedKey]);
  const setBalanceDraft = (bucketId, field, value) => {
    setBalanceDrafts(prev => ({ ...prev, [bucketId]: { ...(prev[bucketId] || {}), [field]: value } }));
  };
  const parseAmount = (value) => {
    const s = String(value ?? "").replace(/,/g, "").trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  const fmtBalance = (n) => n == null ? "" : (Number.isInteger(+n) ? String(Math.round(+n)) : String(+n));
  // Onboarding form (mockup 6a-6c, TT-051 remainder): instantiate_tool alone
  // only ever created a tools row, never a charge — see onboard_subscription
  // (migration 33), which wraps it and adds subscriptions + subscription_tools
  // atomically. Clicking a catalog card opens this form instead of firing the
  // RPC blind; nothing is written until Add is pressed.
  const [onboardSlug, setOnboardSlug] = useState(null);
  const [onboardDraft, setOnboardDraft] = useState({});
  const activeProviderSub = (provider) => (subscriptions || []).find(
    (sub) => sub.status !== "canceled" && String(sub.provider || "").toLowerCase() === String(provider || "").toLowerCase(),
  ) || null;
  const openOnboard = (c) => {
    if (onboardSlug === c.slug) { setOnboardSlug(null); return; }
    const plans = purchasablePlans(c.provider);
    const preset = plans.find(p => (p.price ?? 0) > 0) ?? plans[0] ?? null;
    const existingSub = activeProviderSub(c.provider);
    setOnboardSlug(c.slug);
    setOnboardDraft({
      attachMode: !!existingSub,
      attachSubId: existingSub?.id ?? "",
      planId: preset?.id ?? "",
      planLabel: preset ? defaultPlanName(c.provider, preset, c.name) : c.name,
      cadence: "monthly",
      price: preset?.price != null ? String(preset.price) : "",
      priceYr: preset?.priceYr != null ? String(preset.priceYr) : "",
      lastBilled: "",
      dontKnow: false,
      managedVia: "",           // 6a: nothing preselected, submit stays disabled
    });
    setMsg("");
  };
  const submitOnboard = async (c) => {
    const d = onboardDraft;
    setBusy(c.slug); setMsg("");
    try {
      if (d.attachMode && d.attachSubId) {
        const { error } = await sb.rpc("onboard_tool_on_subscription", {
          p_slug: c.slug,
          p_subscription_id: d.attachSubId,
        });
        if (error) throw error;
      } else {
        const price = d.cadence === "none" ? null
          : (d.cadence === "annual" ? d.priceYr : d.price) === "" ? null
          : Number(d.cadence === "annual" ? d.priceYr : d.price);
        const { error } = await sb.rpc("onboard_subscription", {
          p_slug: c.slug,
          p_plan_label: (d.planLabel || c.name).trim(),
          p_cadence: d.cadence,
          p_price: price,
          p_plan_catalog_id: d.planId || null,
          p_catalog_as_of: d.planId ? catalogAsOf(c.provider, d.planId) : null,
          p_billing_anchor: d.dontKnow ? null : (d.lastBilled || null),
          p_managed_via: d.managedVia || "provider_direct",
        });
        if (error) throw error;
      }
      setMsg(catalogFeedInfo(c).addMessage);
      setOnboardSlug(null); setOnboardDraft({});
      onChanged?.();
    } catch (e) { setMsg(`${c.name}: ${e.message||"failed"}`); }
    setBusy("");
  };
  // TT-071 — Add anything. The sibling of the catalog picker above: that one
  // turns on something Tokenburn already knows how to feed, this one takes a
  // platform it has never heard of. Seven answers; the ten NOT NULL enum columns
  // underneath are DERIVED, because they are not questions a receipt answers.
  // The derivation is shown back as a sentence before anything is written —
  // deriving silently and surprising him with the row is the failure mode.
  //
  // It calls onboard_custom_subscription (migration 44), NOT a second
  // onboard_subscription: local/src/postgrest.mjs resolves an RPC by proname
  // alone and reads rows[0], so an overload would silently break the catalog
  // path above depending on pg_proc scan order.
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState(emptyCustomDraft);
  const [customShown, setCustomShown] = useState(false);   // errors appear after a submit attempt
  const [customMsg, setCustomMsg] = useState("");
  const setCustom = (patch) => setCustomDraft(prev => ({ ...prev, ...patch }));
  const closeCustom = () => { setCustomOpen(false); setCustomDraft(emptyCustomDraft()); setCustomShown(false); };
  const customNames = () => ({
    catalogNames: (catalog || []).map(c => c.name),
    toolNames: (tools || []).map(t => t.name),
  });
  const submitCustom = async () => {
    // Both name collisions are refused by the RPC as well. Checking here first is
    // what puts the message beside the field instead of after a round trip — and
    // the catalog one is a hand-off: the preset can be fed automatically, so it
    // steers him back up to the picker rather than just saying no.
    const checked = validateCustomDraft(customDraft, customNames());
    setCustomShown(true);
    if (!checked.valid) { setCustomMsg(""); return; }
    setBusy("custom:add"); setCustomMsg("");
    try {
      const { error } = await sb.rpc("onboard_custom_subscription", customOnboardArgs(checked.value));
      if (error) throw error;
      // Deliberately NOT submitOnboard's line ("its dial appears once a reading
      // lands"): no helper tick and no extension visit can ever reach a platform
      // no connector knows, so promising one would be a lie with a delay on it.
      setCustomMsg(`added ${checked.value.name}: nothing can feed it automatically, so type its balance in here whenever it changes`);
      closeCustom();
      onChanged?.();
    } catch (e) { setCustomMsg(`could not add ${checked.value.name}: ${e.message||"failed"}`); }
    setBusy("");
  };
  // A rise waits on its reason. plan_grant = the pool refilled and no money
  // moved; purchase = a top-up, whose price this screen does not know. That
  // cost is left null and surfaces as "cost not set" rather than being guessed
  // at — a guessed price corrupts the one number the credit drawer computes.
  const [pendingRise, setPendingRise] = useState(null);
  const commitRise = async (origin) => {
    const pend = pendingRise;
    if (!pend || !sb) return;
    setPendingRise(null);
    setBusy(`rise:${pend.bucket.bucket_id}`); 
    try {
      const { error } = await sb.from("credit_grants").insert({
        bucket_id:  pend.bucket.bucket_id,
        origin,
        granted_on: new Date().toISOString().slice(0, 10),
        amount:     pend.amount,
        unit:       pend.unit,
        cost:       null,
        notes:      origin === "plan_grant"
          ? "cycle refill, recorded from a typed balance"
          : "top-up recorded from a typed balance; cost not set",
      });
      if (error) throw error;
      setDrawerStatus({
        kind: "ok",
        text: origin === "plan_grant"
          ? `Recorded ${pend.amount} ${pend.unit} as a plan refill.`
          : `Recorded ${pend.amount} ${pend.unit} as a top-up (add its cost in Add credits to count it in $/credit).`,
      });
      onChanged?.();
    } catch (e) { setDrawerStatus({ kind: "err", text: `Grant failed: ${e.message||"unknown error"}` }); }
    setBusy("");
  };

  const saveManualBalance = async (bucket) => {
    const busyKey = `balance:${bucket.bucket_id}`;
    setBusy(busyKey); setMsg("");
    try {
      const draft = balanceDrafts[bucket.bucket_id] || {};
      let remaining = parseAmount(draft.remaining);
      const allotment = parseAmount(draft.allotment);
      if (Number.isNaN(remaining) || Number.isNaN(allotment)) throw new Error("Enter plain numbers for balance and pool size.");
      if (remaining == null && allotment != null) remaining = allotment;
      if (remaining == null && bucket.remaining != null) remaining = Number(bucket.remaining);
      if (remaining == null) throw new Error("Enter the credits or dollars left now.");
      const effectiveAllotment = allotment ?? (bucket.allotment != null ? Number(bucket.allotment) : null);
      if (effectiveAllotment != null && effectiveAllotment < 0) throw new Error("Pool size cannot be negative.");
      if (remaining < 0) throw new Error("Balance cannot be negative.");

      const seed = draft._seed || {};
      const label = String(draft.label || bucket.label || "monthly credits").trim();
      const resetAt = dateInputToIso(draft.resetAt);
      const changed = (field) => String(draft[field] ?? "") !== String(seed[field] ?? "");

      // A balance edit is a READING. It must not rewrite the bucket's identity or
      // its schedule as a side effect — only fields you actually edited are sent.
      const bucketUpdate = {};
      if (changed("label")) bucketUpdate.label = label;
      if (changed("rollover")) bucketUpdate.rollover = !!draft.rollover;
      if (changed("allotment") && allotment != null) bucketUpdate.allotment = allotment;
      if (changed("resetAt")) {
        if (resetAt) {
          bucketUpdate.reset_kind = "fixed";
          bucketUpdate.anchor_at = resetAt;
          // Leave reset_interval alone: it is the cycle length, not the date, and
          // hardcoding '1 month' here is what broke annual cycles.
        } else if (bucket.reset_kind !== "rolling") {
          bucketUpdate.reset_kind = "none";
          bucketUpdate.reset_interval = null;
          bucketUpdate.anchor_at = null;
        }
      }
      if (Object.keys(bucketUpdate).length) {
        const { error: bucketError } = await sb.from("limit_buckets").update(bucketUpdate).eq("id", bucket.bucket_id);
        if (bucketError) throw bucketError;
      }

      const row = {
        bucket_id: bucket.bucket_id,
        measured_at: new Date().toISOString(),
        remaining_amount: remaining,
        via: "manual",
        confidence: "manual",
        raw: { source: "value_manual_balance", tool: bucket.tool, label, reset_at: resetAt, rollover: !!draft.rollover },
      };
      if (effectiveAllotment != null && effectiveAllotment > 0) {
        const used = Math.max(0, effectiveAllotment - remaining);
        row.used_amount = used;
        row.used_percent = Math.max(0, Math.min(100, (used / effectiveAllotment) * 100));
      } else if (bucket.unit === "percent") {
        const leftPct = Math.max(0, Math.min(100, remaining));
        row.used_percent = Math.max(0, Math.min(100, 100 - leftPct));
      }
      const { error } = await sb.from("readings").insert(row);
      if (error) throw error;
      setDrawerStatus({ kind: "ok", text: `Saved ${bucket.tool} balance.` });
      onChanged?.();

      // TT-052: a balance that went UP is not usage. reading_deltas clamps
      // negative deltas to zero on purpose — "fix the feed, not the view" — so
      // a rise has to be recorded here or it is lost. It is either the plan
      // refilling or a top-up, and those mean opposite things about money.
      // Nothing on hand can tell them apart: bucket_status.reset_at is the NEXT
      // reset and neither reset_interval nor anchor_at is exposed, so the
      // previous boundary is not computable. So ask, exactly as Edit asks
      // whether a price moved or was simply wrong. The reading above is already
      // saved either way — the balance is true regardless of why it rose.
      const prior = bucket.remaining == null ? null : Number(bucket.remaining);
      const rise = prior == null ? 0 : +(remaining - prior).toFixed(4);
      if (rise > 0) setPendingRise({ bucket, amount: rise, unit: bucket.unit });
    } catch (e) { setDrawerStatus({ kind: "err", text: `Balance failed: ${e.message||"unknown error"}` }); }
    setBusy("");
  };
  const have = new Set(tools.map(t=>t.name));
  const hasOpenAiChatGpt = (rollups||[]).some(r => r.provider === "OpenAI" && (!r.plan || /^chatgpt\b/i.test(String(r.plan))));

  const dbCredits = creditsAtRisk(rollups);
  const ledgerByDisplayKey = Object.fromEntries(rows.map((s) => [s.key, storedFor(ledger, s) || []]));
  const credits = [...dbCredits, ...ledgerCreditsAtRisk(ledgerByDisplayKey, rows, dbCredits.map(c => c.tool))];

  // Add Credits keeps a label gutter because its row is a single line; the
  // history lists moved their labels above instead, which bought back 120px
  // twice over. 86px fits "History" but not "Plan history", and a basis
  // narrower than its own text is simply overridden.
  const GUT = 120;

  const ledgerRow = (s) => {
    const localKey = localKeyFor(s);
    const drawerId = `settings-workspace-drawer-${slugId(localKey)}`;
    const timelineHeadingId = `settings-timeline-heading-${slugId(localKey)}`;
    const notesHeadingId = `settings-notes-heading-${slugId(localKey)}`;
    const vColor = VERDICT_COLOR[s.verdict];
    const vImage = VERDICT_IMAGE[s.verdict] ?? null;
    const vGlyph = vImage ? null : VERDICT_GLYPH[s.verdict] ?? null;
    const showOverflowRing = offUltraOverBudget(s.tools, rollups, ultraPlacementMap);
    const tokens30 = s.tokenUsage?.tokens30 > 0 ? fmtTokenCount(s.tokenUsage.tokens30) : null;
    const snapshotTokens = s.tokenUsage?.overviewTokens > 0 ? fmtTokenCount(s.tokenUsage.overviewTokens) : null;
    const tokenText = tokens30 ? `${tokens30} TOKENS` : snapshotTokens ? `${snapshotTokens} TOKENS SNAPSHOT` : null;
    const isOpen = openKey === localKey;
    const isAdjusting = planEditKey === localKey;
    const storedConf = storedFor(subCosts, s);
    const conf = typeof storedConf === "object" ? storedConf : (storedConf != null ? { price: storedConf } : {});
    const plans = planOptions(s.provider);
    const localEntries = storedFor(ledger, s) || [];
    const subBalanceBuckets = s.tools.flatMap(t => balanceBucketsByTool[t] || []);
    // TT-056: the Add-Credits band only makes sense for a pool you can actually
    // top up with money. Google Flow's credits are bundled in a plan and percent
    // windows are rate limits — neither is purchasable, so the band is hidden.
    // A row with no pool at all (Claude, metered by percent windows since its
    // wallet retired in migration 55) still buys credits, and those purchases
    // still need cataloguing, so the band shows there too (Sean 2026-09-19).
    const canPurchase = !subBalanceBuckets.length || subBalanceBuckets.some((b) => b.purchasable);
    const rowBucketIds = new Set(subBalanceBuckets.map((bucket) => bucket.bucket_id));
    // By bucket, or by the subscription the purchase was recorded against: a
    // grant on a retired pool has no live bucket left to match, and it is still
    // money this row spent. It counts on its purchase day (rowCashCost).
    const rowSubId = serverSubFor(s)?.id ?? null;
    const serverGrantsForRow = (creditGrants || []).filter((grant) =>
      rowBucketIds.has(grant.bucket_id) || (rowSubId != null && grant.subscription_id === rowSubId));
    const entries = ledgerEntriesNotBackedByGrants(localEntries, serverGrantsForRow);
    // TT-060: the plan editor reads the SERVER row with the local draft layered
    // on top, not the draft alone. `conf` is `tokentool.subCost`, which is absent
    // on any profile that never edited a plan here — after the local-first
    // cutover, that is a fresh profile — so every editor field rendered blank
    // underneath a drawer that was reading the real charge off the server:
    // a blank price under "$288.00/yr", "pick a plan…" on a row whose
    // catalog_plan_id is 'creator', Monthly lit on an annual plan, and Yearly
    // disabled so it could not be put back. `editConf` is what a save would
    // actually send, which is the property the editor was missing.
    const server = serverSubFor(s);
    const editConf = planEditorSeed(server, conf);
    // selPlan (local draft) only backs up planName, since a catalog label is price-list
    // text; the plan editor resolves editPlan from the server-seeded editConf.
    const selPlan = resolvePlan(plans, conf);
    const editPlan = resolvePlan(plans, editConf);
    const cadence = editConf.cadence || "monthly";
    // NAME shows only for a row with no catalog plan; see nameFieldMode.
    const nameMode = nameFieldMode(editConf, editPlan);
    // Whose number is in the price field. `is_override` alone cannot answer
    // this — the RPC derives it from `catalog_plan_id is null`, so it records
    // "was a plan picked from the catalog", not "is this figure yours", and a
    // hand-typed price on a catalog-linked plan still reports false. Comparing
    // the charge with what the catalog publishes is what keeps the label honest.
    const provenance = priceProvenance({
      server, plan: editPlan, meta: planMeta(s.provider, editPlan), cadence,
    });
    const provenanceText = !provenance ? null
      : provenance.source === "catalog"
        ? `catalog price${provenance.verifiedOn ? ` · verified ${provenance.verifiedOn}` : ""}`
      : provenance.source === "diverged"
        ? `your price · catalog says ${settingsMoney(provenance.catalogPrice)}${provenance.verifiedOn ? ` as of ${provenance.verifiedOn}` : ""}`
      : "your price";
    // fold money into the true cost: credit-pool purchases as they were bought,
    // and for a row that owns a usd OVERFLOW wallet (Claude Code, ChatGPT) the
    // dollars actually drawn from it, on the day drawn, in place of the purchase
    // that funded it (TT-078 — see walletAwareCashEntries in derive.js).
    const cashEntries = walletAwareCashEntries({
      buckets: subBalanceBuckets, ledgerEntries: entries, grants: serverGrantsForRow, burn,
    });
    const cash = rowCashCost(s.cost, cashEntries, now.getTime());
    const perHrEff = cash.total > 0 && s.hours > 0 ? +(cash.total / s.hours).toFixed(2) : s.perHr;
    const perDayEff = cash.total > 0 && s.days30 > 0 ? +(cash.total / s.days30).toFixed(2) : s.perDay;
    // credit pool for this row (Agent Opus/HeyGen/Google Flow style tools, or
    // any row with a rollover credits/tokens ledger entry) — some tools have
    // no dollar cost at all, the currency IS the credit balance.
    const cr = credits.find(c => s.tools?.includes(c.tool));
    // A numeric column arrives as a string ("579.0000"), and +"579.0000" IS an
    // integer — so the old integer branch handed the raw text straight through
    // and the dial read "579.0000". Credits are whole things; round, always.
    const crAmt = cr && cr.remaining != null && isFinite(+cr.remaining) ? Math.round(+cr.remaining) : null;
    // "visit to refresh" is the remedy for a catalog tool the extension can read
    // on a page visit. A tool the owner named (TT-071) has no such page and no
    // connector, so the only thing that can ever move this number is Sean typing
    // it — say that instead of naming a refresh that will never arrive.
    const creditStaleMethod = cr?.method || (subBalanceBuckets[0] ? sourceMethodByBucketId.get(subBalanceBuckets[0].bucket_id) : null) || null;
    const crStaleText = creditStaleLabel(cr, { isCustom: cr && isCustomTool(cr.tool), method: creditStaleMethod });
    const crWhen = cr ? (cr.stale ? crStaleText : cr.neverExpires ? "no expiry, safe" : cr.resetAt ? `refreshes ${fmtMonthDay(cr.resetAt)}` : cr.remaining == null ? "no reading yet" : "") : null;
    const crTone = cr ? (cr.stale || cr.remaining == null ? COLORS.stale : COLORS.ready) : null;
    // Manual burn/runway derive (TT-036): daily_burn has no rows for these
    // credit-only tools (not helper-fed), so fall back to a runway implied by
    // this row's own ledger — the most recent rollover grant vs. the balance
    // now. Real burn history (if it ever exists for this bucket) still wins.
    const crBurnRunway = cr && cr.remaining != null && burn
      ? walletRunway(cr.remaining, burn.filter(x => s.rollups.some(r => (r.buckets||[]).some(bb => bb.bucket_id === x.bucket_id))))
      : null;
    const crRunway = (crBurnRunway && crBurnRunway.days != null)
      ? crBurnRunway
      : (cr && cr.remaining != null ? ledgerWalletRunway(cr.remaining, entries, now.getTime()) : null);
    const crRunwayLines = settingsRunwayLines(crRunway?.days);
    // "cost-needed" (paid credit plan with no real price, e.g. HeyGen/Agent
    // Opus) is a row with no dollar true cost of its own — the currency is
    // the credit balance, full stop.
    const isPureCredit = s.verdict === "cost-needed" && !!cr;
    // Credit-metered tools (Agent Opus, HeyGen, Flow — no session-log activity
    // signal at all, s.hours stays null forever) don't have a "did I use my
    // hours" story to tell. Owner's call (2026-07-09): the keep/review verdict
    // and hours/convos framing are fake precision here — the honest row is
    // just cost, the credit balance, and your own read on whether it was worth
    // it (projects finished, features used). Claude keeps the full quantitative
    // row even once it grows its own credits bucket, because it DOES have real
    // hours data.
    const creditOnly = subBalanceBuckets.length > 0 && s.hours == null;
    const usesCreditsMetric = creditOnly || isPureCredit;
    // TT-096, owner's ruling 2026-10-02. A service plan's money is True Cost
    // only: per hour used, and per active day, both from the last 30 days'
    // cost. With no hours tracked, per active day leads. No monthly figure,
    // which is what a 30-day accrual labelled "/ mo" ($7.96 for an $8 plan)
    // used to be. A credit plan's money is its Plan Cost: the price as billed
    // per month (an annual one over twelve), never the 30-day accrual.
    const trueCostLead = perHrEff ?? perDayEff ?? null;
    const trueCostUnit = perHrEff==null && perDayEff!=null ? "/ active day" : "/ hr";
    const planMonthly = server ? planMonthlyPrice(server) : s.cost;
    const primaryTool = s.tools?.[0];
    const brandColor = primaryTool ? brandOf(primaryTool) : "transparent";
    const renewal = server ? tokenburnNextRenewal(server.billing_anchor, server.cadence, now) : null;
    const renewText = settingsRenewalLabel(renewal);
    const planAction = planActionState({
      subscriptionId: server?.id ?? null,
      renewalOn: renewal ? renewal.toISOString().slice(0, 10) : null,
      renewals,
    });
    const renewalLines = settingsRenewalLines(renewText ?? "renewal not set");
    // The open renewal review the drawer's decision block records against
    // (TT-087). Reviews open 7 days out (migration 24); none due = no block.
    // The review the mark points at: pending and due (or overdue), the most
    // urgent one, the same selector the marks use, so the block and the mark
    // can never disagree. A pending review that is not due yet earns no block.
    const rowMark = server ? marks.bySubscription[server.id] ?? null : null;
    const openReview = rowMark ? (renewals||[]).find(r => r.review_id === rowMark.reviewId) ?? null : null;
    // TT-084: a downgrade/upgrade decided but never restated; the step appears
    // under the band on the reload that acknowledges the review.
    const restateDue = server && !restateCollapsed.has(server.id)
      ? (renewals||[]).find(r => needsRestatement(r) && r.subscription_id === server.id) ?? null
      : null;
    // Stored name first; a catalog label is price-list text like "Pro — $200/mo · 20× Plus" (TT-092).
    const planName = s.label ?? s.plan ?? conf.label ?? selPlan?.label ?? s.provider ?? "—";
    const billingLabel = ({
      apple_app_store: "Apple App Store",
      google_play: "Google Play",
      provider_direct: "Provider direct",
      other: "Other",
    })[server?.managed_via]
      ?? (server?.managed_via ? String(server.managed_via).replace(/_/g," ") : "Provider direct");
    const isCanceled = server?.status === "canceled";
    const linkedTools = server
      ? (subscriptionTools || [])
        .filter((link) => link.subscription_id === server.id)
        .map((link) => (tools || []).find((t) => t.id === link.tool_id))
        .filter(Boolean)
      : [];
    const canceledDateText = server?.canceled_at ? String(server.canceled_at).slice(0, 10) : "";
    const purchased = conf.startDate ?? server?.billing_anchor ?? null;
    const renewISO = renewal ? new Date(renewal).toISOString().slice(0,10) : null;
    // Plan history (mockup 7d): this subscription's periods, newest first.
    // A closed period's right-hand flag is WHY it closed — the successor's
    // reason — and the 'initial' period makes no claim about when the plan
    // began (started_on is the billing anchor, not the beginning; the RPC
    // reads it as unbounded left and so does this display).
    const periods = server ? (subscriptionPeriods||[]).filter(p => p.subscription_id === server.id) : [];
    // credit_grants (migration 22/27, TT-051 follow-through): Add Credits used
    // to write to localStorage only — real, dated money never reached the
    // server, so a top-up recorded and then never seen again. It now inserts
    // here directly; the local `entries` ledger stays rendered alongside it
    // for whatever was logged before this landed, but nothing new writes there.
    // Matched by BUCKET, not by server.id — a billed-through tool (Flow) has
    // no subscriptions row of its own and writes subscription_id null, but its
    // limit_buckets row is real and unique to it, so that's the honest key.
    const serverGrants = serverGrantsForRow;
    const timelineRows = unifiedSubscriptionTimeline({
      periods,
      grants: serverGrants,
      money: entries,
    });
    const ribbon = periodRibbon(periods, localDateISO(now));
    const chainFaults = periodChainFaults(ribbon, server?.status ?? "active");
    // A chain of exactly one still-open segment repeats what the Plan band
    // directly above already states — the price you just typed. On a new
    // subscription that made the same number appear three times on one screen
    // (TT-093). The ribbon returns the moment it carries information: a second
    // period, a closed one, or one that predates Tokenburn.
    const ribbonInformative = ribbon.length > 1 || ribbon.some(seg => !seg.open);
    const drawerTabs = [
      { id:"plan", label:"Plan" },
      { id:"credits", label:"Credits" },
      { id:"timeline", label:"Timeline" },
      { id:"notes", label:"Notes" },
    ];
    const noteRows = normalizeSettingsNotes(storedFor(notes, s), localDateISO(now));
    const b0Unit = subBalanceBuckets[0]?.unit === "usd" ? "$ value" : "credits";
    const rowIdx = activeRows.findIndex((r) => localKeyFor(r) === localKey);
    const billedCadence = server?.cadence ?? editConf.cadence ?? "monthly";
    const billedPriceVal = server?.price ?? (billedCadence === "annual" ? editConf.priceYr : editConf.price);
    const billedPer = billedCadence === "annual" ? "/yr" : billedCadence === "monthly" ? "/mo" : "";
    const billedSummary = billedCadence === "none"
      ? "Prepaid"
      : billedPriceVal != null && billedPriceVal !== ""
        ? `${settingsMoneyWhole(billedPriceVal)}${billedPer}`
        : "Price not set";
    const displayTool = s.tools?.[0] || planName;
    const activeDays30 = s.days30 ?? 0;
    const succinctStats = creditOnly
      ? (crAmt != null ? `${crAmt} ${cr?.unit || "credits"}` : "Credits")
      : s.hours > 0
        ? `${activeDays30}/30d · ${s.hours}h · ${s.convos} convos${s.projects ? ` · ${s.projects} proj` : ""}${tokenText ? ` · ${tokenText}` : ""}`
        : activeDays30 > 0
          ? `${activeDays30}/30d · ${s.convos} active block${s.convos === 1 ? "" : "s"}${tokenText ? ` · ${tokenText}` : ""}`
          : (tokenText || "Collecting");
    const drawerPanelId = `settings-drawer-panel-${slugId(localKey)}`;
    // "Also reported" is a tab only when this row's sources sent something
    // beyond what its dials show.
    const rowObserved = observedForTools(observations, s.tools, tools, slugByToolId);
    const rowObservedModel = observedModel(rowObserved, now.getTime());
    if (rowObservedModel.any) {
      drawerTabs.push({ id:"reported", label: rowObservedModel.count ? `Also reported ${rowObservedModel.count}` : "Also reported" });
    }
    const activeDrawerTabs = isCanceled
      ? drawerTabs.filter((t) => t.id !== "credits")
      : drawerTabs;
    const onTabKeyDown = (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const idx = activeDrawerTabs.findIndex((t) => t.id === drawerTab);
      if (idx < 0) return;
      const next = activeDrawerTabs[(idx + (e.key === "ArrowRight" ? 1 : -1) + activeDrawerTabs.length) % activeDrawerTabs.length];
      setDrawerTab(next.id);
    };
    const displayBalanceBuckets = subBalanceBuckets.filter(
      (b) => !/^(reset|usage)\s+credits$/i.test(String(b.label || "").trim()),
    );
    const creditBucket = (creditOnly
      ? (displayBalanceBuckets[0] ?? subBalanceBuckets[0])
      : displayBalanceBuckets.find((b) => b.remaining != null || b.reset_at)) ?? null;
    const creditCycle = creditBucket ? creditCycleModel(creditBucket, serverGrantsForRow, now) : null;
    const creditDisplayTool = creditBucket?.tool_name || cr?.tool || (s.tools?.length > 1 ? s.tools[1] : displayTool);
    const creditUnit = creditCycle?.unit || cr?.unit || "credits";
    const creditRemaining = creditCycle?.remaining ?? crAmt;
    const creditAllotment = creditCycle?.allotment ?? null;
    const creditPct = creditCycle?.pct ?? (creditRemaining != null ? 100 : 0);
    const creditBarColor = cr?.stale ? COLORS.stale : (creditPct != null && creditPct <= 20 ? COLORS.conserve : "#00E5FF");
    const creditMeterNode = (creditBucket || cr) ? html`<div class="settings-credit-meter">
      <div class="settings-credit-meter-head">
        <span class="text-dim">${creditDisplayTool !== displayTool ? `${creditDisplayTool} credits` : "Credits"}</span>
        <span class="mono font-bold" style=${{color:crTone ?? "#e4e4e7"}}>
          ${creditRemaining != null ? formatPoolAmount(creditRemaining, creditUnit) : "—"}
          ${creditAllotment != null ? html`<small class="text-dim font-normal"> / ${formatPoolAmount(creditAllotment, creditUnit)}</small>` : html`<small class="text-dim font-normal"> ${creditUnit}</small>`}
        </span>
      </div>
      <div class="settings-credit-meter-track" title=${creditCycle?.pct != null ? `${Math.round(creditCycle.pct)}% remaining` : "Current balance"}>
        <div class="settings-credit-meter-fill" style=${{width:`${Math.max(creditRemaining > 0 ? 4 : 0, Math.min(100, creditPct ?? 100))}%`, background:creditBarColor}}></div>
      </div>
      <div class="settings-credit-meter-sub">${crRunwayLines.length ? crRunwayLines.join(" ") : (crWhen || "Manual balance")}${editPlan?.quota && creditOnly ? ` · ${editPlan.quota}` : ""}</div>
    </div>` : null;

    // Live resetting quota windows (e.g. 5-hour, Weekly, Partner, Fable) fill
    // the middle lane beside the 30-day heatmap so Settings reads at a glance.
    const seenWinKeys = new Set();
    const liveWindows = [];
    for (const r of s.rollups || []) {
      for (const b of r.buckets || []) {
        if (!b || b.reset_kind === "none" || b.is_active === false) continue;
        const hr = headroom(b);
        if (hr == null) continue;
        const key = `${r.tool}:${b.label}`;
        if (seenWinKeys.has(key)) continue;
        seenWinKeys.add(key);
        const rawLbl = String(b.label || "").toLowerCase();
        const shortLbl = /5[\s-]?hour|current session/.test(rawLbl) ? "5-hour"
          : /fable/.test(rawLbl) ? "Fable"
          : /partner/.test(rawLbl) ? "Partner"
          : /week/.test(rawLbl) ? "Weekly"
          : /month/.test(rawLbl) ? "Monthly"
          : String(b.label || "").slice(0, 14);
        const ps = paceState(b);
        const meta = ps ? STATE_META[ps.state] : null;
        const color = b.is_stale ? COLORS.stale : (meta?.color || COLORS.ready);
        liveWindows.push({
          key,
          label: shortLbl,
          fullLabel: `${r.tool} ${b.label}`,
          pct: Math.round(hr),
          color,
          glyph: b.is_stale ? "" : (meta?.glyph || ""),
          resetText: b.is_stale ? "stale" : (b.seconds_left > 0 ? fmtDur(b.seconds_left) : ""),
        });
      }
    }
    const visibleWindows = liveWindows.slice(0, 3);

    // Feed status line for the left identity column ("Auto-fed · 3m ago", etc.)
    const rowVias = (s.rollups || []).flatMap((r) => (r.buckets || []).map((b) => b.via).filter(Boolean));
    const latestMeasured = (s.rollups || [])
      .map((r) => r.lastMeasuredAt)
      .filter(Boolean)
      .sort()
      .at(-1) || null;
    const feedKindText = rowVias.some((v) => v === "api_endpoint" || v === "local_file" || v === "api_poll")
      ? "Auto-fed"
      : rowVias.some((v) => v === "browser_extension" || v === "dom_scrape")
        ? "Extension"
        : "Manual";
    const lastAgo = latestMeasured ? agoText(latestMeasured, now.getTime()) : null;
    const feedSummaryText = isCanceled ? "Archived" : (lastAgo ? `${feedKindText} · ${lastAgo}` : `${feedKindText} · awaiting reading`);

    const liveWindowsNode = (!isCanceled && visibleWindows.length > 0) ? html`<div class="settings-live-windows">
      ${visibleWindows.map((w) => html`<div class="settings-live-win" key=${w.key} title=${w.fullLabel}>
        <span class="settings-live-win-lbl">${w.label}</span>
        <span class="settings-live-win-track"><span class="settings-live-win-fill" style=${{width:`${Math.max(w.pct > 0 ? 4 : 0, Math.min(100, w.pct))}%`, background:w.color}}></span></span>
        <span class="settings-live-win-pct mono" style=${{color:w.color}}>${w.pct}%${w.glyph ? ` ${w.glyph}` : ""}</span>
        <span class="settings-live-win-reset mono">${w.resetText}</span>
      </div>`)}
    </div>` : null;

    return html`<div class=${`settings-ledger-card ${isOpen?"is-open":""} ${valueDragKey===localKey?"is-dragging":""}`}
      key=${localKey}
      data-value-key=${localKey}
      onPointerDown=${isCanceled ? undefined : (e) => startValueDrag(localKey, e)}
      onPointerMove=${isCanceled ? undefined : moveValueDrag}
      onPointerUp=${isCanceled ? undefined : endValueDrag}
      onPointerCancel=${isCanceled ? undefined : endValueDrag}>
      <div class="settings-ledger-row"
        onClick=${(e)=>{
          if (e.target.closest?.("button,a,input,select,textarea,.value-drag-handle")) return;
          openRow(localKey);
        }}>
        ${!isCanceled ? html`<div class="settings-ledger-order">
          <span class="value-drag-handle" tabIndex=${0} role="slider"
            aria-label=${`Reorder ${displayTool} (drag or use Up/Down arrow keys)`}
            aria-valuemin=${1} aria-valuemax=${activeRows.length} aria-valuenow=${rowIdx + 1}
            title="Drag to reorder (or press ↑ / ↓)"
            onKeyDown=${(e)=>{
              if (e.key === "ArrowUp") { e.preventDefault(); moveRowBy(localKey, -1); }
              else if (e.key === "ArrowDown") { e.preventDefault(); moveRowBy(localKey, 1); }
            }}>⠿</span>
        </div>` : html`<div></div>`}

        <div class="settings-ledger-id">
          <div class="settings-ledger-icons">
            <${ToolIcon} tool=${s.tools[0]} size=${44}/>
            ${s.tools.length>1?html`<div class="settings-ledger-extra">${s.tools.slice(1).map(t=>html`<${ToolIcon} key=${t} tool=${t} size=${20}/>`)}</div>`:null}
            ${!isCanceled && showOverflowRing?html`<span class="overflow-ring" title="Over budget and not on your Ultra dashboard"></span>`:null}
          </div>
          <div class="settings-ledger-titles">
            <div class="settings-ledger-name-row">
              <span class="settings-ledger-tool">${displayTool}</span>
            </div>
            <span class="settings-ledger-plan">${planName}${s.tools.length === 2 ? ` · + ${s.tools[1]}` : s.tools.length > 2 ? ` · +${s.tools.length - 1} tools` : ""}</span>
            <span class="settings-ledger-meta mono">${feedSummaryText}</span>
          </div>
        </div>

        <div class="settings-ledger-billing">
          <span class="settings-ledger-price mono">${isCanceled ? `Ended ${canceledDateText || "—"}` : billedSummary}</span>
          <span class="settings-ledger-renewal">${isCanceled ? "Canceled" : (renewText ?? "Renewal not set")}</span>
          <span class="settings-ledger-meta" title=${editPlan?.quota || undefined}>${isCanceled ? "History kept" : server?.pending_effective_on ? `Scheduled ${server.pending_effective_on}` : billingLabel}</span>
        </div>

        <div class="settings-ledger-output">
          ${isCanceled ? html`<span class="settings-ledger-metrics">History in Timeline &amp; Notes</span>`
          : creditOnly ? html`${liveWindowsNode}${creditMeterNode}`
          : html`<div class=${`settings-output-body ${liveWindowsNode ? "has-windows" : ""}`}>
              <div class="settings-activity-block">
                <${Heatmap30} bars=${s.bars} endDay=${localDateISO(now)} color=${vColor}/>
                <span class="settings-ledger-metrics mono">${succinctStats}</span>
              </div>
              ${liveWindowsNode}
            </div>
            ${creditMeterNode}
          `}
        </div>

        <div class="settings-ledger-value">
          ${isCanceled ? html`<span class="settings-ledger-sub">Archived</span>`
          : usesCreditsMetric ? html`
            <span class="mono settings-ledger-cost" style=${{color:COLORS.wallet}}>${planMonthly!=null ? settingsMoneyWhole(planMonthly) : "—"}<small>/mo</small></span>
            <span class="settings-ledger-sub mono">${billedCadence === "none" ? "Prepaid wallet" : "Plan cost"}</span>
          ` : html`
            <span class="mono settings-ledger-cost" style=${{color:vColor}}>${trueCostLead!=null ? settingsMoneyWhole(trueCostLead) : s.verdict==="free" ? settingsMoneyWhole(0) : "—"}${trueCostLead!=null ? html`<small>${trueCostUnit}</small>` : null}</span>
            ${perHrEff!=null && perDayEff!=null ? html`<span class="settings-ledger-sub mono">${settingsMoneyWhole(perDayEff)}/active day</span>` : null}
            ${planMonthly!=null ? html`<span class="settings-ledger-sub mono">${settingsMoneyWhole(planMonthly)}/mo plan</span>` : null}
          `}
        </div>

        <div class="settings-ledger-actions">
          ${!isCanceled ? html`<${UltraRenewalBadge} mark=${server ? marks.bySubscription[server.id] : null} tool=${s.tools?.[0]} className="settings-renewal-badge"
            onOpen=${()=>{ if (!isOpen) openRow(localKey); }}/>` : null}
          <button type="button" onClick=${(e)=>{
            e.stopPropagation();
            if (isOpen) { closeWorkspace(); return; }
            openRow(localKey);
          }} aria-expanded=${isOpen} aria-controls=${drawerId}
            class=${`settings-hero-edit ${isOpen ? "is-active" : ""}`}>${isOpen?"Close":"Edit"}</button>
        </div>
      </div>
      ${isOpen?html`<div id=${drawerId} class="settings-accordion-drawer">
        ${drawerStatus ? html`<div class=${`settings-drawer-banner ${drawerStatus.kind === "err" ? "is-err" : "is-ok"}`} role=${drawerStatus.kind === "err" ? "alert" : "status"}>
          <span>${drawerStatus.text}</span>
          <button type="button" class="text-[11px] uppercase tracking-[.08em] underline" onClick=${()=>setDrawerStatus(null)}>Dismiss</button>
        </div>` : null}
        <div class="settings-drawer-tabs" role="tablist" aria-label="subscription detail" onKeyDown=${onTabKeyDown}>
          ${activeDrawerTabs.map(t=>html`<button key=${t.id} id=${`${drawerId}-tab-${t.id}`} role="tab" type="button"
            aria-selected=${drawerTab===t.id}
            aria-controls=${drawerPanelId}
            class=${`settings-drawer-tab ${drawerTab===t.id?"is-active":""}`}
            onClick=${()=>setDrawerTab(t.id)}>${t.label}</button>`)}
        </div>
        <div id=${drawerPanelId} class="settings-drawer-panel" role="tabpanel" aria-labelledby=${`${drawerId}-tab-${drawerTab}`}>
        ${drawerTab==="plan"?html`<div class="settings-plan-module">
          ${openReview ? html`
          <${RenewalDecision} review=${openReview} siblings=${(renewals||[]).filter(r => r.subscription_id === server.id)} row=${s} grants=${grantsBySubId[server.id] ?? []} peers=${renewalPeers}
            sb=${sb} onChanged=${onChanged} onEndPlan=${()=>endPlan(s)}/>` : null}
          <div class="settings-band">
            <label class="settings-band-cell">
              <span class="settings-band-label">plan</span>
              <select value=${editPlan?.id ?? ""} onChange=${e=>{
                const id = e.target.value;
                if (id === "") { updateCost(s.key, null); return; }
                const p = plans.find(x => x.id === id);
                // brand + tier into NAME, the row's cycle kept (TT-082): see presetDraft
                if (p) updateCost(s.key, presetDraft(editConf, p, s.provider, s.tools?.[0], editPlan));
              }}>
                <option value="">pick a plan…</option>
                ${plans.map(p=>html`<option value=${p.id} key=${p.id}>${planDisplayName(p)}</option>`)}
              </select>
            </label>
            ${nameMode==="shown"?html`<label class="settings-band-cell">
              <span class="settings-band-label">name</span>
              <input class="settings-adjust-label" value=${editConf.label ?? ""}
                title="What you call this plan here. Renaming amends the open period; it does not record a price change."
                onChange=${e=>stageCost(s.key,{label:e.target.value})}
                onBlur=${()=>commitCost(s.key)}/>
            </label>`:null}
            <label class="settings-band-cell">
              <span class="settings-band-label">price</span>
              ${cadence === "none" ? html`<span class="mono text-dim" style=${{fontSize:12, padding:"6px 0"}}>prepaid wallet</span>` : html`
              <span class="mono settings-adjust-money"><span>$</span><input
                value=${(cadence==="annual"?editConf.priceYr:editConf.price) ?? ""}
                onChange=${e=>stageCost(s.key,cadence==="annual"?{priceYr:e.target.value}:{price:e.target.value})}
                onBlur=${()=>commitCost(s.key)}/><span>/${cadence==="annual"?"yr":"mo"}</span></span>
              ${provenance?html`<span class=${`settings-plan-provenance is-${provenance.source}`}>${provenanceText}</span>`:null}`}
            </label>
            <div class="settings-band-cell">
              <span class="settings-band-label">cycle</span>
              <div class="settings-adjust-cadence" role="group" aria-label="cadence">
                <button type="button" class=${cadence==="monthly" ? "is-active" : ""}
                  aria-pressed=${cadence === "monthly"}
                  onClick=${()=>updateCost(s.key,{cadence:"monthly",price:editPlan?.price ?? editConf.price ?? "",priceYr:null})}>MO</button>
                <button type="button" class=${cadence==="annual" ? "is-active" : ""}
                  aria-pressed=${cadence === "annual"}
                  onClick=${()=>updateCost(s.key,{cadence:"annual",priceYr:editPlan?.priceYr ?? editConf.priceYr ?? (editConf.price ? String(Number(editConf.price) * 12) : ""),price:null})}>YR</button>
                <button type="button" class=${cadence==="none" ? "is-active" : ""}
                  aria-pressed=${cadence === "none"}
                  title="Prepaid wallet funded by credit purchases, no recurring bill"
                  onClick=${()=>updateCost(s.key,{cadence:"none",price:null,priceYr:null,startDate:""})}>Prepaid</button>
              </div>
            </div>
            <label class="settings-band-cell">
              <span class="settings-band-label">via</span>
              <select class="settings-adjust-managed" value=${server?.managed_via ?? "provider_direct"}
                disabled=${!server||busy===`managed:${s.key}`}
                title="Where the charge actually lives. It decides where the renewal card sends you to cancel."
                onChange=${e=>saveManagedVia(s, e.target.value)}>
                <option value="provider_direct">Provider</option>
                <option value="apple_app_store">App Store</option>
                <option value="google_play">Google Play</option>
                <option value="other">Other</option>
              </select>
            </label>
            ${cadence !== "none" ? html`<label class="settings-band-cell">
              <span class="settings-band-label">start</span>
              <input type="date" value=${editConf.startDate ?? ""} class=${editConf.startDate ? "" : "is-empty"}
                onChange=${e=>updateCost(s.key,{startDate:e.target.value})}/>
            </label>` : null}
            ${server ? html`<div class="settings-band-cell settings-band-actions">
              <span class="settings-band-label">actions</span>
              ${server?.pending_effective_on ? html`<span class="mono text-dim" style=${{fontSize:11}}>scheduled: ${server.pending_label ?? server.label} ${settingsMoney(server.pending_price)}/${(server.pending_cadence ?? server.cadence)==="annual"?"yr":"mo"} from ${server.pending_effective_on}</span>` : null}
              ${server.status === "canceled"
                ? html`<div class="settings-plan-actions">
                    <span class="settings-plan-ended mono">ended ${server.canceled_at ? String(server.canceled_at).slice(0,10) : ""}</span>
                    <button type="button" class="settings-plan-action" disabled=${!!busy}
                      title="Reopens the charge from today. The canceled stretch stays a gap in history."
                      onClick=${()=>reactivatePlan(s)}>${busy===`reactivate:${s.key}`?"reactivating…":"Reactivate"}</button>
                  </div>`
                : openReview ? html`<span class="mono text-dim" style=${{fontSize:11}}>Use the renewal decision bar above.</span>`
                : endingPlan === localKey
                  ? html`<div class="settings-plan-actions">
                      <button type="button" class="settings-plan-action is-end" disabled=${!!busy}
                        onClick=${()=>endPlan(s)}>${busy===`end:${s.key}`?"ending…":"End it"}</button>
                      <button type="button" class="settings-plan-action" onClick=${()=>setEndingPlan(null)}>Go back</button>
                    </div>`
                  : html`<div class="settings-plan-actions">
                      <button type="button" class=${`settings-plan-action ${planAction.decision==="keep"?"is-recorded":""}`}
                        disabled=${!!busy || !planAction.reviews.length}
                        title=${planAction.reviews.length
                          ? `Records that you are keeping this plan through the ${fmtDateOnly(planAction.renewalOn)} renewal.`
                          : "Set a start date to enable renewal tracking."}
                        onClick=${()=>decidePlan(s, planAction.reviews, "keep")}>${busy===`decide:keep:${s.key}`?"recording…":"Renew"}</button>
                      <button type="button" class=${`settings-plan-action ${planAction.decision==="downgrade"?"is-recorded":""}`}
                        disabled=${!!busy || !planAction.reviews.length}
                        title=${planAction.reviews.length
                          ? "Records a downgrade, then lets you update the plan, price, and effective date."
                          : "Set a start date to enable renewal tracking."}
                        onClick=${()=>decidePlan(s, planAction.reviews, "downgrade")}>${busy===`decide:downgrade:${s.key}`?"recording…":"Downgrade"}</button>
                      <button type="button" class="settings-plan-action is-end" disabled=${!!busy}
                        title="Stops the charge from today and moves it to Archive. History stays intact."
                        onClick=${()=>setEndingPlan(localKey)}>Cancel</button>
                    </div>`}
              ${server.status !== "canceled" && !openReview && !planAction.reviews.length ? html`<span class="mono text-dim" style=${{fontSize:11}}>Set a start date to track renewals.</span>` : null}
              ${server.status !== "canceled" && planAction.decision ? html`<span class="mono settings-plan-recorded">${fmtDateOnly(planAction.renewalOn)} renewal: ${planAction.decision==="keep"?"renew":planAction.decision} recorded</span>` : null}
            </div>` : null}
          </div>
          ${pendingIntent && pendingIntent.key === localKey ? html`
          <div class="settings-plan-intent flex flex-col gap-1.5 border-l-2 border-[#00E5FF] pl-2.5 py-2 mt-3" style=${{background:"rgba(0,229,255,.045)"}}>
            <div class="text-[12px] text-ink">
              The charge changed${pendingIntent.fromPrice != null ? html` from <span class="mono">${settingsMoney(pendingIntent.fromPrice)}</span>` : ""}. Is this a plan change, or a wrong number?
            </div>
            <div class="flex gap-1.5 items-center flex-wrap">
              <button type="button" class="text-[12px] uppercase tracking-[.08em] border border-[#00E5FF] text-[#00E5FF] px-2.5 py-1 rounded"
                onClick=${()=>commitIntent("change")}>A plan change</button>
              <button type="button" class="text-[12px] uppercase tracking-[.08em] border border-[#C084FC] text-[#C084FC] px-2.5 py-1 rounded"
                onClick=${()=>commitIntent("correction")}>Fixing a wrong number</button>
              <button type="button" class="text-[12px] uppercase tracking-[.08em] border border-lineb text-dim px-2.5 py-1 rounded"
                onClick=${()=>{ setPendingIntent(null); dropLocalDraft(s); }}>Discard change</button>
            </div>
          </div>` : null}
          ${server && !isCanceled && (linkedTools.length > 1 || linkedTools.some(t => t.is_active === false)) ? html`
          <div class="settings-band mt-3" style=${{alignItems:"center", flexWrap:"wrap", gap:12}}>
            <span class="settings-band-label" style=${{marginRight:4}}>tools in this plan</span>
            ${linkedTools.map((tool) => {
              const active = tool.is_active !== false;
              const isBusy = busy === `tool:${tool.id}`;
              return html`<div key=${tool.id} class="flex items-center gap-2 border border-lineb rounded px-2.5 py-1.5" style=${{opacity: active ? 1 : 0.55}}>
                <${ToolIcon} tool=${displayToolName(tool.name)} size=${18}/>
                <span class="text-[12px] text-ink">${displayToolName(tool.name)}</span>
                <button type="button" class="settings-plan-action" style=${{padding:"3px 8px"}}
                  disabled=${!!busy}
                  title=${active ? `Hide ${displayToolName(tool.name)} from Ultra and active pools without canceling ${planName}` : `Restore ${displayToolName(tool.name)} to active tracking`}
                  onClick=${()=>toggleToolActive(tool)}>
                  ${isBusy ? "…" : active ? "Deactivate" : "Restore"}
                </button>
              </div>`;
            })}
          </div>` : null}
          ${restateNote && server && restateNote.subId === server.id ? html`
          <div class="text-[12px]" style=${{color:COLORS.ready}}>${restateNote.text}</div>` : null}
          ${restateDue ? html`
          <div class="settings-plan-intent settings-restate-due flex flex-col gap-1.5 border-l-2 border-[#00E5FF] pl-2.5 py-1.5 mt-3" style=${{background:"rgba(0,229,255,.045)"}}>
            <div class="text-[12px] text-ink">
              ${restateDue.decision === "upgrade" ? "Upgrade" : "Downgrade"} recorded ${String(restateDue.decided_at ?? "").slice(0,10)}, new plan details not saved yet: ledger still shows ${server.label} ${settingsMoney(server.price)}/${server.cadence==="annual"?"yr":"mo"}.
            </div>
            <${RestatePlanStep} review=${restateDue} server=${server} plans=${purchasablePlans(s.provider)} primaryTool=${primaryTool}
              sb=${sb} today=${localDateISO(now)}
              onApplied=${(subId, text) => { setRestateNote({ subId, text }); onRestated(subId); }}
              onLater=${(subId) => setRestateCollapsed(prev => new Set(prev).add(subId))}/>
          </div>` : null}
          ${ribbonInformative?html`<div class="settings-ribbon">
            <div class="settings-band-label">Billing history</div>
            <div class="settings-ribbon-track">
              ${ribbon.map(seg=>html`<div key=${seg.key} class=${`settings-ribbon-seg ${seg.open?"is-open":""}`} style=${{flex:`0 0 ${seg.weight}%`}}
                title=${`${seg.reason} · ${seg.unbounded?"since before Tokenburn":seg.startedOn} → ${seg.endedOn ?? "open"}`}>
                <div class="settings-ribbon-price mono">
                  <span>${seg.price!=null?settingsMoney(seg.price):"—"}</span>
                  <small>${seg.cadence==="annual"?"/yr":seg.cadence==="monthly"?"/mo":""}</small>
                  ${seg.open?html`<span class="settings-ribbon-open">open</span>`:null}
                </div>
                <div class="settings-ribbon-dates mono">${seg.reason.replace(/_/g," ")} · ${seg.unbounded?"◂":""}${seg.startedOn} → ${seg.endedOn ?? ""}</div>
              </div>`)}
            </div>
            <div class=${`settings-ribbon-note mono ${chainFaults.length?"is-broken":""}`}>${chainFaults.length
              ? `history issue: ${chainFaults.join(" · ")}`
              : "billing history complete. Past days keep the rate paid then"}</div>
          </div>`:null}
        </div>`:null}
        ${drawerTab==="credits"?html`<div class="settings-credits-tab">
          <div class="settings-credits-module">
          ${subBalanceBuckets.length?null:html`<div class="settings-credit-empty mono">
            No credit balance is tracked for ${s.tools?.[0] ?? "this tool"}. Record a purchase below and it
            is kept, dated, in this row's Timeline.
          </div>`}
          ${subBalanceBuckets.map(b=>{
            const draft = balanceDrafts[b.bucket_id] || {};
            const cycle = creditCycleModel(b);
            const money = b.unit === "usd";
            const unitSuffix = money ? "" : b.unit === "credits" ? "cr" : b.unit === "percent" ? "%" : (b.unit || "");
            const availLabel = money ? "available balance" : b.unit === "percent" ? "available (%)" : `available ${b.unit || "credits"}`;
            const rolloverOn = draft.rollover != null ? !!draft.rollover : !!b.rollover;
            return html`<div class="settings-credit-pool" key=${b.bucket_id}>
              <div class="settings-band">
                <div class="settings-band-cell" style=${{flex:"0 0 150px"}}>
                  <span class="settings-band-label">pool</span>
                  <span class="settings-credit-pool-name mono">${b.label ?? "credits"}</span>
                  ${b.measured_at ? html`<span class="mono text-faint" style=${{fontSize:11}}>updated ${String(b.measured_at).slice(0,10)}</span>` : null}
                </div>
                <label class="settings-band-cell settings-band-primary" style=${{flex:"0 0 168px"}}>
                  <span class="settings-band-label">${availLabel}</span>
                  <span class="mono settings-adjust-money">${money?html`<span>$</span>`:html`<span></span>`}<input
                    class="settings-credit-balance-input" inputMode="decimal"
                    value=${draft.remaining ?? ""} placeholder=${formatPoolAmount(b.remaining, b.unit) || "—"}
                    onChange=${e=>setBalanceDraft(b.bucket_id, "remaining", e.target.value)}
                    onBlur=${()=>{ const d=parseAmount(draft.remaining); if(d!=null && !Number.isNaN(d) && d!==Number(b.remaining??NaN)) saveManualBalance(b); }}/><span>${unitSuffix}</span></span>
                </label>
                <label class="settings-band-cell" style=${{flex:"0 0 104px"}}>
                  <span class="settings-band-label">grant <i>opt</i></span>
                  <input class="settings-credit-field-input" inputMode="decimal"
                    title="What the plan grants each cycle. Terms change; edit it here."
                    value=${draft.allotment ?? ""} placeholder=${formatPoolAmount(b.allotment, b.unit) || "none"}
                    onChange=${e=>setBalanceDraft(b.bucket_id, "allotment", e.target.value)}
                    onBlur=${()=>{ const v=parseAmount(draft.allotment); if(v!=null && !Number.isNaN(v) && v!==Number(b.allotment??NaN)) saveManualBalance(b); }}/>
                </label>
                <label class="settings-band-cell" style=${{flex:"0 0 140px"}}>
                  <span class="settings-band-label">${rolloverOn?"rolls to":"resets"} <i>opt</i></span>
                  <input type="date" class="settings-credit-field-input"
                    title="Next reset. Changing this moves the anchor; the cycle length is left as-is."
                    value=${draft.resetAt ?? ""}
                    onFocus=${e=>{ try { e.currentTarget.showPicker?.(); } catch {} }}
                    onChange=${e=>setBalanceDraft(b.bucket_id, "resetAt", e.target.value)}
                    onBlur=${()=>{ if((draft.resetAt ?? "") !== (draft._seed?.resetAt ?? "")) saveManualBalance(b); }}/>
                </label>
                <div class="settings-band-cell" style=${{flex:"0 0 108px"}}>
                  <span class="settings-band-label">rollover</span>
                  <button type="button" class=${`settings-plan-action ${rolloverOn ? "is-recorded" : ""}`}
                    style=${{minHeight:34, width:"100%"}}
                    disabled=${busy===`balance:${b.bucket_id}`}
                    title="Toggle whether unused balance carries over into the next cycle (useful for grandfathered plans)."
                    onClick=${async ()=>{
                      const nextRollover = !rolloverOn;
                      setBalanceDraft(b.bucket_id, "rollover", nextRollover);
                      if (sb) {
                        setBusy(`balance:${b.bucket_id}`);
                        try {
                          const { error } = await sb.from("limit_buckets").update({ rollover: nextRollover }).eq("id", b.bucket_id);
                          if (error) throw error;
                          onChanged?.();
                        } catch (e) { setDrawerStatus({ kind:"err", text:`Rollover update failed: ${e.message || "unknown error"}` }); }
                        setBusy("");
                      }
                    }}>${rolloverOn ? "Carries over" : "Expires"}</button>
                </div>
                ${cycle?html`<div class="settings-band-cell settings-band-bar">
                  <span class="settings-band-label">${cycle.pct!=null?"this cycle":"balance"}${cycle.over?html` <i>over grant</i>`:cycle.pct==null?html` <i>no grant set</i>`:null}</span>
                  <div class="settings-credit-track" title=${cycle.pct==null
                      ? "No grant is recorded for this pool, so no ceiling is drawn for it."
                      : cycle.over ? "Above the cycle grant. Rollover stacks on top of the refill."
                      : cycle.rollover ? "Unspent credits roll forward into the next cycle."
                      : "Unspent credits expire at the reset. This is the use-it-or-lose-it pool."}>
                    <div class=${`settings-credit-fill ${cycle.pct==null?"is-unbounded":""}`} style=${{width:`${cycle.pct ?? 100}%`}}></div>
                    <span class="settings-credit-readout mono">${formatPoolAmount(cycle.remaining, cycle.unit) || "—"}<small>${cycle.pct!=null?` of ${formatPoolAmount(cycle.allotment, cycle.unit)}`:money?" balance":` ${b.unit || "credits"}`}</small></span>
                  </div>
                </div>`:null}
                ${busy===`balance:${b.bucket_id}`?html`<div class="settings-band-cell settings-credit-balance-status"><span class="settings-band-label">&nbsp;</span><span>saving…</span></div>`:null}
              </div>
            </div>`;})}
            ${canPurchase ? html`<div class="settings-band settings-credit-add-band">
              <div class="settings-band-cell" style=${{flex:"0 0 200px"}}>
                <span class="settings-band-label">add credits</span>
                <span class="settings-credit-pool-name mono">a dated top-up</span>
              </div>
              <label class="settings-band-cell" style=${{flex:"0 0 168px"}}>
                <span class="settings-band-label">cost</span>
                <span class="mono settings-adjust-money"><span>$</span><input class="settings-credit-field-input settings-credit-number" inputMode="decimal"
                  aria-invalid=${!!entryErrors.cost} placeholder="0.00" value=${entryDraft.paidUSD ?? ""}
                  onChange=${e=>{setEntryDraft({...entryDraft, paidUSD:e.target.value});setEntryErrors({});}}/><span></span></span>
              </label>
              <label class="settings-band-cell" style=${{flex:"0 0 132px"}}>
                <span class="settings-band-label">value</span>
                <input class="settings-credit-field-input mono settings-credit-number" inputMode="decimal"
                  aria-invalid=${!!entryErrors.value} placeholder=${b0Unit} value=${entryDraft.qty ?? ""}
                  onChange=${e=>{setEntryDraft({...entryDraft, qty:e.target.value});setEntryErrors({});}}/>
              </label>
              <label class="settings-band-cell" style=${{flex:"0 0 158px"}}>
                <span class="settings-band-label">date</span>
                <input type="date" class="settings-credit-field-input mono" aria-invalid=${!!entryErrors.date}
                  value=${entryDraft.date ?? localDateISO()} onFocus=${e=>{ try { e.currentTarget.showPicker?.(); } catch {} }}
                  onChange=${e=>{setEntryDraft({...entryDraft, date:e.target.value});setEntryErrors({});}}/>
              </label>
              <div class="settings-band-spacer"></div>
              <div class="settings-band-cell settings-band-actions">
                <span class="settings-band-label"></span>
                <button class="settings-credit-add settings-plan-action"
                  disabled=${busy===`grant:${s.key}`}
                  onClick=${async ()=>{
                  const checked = validateCreditEntry({ cost:entryDraft.paidUSD, value:entryDraft.qty, date:entryDraft.date || localDateISO() });
                  if (!checked.valid) { setEntryErrors(checked.errors); return; }
                  setBusy(`grant:${s.key}`); setMsg("");
                  try {
                    // credit_grants.bucket_id is NOT NULL (migration 22), so a
                    // top-up needs a pool to land in. A tool metered only by
                    // percentage windows has none, which used to mean the first
                    // purchase could never be recorded at all. Create it here,
                    // from what was actually entered: a purchased pool is a
                    // drawn-down balance with no cycle reset, and its unit is
                    // credits when a quantity was given and dollars when the
                    // entry is cost alone.
                    let bucket = poolForPurchase(subBalanceBuckets);
                    if (!bucket) {
                      const toolIds = toolIdsForClientSub(s, subIndex);
                      if (!toolIds.length) throw new Error("this row has no tool to attach a credit pool to");
                      // A retired purchasable pool (Claude's usage credits) is
                      // the purchase log: the grant lands there, the pool stays
                      // retired, and no balance dial comes back.
                      const { data: prior, error: priorErr } = await sb.from("limit_buckets")
                        .select("id,unit").in("tool_id", toolIds).eq("purchasable", true).limit(1);
                      if (priorErr) throw priorErr;
                      if (prior?.length) bucket = { bucket_id: prior[0].id, unit: prior[0].unit };
                    }
                    if (!bucket) {
                      const toolIds = toolIdsForClientSub(s, subIndex);
                      const unit = checked.value.creditValue == null ? "usd" : "credits";
                      const { data: made, error: bucketErr } = await sb.from("limit_buckets").insert({
                        tool_id: toolIds[0],
                        label: unit === "usd" ? "usage credits" : "purchased credits",
                        kind: "prepaid_balance",
                        reset_kind: "none",
                        intent: "conserve",
                        feed_style: "snapshot",
                        unit,
                        rollover: true,
                        purchasable: true,   // TT-056: a hand-created top-up pool is by definition purchasable
                      }).select("id").single();
                      if (bucketErr) throw bucketErr;
                      bucket = { bucket_id: made.id, unit };
                    }
                    const payload = creditGrantInsertPayload({
                      bucketId: bucket.bucket_id,
                      subscriptionId: server?.id ?? null,
                      cost: checked.value.cost,
                      creditValue: checked.value.creditValue,
                      unit: bucket.unit,
                      date: checked.value.date,
                    });
                    const { error } = await sb.from("credit_grants").insert(payload);
                    if (error) throw error;
                    onChanged?.();
                    setDrawerStatus({ kind:"ok", text: checked.value.creditValue == null
                      ? `Recorded ${settingsMoney(checked.value.cost)} paid`
                      : `Recorded ${settingsMoney(checked.value.cost)} paid for ${checked.value.creditValue} ${bucket.unit}` });
                    setEntryDraft({ rollover:true, date:localDateISO() });
                    setEntryErrors({});
                  } catch (e) { setDrawerStatus({ kind:"err", text:`Grant failed: ${e.message||"unknown error"}` }); }
                  setBusy("");
                }}>${busy===`grant:${s.key}`?"adding…":"Add"}</button>
              </div>
            </div>
            ${Object.values(entryErrors).length?html`<div class="settings-credit-error text-[12px]" style=${{color:COLORS.critical}}>${Object.values(entryErrors)[0]}</div>`:null}` : null}
          </div>

          ${pendingRise && subBalanceBuckets.some(b => b.bucket_id === pendingRise.bucket.bucket_id) ? html`
        <div class="settings-balance-intent flex flex-col gap-1.5 border-l-2 border-[#00E5FF] pl-2.5 py-1.5" style=${{background:"rgba(0,229,255,.045)"}}>
          <div class="settings-balance-intent-text text-[12px] text-ink">
            That balance went <span class="mono">+${pendingRise.amount} ${pendingRise.unit}</span>. Did the plan refill, or did you top up?
          </div>
          <div class="flex gap-1.5 items-center flex-wrap">
            <button class="text-[12px] uppercase tracking-[.08em] border border-[#00E5FF] text-[#00E5FF] px-2 py-1"
              onClick=${()=>commitRise("plan_grant")}>The plan refilled</button>
            <button class="text-[12px] uppercase tracking-[.08em] border border-[#C084FC] text-[#C084FC] px-2 py-1"
              onClick=${()=>commitRise("purchase")}>I topped up</button>
          </div>
          <div class="settings-balance-intent-text text-[12px] text-faint">
            A refill costs nothing; the plan price already paid for it. A top-up is money, and its cost is not on
            this screen, so it records without one and shows as "cost not set" until you add it.
          </div>
        </div>` : ""}
        </div>`:null}
        ${drawerTab==="timeline"?html`<div class="settings-timeline-tab">
          <div class="settings-timeline-module">
            <span id=${timelineHeadingId} class="settings-module-title">Timeline</span>
            ${timelineRows.length === 0 ? html`<div class="settings-empty-state">No plan changes or credit purchases yet.</div>` : html`
            <div class="settings-timeline-list"
              tabIndex=${0} role="region" aria-labelledby=${timelineHeadingId}>
              ${timelineRows.map((row)=>{
                const per = row.cadence==="annual" ? "/yr" : row.cadence==="monthly" ? "/mo" : "";
                const planAmount = row.tag==="PLAN" ? settingsMoneyWhole(row.amount) : null;
                return html`<div class="settings-timeline-entry flex flex-col gap-1" key=${row.key} style=${{opacity:row.current === false ? .78 : 1}}>
                  ${row.current?html`<span class="settings-timeline-status text-[#00E5FF]">current</span>`:row.endedOn?html`<span class="settings-timeline-status text-dim">until ${row.endedOn}</span>`:null}
                  <div class="settings-timeline-row flex items-center gap-2.5 text-[13px] bg-obsidian border border-line rounded px-3 py-2">
                    <span class="settings-timeline-tag text-[11px] uppercase tracking-[.1em] text-dim border border-lineb px-1.5 py-0.5">${row.tag}</span>
                    ${row.label?html`<span class="settings-timeline-value mono text-ink">${row.label}</span>`:null}
                    ${row.amount!=null?html`<span class="settings-timeline-value mono text-ink">${row.tag==="PLAN"?`${planAmount}${per}`:`${row.amount} ${row.unit||""}`}</span>`:null}
                    ${row.cost!=null?html`<span class="settings-timeline-value mono text-ink">${settingsMoney(row.cost)} paid</span>`:null}
                    <span class="settings-timeline-date text-dim mono ml-auto">${row.date||"—"}</span>
                  </div>
                </div>`;})}
            </div>`}
          </div>
        </div>`:null}
        ${drawerTab==="reported"?html`<div class="settings-reported-tab">
          <${AlsoReported} observations=${rowObserved} sb=${sb} onChanged=${onChanged} onOpenPlan=${()=>setDrawerTab("plan")}/>
        </div>`:null}
        ${drawerTab==="notes"?html`<div class="settings-notes-tab">
          <div class="settings-notes-module">
            <span id=${notesHeadingId} class="settings-module-title">Notes</span>
            <textarea class="settings-notes-input"
              ref=${sizeSettingsNoteInput}
              rows=${1}
              value=${noteDrafts[localKey] ?? ""}
              onChange=${e=>setNoteDrafts((current)=>({ ...current, [localKey]:e.target.value }))}
              onInput=${autoSizeSettingsNote}
              aria-labelledby=${notesHeadingId}
              placeholder="Add a note about this subscription"></textarea>
            <button type="button" class="settings-notes-save"
              disabled=${!noteDrafts[localKey]?.trim()}
              onClick=${e=>{
                if (!saveNote(s)) return;
                setDrawerStatus({ kind:"ok", text:"Note saved" });
                const input = e.currentTarget.parentElement?.querySelector(".settings-notes-input");
                if (input) input.style.height = "auto";
              }}>Save</button>
            ${noteRows.length === 0 ? html`<div class="settings-empty-state">No notes yet.</div>` : html`
            <div class="settings-note-history"
              tabIndex=${0} role="region" aria-label="Saved notes">
              ${noteRows.map((note,index)=>html`<div class="settings-note-row" key=${`${note.date}:${index}`}>
                <span class="settings-note-date mono text-dim">${note.date}</span>
                <span class="settings-note-text text-ink">${note.text}</span>
              </div>`)}
            </div>`}
          </div>
        </div>`:null}
        </div>

      </div>`:null}
    </div>`;
  };
  const saveErrorBanner = saveErr
    ? html`<div class="text-[12px] mb-2 px-3 py-2 border" style=${{color:COLORS.critical,borderColor:COLORS.critical+"55",background:COLORS.critical+"11"}}>${saveErr}</div>`
    : null;

  const activeCommitment = activeRows.reduce((sum, row) => {
    const sc = storedFor(subCosts, row);
    const rowConf = typeof sc === "object" ? sc : (sc != null ? { price: sc } : {});
    return sum + monthlyCommitmentForSub(serverSubFor(row), rowConf);
  }, 0);
  const dueRenewalsCount = activeRows.filter((row) => {
    const srv = serverSubFor(row);
    return !!(srv && marks.bySubscription[srv.id]);
  }).length;
  const visibleSettingsTab = settingsTab === "archive" && archivedRows.length === 0 ? "active" : settingsTab;
  const usableCatalog = catalog ? catalog.filter(c => c.slug !== "codex" && c.slug !== "chatgpt-plus") : null;
  const isTrackedCatalog = (c) => have.has(c.name) || (c.slug === "chatgpt" && hasOpenAiChatGpt);
  const addableCatalog = usableCatalog ? usableCatalog.filter(c => !isTrackedCatalog(c)) : null;

  return html`<div class="settings-shell">
    <div class="settings-summary-bar">
      <div class="settings-subtabs" role="tablist" aria-label="Settings views">
        <button type="button" role="tab" aria-selected=${visibleSettingsTab==="active"}
          class=${"settings-subtab "+(visibleSettingsTab==="active"?"is-active":"")}
          onClick=${()=>{ setSettingsTab("active"); onRouteStateChange?.({ settingsTab:"active", openKey:null }); }}>
          Active <span class="settings-subtab-count mono">${activeRows.length}</span>
        </button>
        <button type="button" role="tab" aria-selected=${visibleSettingsTab==="add"}
          class=${"settings-subtab "+(visibleSettingsTab==="add"?"is-active":"")}
          onClick=${()=>{ setSettingsTab("add"); onRouteStateChange?.({ settingsTab:"add", openKey:null }); }}>
          Add a tool ${addableCatalog?html`<span class="settings-subtab-count mono">${addableCatalog.length}</span>`:null}
        </button>
        <button type="button" role="tab" aria-selected=${visibleSettingsTab==="archive"}
          class=${"settings-subtab "+(visibleSettingsTab==="archive"?"is-active":"")}
          onClick=${()=>{ setSettingsTab("archive"); onRouteStateChange?.({ settingsTab:"archive", openKey:null }); }}>
          Archive <span class="settings-subtab-count mono">${archivedRows.length}</span>
        </button>
      </div>
      <div class="settings-summary-metrics">
        <span class="mono">${activeRows.length} active</span>
        <span class="mono text-ink">${settingsMoneyWhole(activeCommitment)}/mo</span>
        ${dueRenewalsCount > 0 ? html`<span class="settings-due-pill mono">${dueRenewalsCount} ${dueRenewalsCount === 1 ? "renewal" : "renewals"} due</span>` : null}
      </div>
    </div>

    ${saveErrorBanner}

    ${visibleSettingsTab === "active" ? html`<div class="settings-tab-panel" role="tabpanel">
      <div ref=${settingsListRef} class="settings-resting-scroll">
      ${activeRows.length === 0 ? html`<div class="settings-empty-state">
        <div>No active subscriptions yet.</div>
        <button type="button" class="settings-plan-action mt-2" onClick=${()=>setSettingsTab("add")}>Browse tools to add</button>
      </div>` : html`
      <div class="settings-active-list">
        ${activeRows.map(ledgerRow)}
      </div>
      <div class="text-[12px] text-dim mt-2">30-day heatmaps show daily usage intensity. Hours and conversations come from local session logs${activity&&activity.length?"":" (collecting)"}.</div>`}
      </div>
    </div>` : null}

    ${visibleSettingsTab === "add" ? html`<div class="settings-tab-panel" role="tabpanel">
      <div class="settings-resting-scroll">
      ${(()=>{
      const q = catalogQuery.trim().toLowerCase();
      const archivedRowByTool = new Map();
      for (const row of archivedRows) {
        for (const t of row.tools || []) archivedRowByTool.set(t, row);
      }
      const activeRowByTool = new Map();
      for (const row of activeRows) {
        for (const t of row.tools || []) activeRowByTool.set(t, row);
      }
      const matchesQuery = (c) => !q || c.name.toLowerCase().includes(q) || (c.provider || "").toLowerCase().includes(q);
      const matchesFeed = (c) => {
        if (catalogFeed === "all") return true;
        const kind = catalogFeedInfo(c).kind;
        return catalogFeed === "manual" ? kind === "manual" : kind !== "manual";
      };
      const addable = addableCatalog ? addableCatalog.filter(c => matchesQuery(c) && matchesFeed(c)) : null;
      const trackedMatches = usableCatalog && q ? usableCatalog.filter(c => isTrackedCatalog(c) && matchesQuery(c)) : [];
      const addFound = (slug) => {
        const c = (addableCatalog || []).find(x => x.slug === slug);
        if (!c) return;
        setCatalogQuery(""); setCatalogFeed("all");
        if (onboardSlug !== slug) openOnboard(c);
      };
      return html`
      <${FindMyTools} catalog=${usableCatalog} onAdd=${addFound}/>
      <section class="add-tool-guide" aria-label="Add any other tool with no code">
        <div class="add-tool-guide-title">Add any other tool with no code</div>
        <ol class="add-tool-guide-steps">
          <li>Use <strong>Find my tools</strong> above for local CLIs, or pick a preset below / click <strong>+ Custom tool</strong>.</li>
          <li>Open that tool's signed-in usage or billing page in Chrome, click the Tokenburn extension icon, and press <strong>Capture this page</strong>, then <strong>Save</strong>.</li>
          <li>Back in <strong>Settings -> Active</strong>, open the tool's <strong>Also reported</strong> tab and click <strong>Track</strong> on the numbers you want on your board.</li>
        </ol>
      </section>
      <div class="settings-catalog-toolbar">
        <input type="search" class="settings-catalog-search" placeholder="Search tools..."
          aria-label="Search catalog tools"
          value=${catalogQuery} onInput=${e=>setCatalogQuery(e.target.value)} />
        <div class="settings-feed-filters" role="group" aria-label="Filter by feed type">
          ${[
            ["all","All","Show all catalog tools"],
            ["auto","Auto-fed","Tools read automatically by the local helper, an API key, or the browser extension"],
            ["manual","Manual","Tools updated by hand in Settings or via Capture this page in the extension"],
          ].map(([id, label, tip])=>html`
            <button key=${id} type="button" aria-pressed=${catalogFeed===id} title=${tip}
              class=${"settings-filter-pill "+(catalogFeed===id?"is-active":"")}
              onClick=${()=>setCatalogFeed(id)}>${label}</button>`)}
        </div>
        <button type="button" class=${"settings-custom-trigger "+(customOpen?"is-active":"")}
          onClick=${()=>{ setCustomOpen(!customOpen); setCustomMsg(""); }}>
          ${customOpen ? "Close custom tool" : "+ Custom tool"}
        </button>
      </div>

      ${customOpen ? (()=>{
        const d = customDraft;
        const shape = deriveCustomShape(d);
        const checked = validateCustomDraft(d, customNames());
        const bad = (field) => customShown && !!checked.errors[field];
        const errorList = customShown ? ["name","provider","amount","price","chargeCadence","resetDate"]
          .map(field => checked.errors[field]).filter(Boolean) : [];
        const adding = busy === "custom:add";
        return html`<div class="bg-panel border border-[#00E5FF] rounded-lg p-4 flex flex-col gap-3 mb-4">
          <div class="text-[13px] font-bold text-ink">Add a custom tool</div>
          <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">What is it
              <input class="w-44 mono text-[13px]" placeholder="Freepik" aria-invalid=${bad("name")}
                style=${bad("name")?{borderColor:COLORS.conserve}:null}
                value=${d.name} onChange=${e=>setCustom({name:e.target.value})}/>
            </label>
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">Who bills you
              <input class="w-36 mono text-[13px]" placeholder="required" aria-invalid=${bad("provider")}
                style=${bad("provider")?{borderColor:COLORS.conserve}:null}
                value=${d.provider} onChange=${e=>setCustom({provider:e.target.value})}/>
            </label>
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">${shape.reset_kind==="none"?"How many you have":"How many you get"}
              <input class="w-24 mono text-[13px]" placeholder="5000" aria-invalid=${bad("amount")}
                style=${bad("amount")?{borderColor:COLORS.conserve}:null}
                value=${d.amount} onChange=${e=>setCustom({amount:e.target.value})}/>
            </label>
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-dim">Of what
              <select class="w-32" value=${d.unit} onChange=${e=>setCustom({unit:e.target.value})}>
                ${CUSTOM_UNITS.map(([value,label])=>html`<option value=${value} key=${value}>${label}</option>`)}
              </select>
            </label>
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-dim">Refills on
              <input type="date" class="w-36 mono text-[12px]" aria-invalid=${bad("resetDate")}
                style=${bad("resetDate")?{borderColor:COLORS.conserve}:null}
                value=${d.resetDate} onChange=${e=>setCustom({resetDate:e.target.value, ...(e.target.value?{}:{rollover:false})})}/>
            </label>
            <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-dim">Price
              <span class="mono text-[13px]"><span class="text-dim">$</span><input class="w-20" placeholder="—"
                aria-invalid=${bad("price")} style=${bad("price")?{borderColor:COLORS.conserve}:null}
                value=${d.price} onChange=${e=>setCustom({price:e.target.value})}/><span class="text-dim text-[12px]">${d.chargeCadence==="annual"?"/yr":d.chargeCadence==="monthly"?"/mo":d.chargeCadence==="none"?" once":""}</span></span>
            </label>
            <div class="flex flex-col gap-1">
              <span class="text-[11px] uppercase tracking-[.12em]" style=${bad("chargeCadence")?{color:COLORS.conserve}:{color:"var(--dim)"}}>How often it charges</span>
              <div class="flex gap-1" role="group" aria-label="charge cadence" aria-invalid=${bad("chargeCadence")}>
                ${[["none","Once"],["monthly","Monthly"],["annual","Yearly"]].map(([value,label])=>html`
                  <button key=${value} type="button" aria-pressed=${d.chargeCadence===value}
                    class=${"text-[12px] uppercase tracking-[.08em] border px-2 py-1 "+(d.chargeCadence===value?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")}
                    style=${bad("chargeCadence")&&d.chargeCadence!==value?{borderColor:COLORS.conserve}:null}
                    onClick=${()=>setCustom({chargeCadence:value})}>${label}</button>`)}
              </div>
            </div>
          </div>

          ${d.resetDate ? html`<div class="flex flex-col gap-1">
            <span class="text-[11px] uppercase tracking-[.12em] text-dim">On the refill date</span>
            <div class="flex gap-1">
              ${[[false,"What's left is gone"],[true,"What's left carries over"]].map(([value,label])=>html`
                <button key=${String(value)} type="button" class=${"text-[12px] uppercase tracking-[.08em] border px-2 py-1 "+(!!d.rollover===value?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")}
                  onClick=${()=>setCustom({rollover:value})}>${label}</button>`)}
            </div>
          </div>` : null}

          <div class="border-t border-line pt-3 flex flex-col gap-1.5">
            <div class="text-[12px] text-dim">${describeCustomShape(d)}</div>
            <details class="text-[11px] text-dim">
              <summary class="cursor-pointer select-none hover:text-ink">Technical details</summary>
              <div class="mono text-[11px] text-dim flex flex-wrap gap-x-4 gap-y-1 mt-1.5">
                <span>kind <b class="text-ink">${shape.kind}</b></span>
                <span>reset <b class="text-ink">${shape.reset_kind}${shape.reset_interval?` · every ${shape.reset_interval}`:""}</b></span>
                <span>charge <b class="text-ink">${["none","monthly","annual"].includes(d.chargeCadence)?(d.chargeCadence==="none"?"one-time":d.chargeCadence):"—"}</b></span>
                <span>intent <b class="text-ink">${shape.intent}</b></span>
                <span>feed <b class="text-ink">${shape.feed_style}</b></span>
                <span>dial <b class="text-ink">${shape.label}</b></span>
              </div>
            </details>
            <div class="text-[12px] text-dim">${shape.opening_reading
              ? "Opening balance is recorded right away."
              : "No reading recorded yet. Type the balance in Credits when ready."}</div>
          </div>

          ${errorList.length ? html`<div class="flex flex-col gap-1">
            ${errorList.map((line,i)=>html`<div key=${i} class="text-[12px]" style=${{color:COLORS.conserve}}>${line}</div>`)}
          </div>` : null}

          <div class="flex items-center gap-3">
            <button type="button" class="text-[12px] font-bold uppercase tracking-[.12em] border border-[#00E5FF] text-[#00E5FF] rounded px-4 py-1.5 disabled:opacity-40"
              disabled=${adding} onClick=${submitCustom}>${adding?"adding…":`Add ${(d.name||"").trim()||"it"}`}</button>
            <button type="button" class="text-[12px] uppercase tracking-[.08em] text-dim hover:text-ink" onClick=${closeCustom}>Cancel</button>
          </div>
          ${customMsg?html`<div class="text-[12px]" style=${{color:customMsg.startsWith("added")?COLORS.ready:COLORS.conserve}}>${customMsg}</div>`:null}
        </div>`;
      })() : null}

      ${catalog==null ? html`<div class="text-dim text-[12px]">Loading catalog…</div>`
      : !catalog.length ? html`<div class="text-dim text-[12px]">Catalog unreachable. Apply <span class="mono">db/seed.sql</span> or run <span class="mono">node helper/src/index.mjs --instantiate &lt;slug&gt;</span></div>`
      : addable.length === 0 ? html`<div class="settings-empty-state">
          <div>No untracked tools match${q ? ` "${catalogQuery.trim()}"` : ""}.</div>
          ${trackedMatches.length ? html`<div class="flex flex-wrap gap-2 mt-2">
            ${trackedMatches.map(c => {
              const targetRow = activeRowByTool.get(c.name) || archivedRowByTool.get(c.name);
              const isArch = archivedRowByTool.has(c.name);
              return targetRow ? html`<button key=${c.slug} type="button" class="settings-plan-action"
                onClick=${()=>{ setSettingsTab(isArch ? "archive" : "active"); openRow(localKeyFor(targetRow)); }}>
                ${c.name} is ${isArch ? "archived" : "active"} · Open
              </button>` : null;
            })}
          </div>` : !customOpen ? html`<button type="button" class="settings-plan-action mt-2" onClick=${()=>{ setCustomOpen(true); setCustomMsg(""); }}>Add custom tool</button>` : null}
        </div>`
      : html`<div class="settings-catalog-grid">
        ${addable.map(c=>{
          const icon = logoFor(c.name);
          const brand = brandOf(c.name);
          const mono = c.name.split(" ")[0].slice(0,2).toUpperCase();
          const isOpen = onboardSlug === c.slug;
          const feed = catalogFeedInfo(c);
          const card = html`<button type="button" aria-expanded=${isOpen}
            class=${"settings-catalog-card "+(isOpen?"is-open":"")} key=${c.slug}
            onClick=${()=>openOnboard(c)}>
            <div style=${{flex:"0 0 38px", height:38, display:"flex", alignItems:"center", justifyContent:"center"}}>
              ${icon ? html`<img src="./vendor/logos/${icon}" class="w-9 h-9 object-contain" alt=""/>` : html`<span class="text-[12px] font-bold" style=${{color:brand}}>${mono}</span>`}
            </div>
            <div class="flex flex-col min-w-0 flex-1 gap-0.5 text-left">
              <div class="text-[13px] font-semibold truncate text-ink">${c.name}</div>
              <span class=${`catalog-feed-badge is-${feed.kind} mono`}>${feed.badge}</span>
            </div>
            <span class="text-dim" style=${{fontSize:18, lineHeight:1}}>${isOpen?"−":"+"}</span>
          </button>`;
          if (!isOpen) return card;

          const d = onboardDraft;
          const plans = purchasablePlans(c.provider);
          const existingSub = activeProviderSub(c.provider);
          const attaching = !!(existingSub && d.attachMode && d.attachSubId);
          const apple = d.managedVia === "apple_app_store";
          const missing = attaching ? [] : onboardDraftMissing(d);
          const submitDisabled = missing.length > 0 || busy===c.slug;
          const form = html`<div key=${c.slug+":form"} class="bg-panel border border-[#00E5FF] rounded-lg p-4 flex flex-col gap-3" style=${{gridColumn:"1 / -1"}}>
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <div class="text-[13px] font-bold text-ink">Add ${c.name}</div>
              <span class=${`catalog-feed-badge is-${feed.kind} mono`}>${feed.badge} feed</span>
            </div>
            ${existingSub ? html`
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button"
                class=${"text-[12px] uppercase tracking-[.08em] border px-2.5 py-1 "+(attaching?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")}
                onClick=${()=>setOnboardDraft(prev=>({...prev, attachMode:true, attachSubId:existingSub.id}))}>
                Include in existing ${existingSub.label}
              </button>
              <button type="button"
                class=${"text-[12px] uppercase tracking-[.08em] border px-2.5 py-1 "+(!attaching?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")}
                onClick=${()=>setOnboardDraft(prev=>({...prev, attachMode:false}))}>
                Separate subscription
              </button>
            </div>` : null}
            ${attaching ? html`
            <div class="text-[12px] text-dim">
              Attaches <b class="text-ink">${c.name}</b> to your existing <b class="text-ink">${existingSub.label}</b> subscription without double-billing. Usage pools track independently.
            </div>
            ` : html`
            <div class="flex flex-wrap items-end gap-x-5 gap-y-3">
              <label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">Plan
                <select class="w-48" value=${d.planId ?? ""} onChange=${e=>{
                  const p = plans.find(x=>x.id===e.target.value) || null;
                  setOnboardDraft(prev=>({ ...prev, planId: e.target.value,
                    planLabel: p ? defaultPlanName(c.provider, p, c.name) : "",
                    cadence: "monthly",
                    priceEdit: false,
                    price: p?.price!=null ? String(p.price) : "",
                    priceYr: p?.priceYr!=null ? String(p.priceYr) : "" }));
                }}>
                  <option value="">Custom (no catalog plan)</option>
                  ${plans.map(p=>html`<option value=${p.id} key=${p.id}>${planDisplayName(p)}</option>`)}
                </select>
              </label>

              ${!d.planId ? html`<label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">Name it
                <input class="w-40 mono text-[13px]" placeholder="what you call it" value=${d.planLabel ?? ""}
                  onChange=${e=>setOnboardDraft(prev=>({...prev, planLabel:e.target.value}))}/>
              </label>` : null}

              ${d.cadence==="none" ? html`<div class="text-[12px] text-dim pb-1.5">Prepaid wallet: fund it from Credits after adding</div>`
              : (() => {
                const per = d.cadence==="annual" ? "yr" : "mo";
                const shown = (d.cadence==="annual" ? d.priceYr : d.price) ?? "";
                if (!d.priceEdit && shown !== "") return html`<div class="flex flex-col gap-1">
                  <span class="text-[11px] uppercase tracking-[.12em] text-dim">Price</span>
                  <div class="flex items-baseline gap-2 pb-1">
                    <span class="mono text-[13px] text-ink">$${shown}<span class="text-dim text-[12px]">/${per}</span></span>
                    <button type="button" class="text-[11px] uppercase tracking-[.08em] text-dim hover:text-[#00E5FF] underline"
                      onClick=${()=>setOnboardDraft(prev=>({...prev, priceEdit:true}))}>Edit price</button>
                  </div>
                </div>`;
                return html`<label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">Price
                  <span class="mono text-[13px]"><span class="text-dim">$</span><input class="w-20" placeholder="—"
                    value=${shown}
                    onChange=${e=>setOnboardDraft(prev=>({...prev, [d.cadence==="annual"?"priceYr":"price"]: e.target.value}))}/><span class="text-dim text-[12px]">/${per}</span></span>
                </label>`;
              })()}

              <div class="flex flex-col gap-1">
                <span class="text-[11px] uppercase tracking-[.12em] text-dim">Billed</span>
                <div class="flex gap-1">
                  ${[["monthly","Monthly"],["annual","Yearly"],["none","Prepaid"]].map(([v,label])=>{
                    const noAnnual = v === "annual" && !!d.planId && !d.priceYr && !d.priceEdit;
                    return html`<button key=${v} type="button" disabled=${noAnnual}
                      title=${noAnnual ? "This catalog plan has no published yearly price" : undefined}
                      class=${"text-[12px] uppercase tracking-[.08em] border px-2 py-1 "+(d.cadence===v?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")+(noAnnual?" opacity-40 cursor-not-allowed":"")}
                      onClick=${()=>setOnboardDraft(prev=>({...prev, cadence:v, ...(v==="none"?{lastBilled:"", dontKnow:false}:{})}))}>${label}</button>`;
                  })}
                </div>
              </div>

              ${d.cadence!=="none" ? html`<label class="flex flex-col gap-1 text-[11px] uppercase tracking-[.12em] text-white font-bold">Last billed
                <div class="flex items-center gap-2">
                  <input type="date" class=${"w-36 mono text-[12px]"+(d.lastBilled?"":" is-empty")} disabled=${d.dontKnow} value=${d.lastBilled ?? ""} onChange=${e=>setOnboardDraft(prev=>({...prev, lastBilled:e.target.value}))}/>
                  <label class="flex items-center gap-1.5 text-[12px] text-dim normal-case tracking-normal font-normal">
                    <input type="checkbox" style=${{width:14, height:14, padding:0, accentColor:"#00E5FF"}} checked=${!!d.dontKnow}
                      onChange=${e=>setOnboardDraft(prev=>({...prev, dontKnow:e.target.checked, lastBilled: e.target.checked?"":prev.lastBilled}))}/> don't know
                  </label>
                </div>
              </label>` : null}

              <div class="flex flex-col gap-1">
                <span class="text-[11px] uppercase tracking-[.12em] text-dim">Billed through</span>
                <div class="flex gap-1 flex-wrap">
                  ${[["provider_direct","Provider"],["apple_app_store","App Store"],["google_play","Google Play"],["other","Other"]].map(([v,label])=>html`
                    <button key=${v} type="button" class=${"text-[12px] uppercase tracking-[.08em] border px-2 py-1 "+(d.managedVia===v?"border-[#00E5FF] text-[#00E5FF]":"border-lineb text-dim")}
                      onClick=${()=>setOnboardDraft(prev=>({...prev, managedVia:v}))}>${label}</button>`)}
                </div>
              </div>
            </div>

            ${d.dontKnow ? html`<div class="text-[12px]" style=${{color:COLORS.conserve}}>No renewal review until a date is added.${apple?html` Check <b class="text-ink">iOS Settings → Subscriptions</b>.`:""}</div>`
            : apple ? html`<div class="text-[12px]" style=${{color:COLORS.conserve}}>Renewal reviews link to <b class="text-ink">iOS Settings → Subscriptions</b>.</div>`
            : null}`}

            <div class="flex items-center gap-3">
              <button type="button" class="text-[12px] font-bold uppercase tracking-[.12em] border border-[#00E5FF] text-[#00E5FF] rounded px-4 py-1.5 disabled:opacity-40"
                disabled=${submitDisabled} onClick=${()=>submitOnboard(c)}>${busy===c.slug?"adding…":(attaching ? `Attach ${c.name}` : `Add ${c.name}`)}</button>
              <button type="button" class="text-[12px] uppercase tracking-[.08em] text-dim hover:text-ink" onClick=${()=>{setOnboardSlug(null); setOnboardDraft({});}}>Cancel</button>
              ${missing.length && busy!==c.slug ? html`<span class="text-[12px] text-dim">Needed: ${missing.join(" · ")}</span>` : null}
            </div>
          </div>`;
          return [card, form];
        }).flat()}
      </div>`}
      ${msg?html`<div class="text-[12px] mt-2" style=${{color:msg.includes("failed")||msg.includes(":")&&!msg.includes("added")?COLORS.conserve:COLORS.ready}}>${msg}</div>`:null}
      `; })()}
      </div>
    </div>` : null}

    ${visibleSettingsTab === "archive" ? html`<div class="settings-tab-panel" role="tabpanel">
      <div ref=${settingsListRef} class="settings-resting-scroll">
      ${archivedRows.length === 0 ? html`<div class="settings-empty-state">No archived subscriptions yet. Canceled tools move here with their full Timeline and Notes intact.</div>`
      : html`<div class="settings-archive-grid">
        ${archivedRows.map(row => {
          const localKey = localKeyFor(row);
          if (openKey === localKey) {
            return html`<div key=${localKey} style=${{gridColumn:"1 / -1"}}>${ledgerRow(row)}</div>`;
          }
          const primaryTool = row.tools?.[0] || row.label;
          const icon = logoFor(primaryTool);
          const brand = brandOf(primaryTool);
          const mono = primaryTool.split(" ")[0].slice(0,2).toUpperCase();
          const ended = row.server?.ended_on || row.conf?.canceledAt || "";
          return html`<div key=${localKey} data-value-key=${localKey} class="settings-archive-card">
            <div style=${{flex:"0 0 32px", height:32, display:"flex", alignItems:"center", justifyContent:"center"}}>
              ${icon ? html`<img src="./vendor/logos/${icon}" class="w-8 h-8 object-contain" style=${{opacity:.7}} alt=""/>` : html`<span class="text-[11px] font-bold" style=${{color:brand}}>${mono}</span>`}
            </div>
            <div class="flex flex-col min-w-0 flex-1 gap-0.5">
              <div class="text-[13px] font-semibold truncate text-ink">${row.label}</div>
              <div class="text-[11px] mono text-dim truncate">${ended ? `Ended ${ended}` : "Canceled"}</div>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" class="settings-plan-action" onClick=${()=>openRow(localKey, "timeline")}>History</button>
              <button type="button" class="settings-plan-action" onClick=${()=>openRow(localKey, "plan")}>Reactivate</button>
            </div>
          </div>`;
        })}
      </div>`}
      </div>
    </div>` : null}

  </div>`;
}
const keyByName = (settings, tools) => Object.fromEntries(tools.map(t=>[t.name, settings.find(s=>s.tool_id===t.id)||{}]));

const ULTRA_LAYOUT_KEY = "tokentool.ultraLayout.v2";
const ULTRA_LAYOUT_KEY_V1 = "tokentool.ultraLayout";

function readUltraLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(ULTRA_LAYOUT_KEY) || "null");
    if (saved && typeof saved === "object") return saved;
  } catch {}
  // One-time migration off v1. v1 was seeded with a hardcoded densityRows:1 the
  // owner never chose, and it pinned the stage to three slots — which is what
  // kept every credit tool TT-072 promotes sliced straight back off it. The
  // ORDER is a real preference and carries over untouched; the density is
  // dropped so the model can size the stage to what there is to draw. Nothing in
  // the app has ever written densityRows 2, so no genuine choice is lost here.
  try {
    const v1 = JSON.parse(localStorage.getItem(ULTRA_LAYOUT_KEY_V1) || "null");
    if (v1 && typeof v1 === "object") {
      const { densityRows, ...rest } = v1;
      localStorage.setItem(ULTRA_LAYOUT_KEY, JSON.stringify(rest));
      return rest;
    }
  } catch {}
  // densityRows omitted, not 1: absence lets ultraLayoutModel size the stage to
  // what there is to draw. Hardcoding 1 here is what kept every credit tool
  // TT-072 promoted sliced back off a three-slot stage. A saved layout (above)
  // still carries whatever the owner last chose.
  return { gaugeOrder: readOrder(COCKPIT_ORDER_KEY), creditOrder: [] };
}

function writeUltraLayout(layout) {
  localStorage.setItem(ULTRA_LAYOUT_KEY, JSON.stringify(layout));
}

// Which tools are active and which are paid, keyed by display name — the two
// filters the automatic Ultra layout applies. Also excludes any tool whose
// linked server subscription is canceled so legacy stores never leak canceled
// tools onto Ultra.
function ultraToolFlags(tools, valueRows, subscriptions = null, subscriptionTools = null) {
  const activeTools = {};
  const subById = new Map((subscriptions || []).map((s) => [s.id, s]));
  const subsByToolId = new Map();
  for (const link of subscriptionTools || []) {
    const sub = subById.get(link.subscription_id);
    if (!sub) continue;
    const list = subsByToolId.get(link.tool_id) || [];
    list.push(sub);
    subsByToolId.set(link.tool_id, list);
  }
  for (const tool of tools || []) {
    const name = /^codex(?: cli)?$/i.test(tool.name || "") ? "ChatGPT" : tool.name;
    const linked = subsByToolId.get(tool.id) || [];
    const onlyCanceled = linked.length > 0 && linked.every((s) => s.status === "canceled");
    activeTools[name] = tool.is_active !== false && !onlyCanceled;
  }
  const paidTools = {};
  for (const row of valueRows) {
    const paid = (row.cost != null && row.cost > 0) || (!!row.plan && !/^free$/i.test(row.plan));
    for (const tool of row.tools || []) paidTools[tool] = paid;
  }
  return { activeTools, paidTools };
}

function buildUltraValueRows({ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionWindowCost, now }) {
  const settingsByName = keyByName(settings, tools);
  const waste = cycleWaste != null ? wasteStats(cycleWaste) : null;
  const wasteByTool = waste ? Object.fromEntries(waste.tools.map((t) => [t.tool, t])) : {};
  // Third copy of the same accumulator, same unbounded bug. Routed through the
  // shared one so Ultra and the Value tab can never disagree about how many
  // days are in thirty.
  const engagement = {};
  if (activity && activity.length) {
    Object.assign(engagement, engagementByTool(activity, rollups, now.getTime(), { days: 30 }));
  } else if (burn != null) {
    const toolByBucket = {};
    rollups.forEach((r) => (r.buckets || []).forEach((b) => { if (b.bucket_id) toolByBucket[b.bucket_id] = r.tool; }));
    Object.assign(engagement, dollarPerActiveDay(settingsByName,
      (burn || []).map((row) => ({ ...row, tool_name: toolByBucket[row.bucket_id] })).filter((row) => row.tool_name),
      now.getTime(), { days: 30 }));
  }
  const subCosts = readSubCosts();
  const seedFor = (toolNames) => {
    let cost = null;
    for (const tool of toolNames) {
      const next = settingsByName[tool]?.monthly_cost;
      if (next != null) cost = Math.max(cost ?? 0, +next);
    }
    return cost;
  };
  // TT-058: the same identity Settings uses. The local mirror is keyed by
  // subscriptionStorageKey (the Settings re-key effect deletes the display
  // key), so reading subCosts[s.key] found nothing on a server-backed row and
  // every one of them fell to tool_settings.monthly_cost. ultraCostConf reads
  // the stable key, then the server row, then that seed.
  const subIndex = indexSubscriptions(subscriptions || [], subscriptionTools || [], tools || []);
  const reliable = !!(activity && activity.length);
  const raw = subscriptionsOf(rollups, { engagement, waste: wasteByTool, engagementReliable: reliable, burn, subIndex });
  const costs = {};
  raw.forEach((s) => { costs[s.key] = ultraCostConf(s, subCosts, subIndex, tools, seedFor, subscriptionWindowCost); });
  const subs = subscriptionsOf(rollups, { costs, engagement, waste: wasteByTool, engagementReliable: reliable, burn, subIndex });
  const activityBySub = activity && activity.length ? activityBySubscription(activity, rollups, now.getTime(), { days: 30, subIndex }) : null;
  const tokensBySub = tokenUsage && tokenUsage.length ? tokenUsageBySubscription(tokenUsage, rollups, now.getTime(), { days: 30, subIndex }) : null;
  return subs.map((s) => {
    const act = activityBySub?.[s.key] ?? null;
    const days30 = act ? act.totals.activeDays : s.activeDays;
    const hours = act ? +(act.totals.minutes / 60).toFixed(1) : null;
    const convos = act ? act.totals.sessions : null;
    const projects = act ? act.totals.projects : null;
    return {
      ...s,
      days30,
      hours,
      convos,
      projects,
      perDay: s.cost != null && days30 > 0 ? +(s.cost / days30).toFixed(2) : null,
      perHr: s.cost != null && hours > 0 ? +(s.cost / hours).toFixed(2) : null,
      bars: act?.days ?? null,
      act,
      tokenUsage: tokensBySub?.[s.key]?.totals ?? null,
      engagementReliable: s.engagementReliable,
    };
  });
}

// The renewal mark (TT-083). A subscription with a review to decide wears the
// Tokenburn mark in the brand orange at the bottom-right of its dial, pool
// ring, rail row and Settings panel; clicking it opens that subscription's
// drawer. It returns null without a mark, so a tool with nothing due renders
// exactly as before. The strip's 14px badge (TT-053) went unseen, which is why
// the mark moved to where Sean looks; the strip keeps its echo. It clears only
// when a decision is recorded (Bible #46): renewalMarks reads pending + due
// and nothing else, so opening the queue, or this drawer, changes nothing.
// Bottom-right is the one free corner: the status trigger owns top-left, and
// the refresh mark the centre. The mark image is the strip's white-baked PNG,
// tinted through a CSS mask so it is the same shape on every surface.
function UltraRenewalBadge({ mark, tool, onOpen, className = "" }) {
  if (!mark) return null;
  const who = mark.label || tool || "this subscription";
  const state = mark.overdue ? "overdue" : "due";
  return html`<button type="button" class=${`ultra-renewal-badge ${className}`.trim()}
    data-ultra-renewal=${tool ?? mark.subscriptionId}
    aria-label=${`Renewal review ${state} for ${who}. Opens its Settings drawer`}
    title=${`${who}: renewal review ${state}`}
    onClick=${(event)=>{ event.stopPropagation(); event.preventDefault(); onOpen?.(mark); }}>
    <span class="ultra-renewal-mark" aria-hidden="true"></span>
  </button>`;
}

// Ultra's checked-in production gauge, kept as the normal-state foundation:
// bare 440px rings on the canvas, a large status glyph, and the provider mark
// as the refresh action. The glyph is now the separate detail trigger.
function UltraResetBadge({ bucket, tool, now, onOpen, above = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const m = resetCreditsBadgeModel(bucket, now?.getTime?.() ?? Date.now());
  const multiple = !!m && (m.count > 1 || (m.items && m.items.length > 1));
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  if (!m) return null;
  const title = multiple
    ? `${m.shortText} available. Click to see expirations`
    : (m.expiryText ? `${m.shortText} available · ${m.expiryText}` : `${m.shortText} available`);
  const onClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (multiple) setOpen((v) => !v);
    else onOpen?.();
  };
  return html`<div ref=${wrapRef} class=${`${above ? "ultra-reset-above-icon" : "ultra-reset-under-icon"} ${tool === "Claude Enterprise" ? "is-enterprise" : ""}`}>
    <button type="button" class=${`ultra-reset-badge ${above ? "is-large" : ""} ${m.urgent ? "is-urgent" : ""}`}
      aria-label=${title} title=${title} aria-expanded=${multiple ? open : undefined}
      onClick=${onClick}>
      <span class="ultra-reset-count">↻ ${m.shortText}${multiple ? " ▾" : ""}</span>
      ${!multiple && m.expiryText ? html`<small class="ultra-reset-exp">${m.expiryText}</small>` : null}
    </button>
    ${multiple && open ? html`<div class="ultra-reset-popover" role="dialog" aria-label=${`${tool} reset credit expirations`}
      onClick=${(e)=>e.stopPropagation()}>
      ${m.items.map((it) => html`<div key=${it.id} class=${`ultra-reset-popover-row ${it.urgent ? "is-urgent" : ""}`}>
        <span class="ultra-reset-popover-title">${it.title || "Reset"}</span>
        <span>${it.fullExpiryText}</span>
      </div>`)}
    </div>` : null}
  </div>`;
}

function UltraCreditChip({ bucket, now, onOpen, placement = "corner" }) {
  const m = dialCreditChipModel(bucket, now?.getTime?.() ?? Date.now());
  if (!m) return null;
  const isFlow = /flow/i.test(m.label || "");
  const label = m.label === "extra allowance" ? "extra"
    : isFlow ? "flow credits"
    : "credits";
  const exp = m.secondsLeft != null ? ` · ${fmtDur(m.secondsLeft)}` : "";
  const title = `${bucket.label}: ${m.numberText ?? m.amountText} ${label}${exp}`;
  const num = m.numberText ?? m.amountText;
  if (placement === "inside") {
    return html`<button type="button" class=${`ultra-credit-chip is-inside ${m.urgent ? "is-urgent" : ""}`}
      aria-label=${title} title=${title}
      onClick=${(e)=>{ e.stopPropagation(); onOpen?.(); }}>
      <span class="ultra-credit-chip-num">${num}</span>
      <span class="ultra-credit-chip-label">${label}${m.urgent ? exp : ""}</span>
    </button>`;
  }
  return html`<button type="button" class=${`ultra-credit-chip is-corner ${isFlow ? "is-flow" : ""} ${m.urgent ? "is-urgent" : ""}`}
    aria-label=${title} title=${title}
    onClick=${(e)=>{ e.stopPropagation(); onOpen?.(); }}>
    ${isFlow ? html`<${ToolIcon} tool="Google Flow" size=${24}/>` : null}
    <span class="ultra-credit-chip-num">${num}</span>
    ${isFlow
      ? (m.urgent && exp ? html`<span class="ultra-credit-chip-label">${exp}</span>` : null)
      : html`<span class="ultra-credit-chip-label">${label}${m.urgent ? exp : ""}</span>`}
  </button>`;
}

function UltraGauge({ g, now, onRefreshTool, onStatus, flashNonce, mark, onRenewal }) {
  const stale = rollupIsStale(g);
  const winModel = (b) => {
    const model = windowRingModel(b);
    return model ? { fill:model.fillPct, elapsed:model.elapsedPct, ps:model.pace, ghost:model.ghost, measuredAt:model.measuredAt } : null;
  };
  // The TT-072 seam. ultraLayoutModel marks every bucket gaugeBuckets() claims
  // as drawn and takes it off the credit rail, but this component only ever drew
  // the three named windows. A credits/usd bucket promoted by the widened
  // gaugeCapable therefore rendered an empty 440px dial AND lost its number from
  // the rail — present on neither surface, which is worse than before the widening.
  // Bands now come from the same list the model bills, so the two cannot drift.
  const bands = gaugeBandModels(g, winModel);
  const ringGeom = bandGeometry(bands.length);
  const spaciousCenter = bands.length <= 1;
  // cardVerdict reads five/week only, so a tool whose sole bucket is credits or
  // usd earned no verdict and fell through to STATE_META.ready — a green ON PACE
  // on a dial whose own pace said the opposite (Google Flow: 78% elapsed, 0%
  // spent). No reading at all is still not "on pace", so meta stays null and the
  // glyph falls through to ultraStatusGlyph's "○", exactly as poolDialState does.
  const verdict = stale ? { state:"stale" } : (cardVerdict(g) || worstBandVerdict(bands));
  const meta = verdict ? STATE_META[verdict.state] : null;
  // A ghost ring (window rolled over, nothing fed it since) draws the last real
  // reading in the stale grey and dimmed — visible, but never mistakable for live.
  const ringColor = (windowModel) => (stale || windowModel?.ghost) ? COLORS.staleRing : (windowModel?.ps ? STATE_META[windowModel.ps.state].color : COLORS.wallet);
  const ringDim = (windowModel) => stale || !!windowModel?.ghost;
  const id = slugId(g.tool);
  const glyph = ultraStatusGlyph(verdict?.state);
  const isLightning = glyph.includes("⚡") || ["behind","burn","push"].includes(verdict?.state);
  // Use-it-or-lose-it gets the flame rather than the hazard triangle. A
  // triangle is a warning that something is wrong; nothing is wrong here —
  // there is a balance burning down, which is the product's whole subject.
  // Its colour comes from STATE_META (COLORS.heat, the logo orange).
  const isFlame = ["wasting","critical"].includes(verdict?.state);
  const glyphColor = isLightning ? COLORS.ignite : (meta?.color || COLORS.ready);
  const isSymbol = glyph !== "✓";
  // A ghost ring carries no age in its label. "5-hour · 37d ago" invited the
  // question of what happened 37 days ago, when the answer is only that the
  // window has not been fed since — a number that grows forever and never
  // becomes more useful. The grey still marks it as history, and the tooltip
  // still says so in words.
  const ringLabel = (text, radius, windowModel) => {
    const label = windowModel?.ghost && text === "5-hour" ? "5-HOUR · LAST READ" : text;
    return html`<div class="ultra-ring-label" style=${{top:`calc(50% - ${radius * 4.4}px)`, color:windowModel?.ghost?COLORS.staleRing:undefined}}
      title=${windowModel?.ghost?"the window rolled over; this is the last reading, not the current one":undefined}>${label}</div>`;
  };

  // .72 on top of an already-dark stale grey is what made a stale dial vanish.
  // Muting is the point; disappearing is not.
  return html`<div class="ultra-ring-gauge" data-ultra-gauge=${g.tool} style=${{opacity:stale ? .92 : 1}}>
    <button type="button" class=${`ultra-status-trigger ${isFlame?"is-flame":isLightning?"is-lightning":isSymbol?"is-symbol":"is-check"}`}
      data-ultra-status="true" aria-label=${`Open ${g.tool} details, ${meta?.label || "status"}`}
      title=${`${g.tool}: ${String(meta?.label || "status").toLowerCase()}`}
      onClick=${(event)=>{ event.stopPropagation(); onStatus?.(g); }}
      style=${{color:glyphColor,filter:`drop-shadow(0 0 15px ${glyphColor})`}}>
      ${isFlame ? html`<img class="ultra-flame-glyph" src="./vendor/brand/tokenburn-flame.png" alt="" aria-hidden="true"/>` : isLightning ? html`<svg class="ultra-lightning-glyph" viewBox="0 0 110 150" aria-hidden="true">
        <path d="M62 2 12 82h32l-17 66 71-88H66L92 2Z" fill="currentColor"/>
      </svg>` : html`<span aria-hidden="true">${glyph}</span>`}
    </button>
    <div class="ultra-ring-canvas">
      <${UltraRenewalBadge} mark=${mark} tool=${g.tool} onOpen=${onRenewal}/>
      <svg viewBox="0 0 100 100" width="440" height="440" style=${{transform:"rotate(-90deg)",overflow:"visible"}} aria-hidden="true">
        <defs>
          <pattern id=${`${id}-ultra-stripes`} width="1.5" height="1.5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="1.5" stroke="#E8E6E1" strokeWidth="0.75" opacity=".25"/>
          </pattern>
          <pattern id="arc-stripes" width="1.5" height="1.5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="1.5" stroke="#E8E6E1" strokeWidth="0.75" opacity=".25"/>
          </pattern>
        </defs>
        ${/* Three bands of 6, two gaps of 6.5 — measured edge to edge, not
             centre to centre, which is the only spacing the eye actually reads.
             At stroke 7 and radii 22/30/46 the gaps were 1 and 9: fable and
             week were fused into one thick band with 5-hour stranded outside.

             The two fixed points are the ends. Fable's inner edge stays at
             18.5 so the centre hole stays 163px and the 110px provider mark
             clears it at full size; 5-hour's outer edge stays at 49.5 so the
             dial keeps its footprint and the labels keep their radii. The
             three bands and two gaps then divide the 31 units between them.

             Fable has no room for a label above it, so its label sits inside
             the ring (owner's call). */''}
        ${bands.map((b, k) => html`<${SegRing} key=${b.name || k} id=${`${id}-b${k}`}
            r=${ringGeom[k].r} stroke=${ringGeom[k].stroke} segments=${b.segments}
            fillPct=${b.model.fill} elapsedPct=${b.model.elapsed}
            color=${ringColor(b.model)} dim=${ringDim(b.model)}/>`)}
      </svg>
      ${/* A label sits ~7 SVG units outside its own ring (53→46, 38→30, 20→14),
            so the radii were always right and the TEXT was one slot off: 'fable'
            sat over the 5-hour ring, '5-hour' over week, 'week' over Fable.
            Invisible until now because the Fable ring never drew — with two
            rings it just looked like a stray label. Each label is also gated on
            its ring existing; they used to render unconditionally, which is why
            Gemini (no rings yet) showed two words floating over nothing. */''}
      ${/* "week", not "weekly" — the same word Claude's dial uses, and the
            label radius matches too. These sat at 38 against the old ring
            radii; the rings moved and these did not.

            The three label rows used to be gated on isClaude / isChat ||
            isGemini, so a dial for any other tool drew no label even once it
            had a ring. Labelling every band a dial actually draws is what makes
            a promoted credits band readable rather than an unnamed arc. */''}
      ${bands.length ? html`<div>
        ${bands.map((b, k) => b.name
          ? ringLabel(b.name, bandLabelRadius(k, bands.length, ringGeom[k].r), b.model)
          : null)}
      </div>` : null}
      <button type="button" class="ultra-provider-refresh-bare" data-refresh-logo="true"
        onClick=${(event)=>{event.stopPropagation();event.preventDefault();onRefreshTool?.(g);}}
        aria-label=${`Open ${g.tool}`} title=${openUrlFor(g.tool) ? `Open ${g.tool}: ${openUrlFor(g.tool).replace(/^https:\/\//, "")}` : `Refresh ${g.tool}`}>
        ${/* Full size on every gauge again. Shrinking this to 68 was a
             workaround for the fable ring sitting at r14, which left only a
             92px hole; fable now rides at r22 and the hole is 163px, so the
             mark clears it by 26px a side without being made small. */''}
        <${ToolIcon} tool=${g.tool} size=${110}/>
        ${g.tool === "Claude Enterprise" ? html`<span class="ultra-enterprise-tag mono">Enterprise</span>` : null}
        ${flashNonce ? html`<span key=${flashNonce} class="flash-ping"></span>` : null}
      </button>
      <${UltraResetBadge} bucket=${g.resetCredits} tool=${g.tool} now=${now} above=${spaciousCenter} onOpen=${()=>onStatus?.(g)}/>
      <${UltraCreditChip} bucket=${g.bonusPool} now=${now} placement=${spaciousCenter ? "inside" : "corner"} onOpen=${()=>onStatus?.(g)}/>
    </div>
  </div>`;
}

// TT-072 — the pool ring itself.
//
// One continuous band, because that is what a pool IS: `bucketSegments` returns
// 1 for a prepaid balance and means it — there are no windows to divide the ring
// into, and no clock to put a PACE cursor on (paceState returns null for
// reset_kind 'none' by design, so there is nothing to mark and no verdict to
// fabricate against it).
//
// The track is the SAME colour at low opacity, exactly as SegRing draws its
// empty segments. The one complete pool ring already in this file — Cockpit's,
// which nothing has mounted since Ultra took the screen — painted its track with
// COLORS.line, and COLORS has no `line` key, so that track has never rendered
// anywhere. Copying it verbatim would have shipped an invisible ring.
//
// Fill is USED, not remaining, matching every window ring on the board.
function PoolRing({ size, r, stroke, fillPct, color, dim }) {
  const circumference = 2 * Math.PI * r;
  const bounded = fillPct != null ? Math.max(0, Math.min(100, fillPct)) : null;
  return html`<svg viewBox="0 0 100 100" width=${size} height=${size} style=${{transform:"rotate(-90deg)",overflow:"visible"}} aria-hidden="true">
    <circle cx="50" cy="50" r=${r} fill="none" stroke=${color} strokeWidth=${stroke} opacity=${dim ? .18 : .28}/>
    ${bounded != null && bounded > 0 ? html`<circle cx="50" cy="50" r=${r} fill="none" stroke=${color} strokeWidth=${stroke} strokeLinecap="round"
      strokeDasharray=${`${(bounded / 100 * circumference).toFixed(2)} ${circumference.toFixed(2)}`} opacity=${dim ? .5 : 1}/>` : null}
  </svg>`;
}

// The verdict a pool can honestly earn. headroomVerdict, not cardVerdict:
// cardVerdict reads five/week and returns null for a pool-only tool. With no
// reset_at the "wasting" arm can never fire either, which is right — a balance
// that never expires is never in danger of being lost, so this dial must never
// badge USE IT OR LOSE IT. No reading at all is not "on pace": STATE_META has no
// entry for that, so the glyph falls through to ultraStatusGlyph's own "○".
function poolDialState(entry, now) {
  const bucket = entry.bucket;
  const stale = rollupIsStale(entry.rollup) || !!bucket.is_stale;
  const model = windowRingModel(bucket);
  const state = stale ? "stale" : headroomVerdict(model?.availablePct ?? null, liveLeft(bucket, now));
  const meta = state ? STATE_META[state] : null;
  return {
    stale,
    fill: model?.fillPct ?? null,
    state,
    meta,
    glyph: ultraStatusGlyph(state),
    color: stale ? COLORS.staleRing : (meta?.color || COLORS.wallet),
    // STATE_META.healthy says "ON PACE", and a pool has no pace to be on — no
    // clock, no elapsed, no verdict against one. The other three states survive
    // the move unchanged because they are claims about the BALANCE, not about a
    // rate: empty is empty, stale is stale, and no reading is no reading.
    label: state === "healthy" ? "UNSPENT" : (meta?.label || "NO READING"),
  };
}

// TT-072 — the pool ring at stage size.
//
// A prepaid balance is a fraction with no clock: something to draw against and
// nothing to draw it AROUND. The only complete pool ring in this file sat inside
// Cockpit, which nothing has mounted since Ultra took the screen, so a balance
// with a stated ceiling has been undrawable in the shipped app. `ultraLayoutModel`
// now partitions those out as `pools`; this is the surface they land on.
//
// It is deliberately the SAME 440px footprint as a window dial — same grid cell,
// same media query, same fitGauges arithmetic — so mounting it changes no layout
// maths anywhere. What differs is what it can honestly say:
//   · one continuous band, not segments. `bucketSegments` returns 1 for a pool
//     and it means it: there are no windows to divide the ring into.
//   · no PACE cursor. paceState() returns null for reset_kind 'none' by design,
//     so there is no elapsed to mark and no verdict to fabricate against it.
//   · the NUMBER stays with the ring. A pool that moved off the credit rail onto
//     the stage would otherwise take its balance off the screen with it, which is
//     the one thing this ticket exists to prevent.
function UltraPoolGauge({ entry, now, onRefreshTool, onStatus, flashNonce, mark, onRenewal }) {
  const { tool, rollup, bucket } = entry;
  const { stale, fill, glyph, color, label } = poolDialState(entry, now);
  const isSymbol = glyph !== "✓";
  const balance = formatBalance(bucket.remaining, bucket.unit);
  const unitLabel = balanceUnitLabel(bucket.unit);
  const ceiling = formatBalance(bucket.allotment, bucket.unit);
  const remedy = stale ? staleAction(rollup) : null;
  const note = stale ? (remedy?.text || "feed stopped")
    : bucket.remaining == null ? "no reading yet"
    : bucket.reset_at ? `resets ${fmtMonthDay(bucket.reset_at)}`
    : "no expiry";
  return html`<div class="ultra-ring-gauge is-pool" data-ultra-pool=${entry.id} style=${{opacity:stale ? .92 : 1}}>
    <button type="button" class=${`ultra-status-trigger ${isSymbol?"is-symbol":"is-check"}`}
      data-ultra-status="true" aria-label=${`Open ${tool} ${bucket.label || "balance"} details, ${label.toLowerCase()}`}
      title=${`${tool} · ${bucket.label || "balance"}: ${label.toLowerCase()}`}
      onClick=${(event)=>{ event.stopPropagation(); onStatus?.(entry); }}
      style=${{color,filter:`drop-shadow(0 0 15px ${color})`}}>
      <span aria-hidden="true">${glyph}</span>
    </button>
    <${UltraRenewalBadge} mark=${mark} tool=${tool} onOpen=${onRenewal}/>
    <div class="ultra-ring-canvas">
      ${/* r 46.5 / stroke 6 is the 5-hour ring's own geometry, so a pool dial
            occupies exactly a window dial's 440px footprint: same grid cell, the
            same <=1200px single-column media rule, the same fitGauges sum. */''}
      <${PoolRing} size=${440} r=${46.5} stroke=${6} fillPct=${fill} color=${color} dim=${stale}/>
      ${/* Same label radius the 5-hour ring uses (53 * 4.4), so the bucket's own
            name sits exactly where "5-HOUR" sits on a window dial next to it. */''}
      <div class="ultra-ring-label" style=${{top:`calc(50% - ${53 * 4.4}px)`,color:stale?COLORS.staleRing:undefined}}>${bucket.label || "balance"}</div>
      <div class="ultra-pool-center">
        <button type="button" class="ultra-pool-mark" data-refresh-logo="true"
          onClick=${(event)=>{event.stopPropagation();event.preventDefault();onRefreshTool?.(rollup);}}
          aria-label=${`Open ${tool}`} title=${openUrlFor(tool) ? `Open ${tool}: ${openUrlFor(tool).replace(/^https:\/\//, "")}` : `Refresh ${tool}`}>
          <${ToolIcon} tool=${tool} size=${96}/>
          ${flashNonce ? html`<span key=${flashNonce} class="flash-ping"></span>` : null}
        </button>
        <div class="ultra-pool-balance mono" style=${{color}}>${balance}${unitLabel?html`<small>${unitLabel}</small>`:null}</div>
        <div class="ultra-pool-note" style=${{color:stale?COLORS.stale:COLORS.reset}}>${ceiling !== "—" ? `of ${ceiling} · ` : ""}${note}</div>
      </div>
    </div>
  </div>`;
}

// The rail is now the TOTAL REMAINDER: every bucket of an active tool that no
// dial draws. Three consequences the per-tool version could not survive:
//   · one tool can contribute more than one row (HeyGen puts two on Sean's
//     board today), so the render key has to be the bucket, not the tool —
//     key=${tool} silently collides and React drops a live balance;
//   · a usd wallet reaches the rail now (Claude Code's usage credits, 39.42),
//     and the old bare-integer format printed that as "39", losing both the
//     cents and the currency;
//   · when a tool puts up more than one number, the logo no longer says which
//     is which, so those rows name their bucket (derive sets `showLabel`).
function UltraCreditRail({ credits, now, onRefresh, marks, onRenewal, editLayout = false, placementOptions = {}, dragState = null, onDragStart, onDragMove, onDragEnd, onFlip, onHide }) {
  if (!credits.length) return null;
  // One mark per tool on the rail: HeyGen owns two rows and a review is about
  // the charge, not the bucket, so only the first row of a tool wears it.
  const marked = new Set();
  const editedTools = new Set();
  return html`<aside class="ultra-credit-rail" aria-label="Credit pools">
    <div class="ultra-credit-list">
      ${credits.map((entry) => {
        const { tool, rollup, bucket, autoRefreshed } = entry;
        const mark = marks?.[tool] && !marked.has(tool) ? marks[tool] : null;
        if (mark) marked.add(tool);
        const firstForTool = !editedTools.has(tool);
        editedTools.add(tool);
        const opt = placementOptions?.[tool] || { canStage: false, canRail: true };
        const isDragging = editLayout && dragState?.surface === "rail" && dragState?.fromTool === tool;
        const isDropOver = editLayout && dragState?.surface === "rail" && dragState?.overTool === tool && dragState?.fromTool !== tool;
        const stale = rollupIsStale(rollup) || !!bucket.is_stale;
        const pool = isPoolGauge(bucket);
        const ring = pool ? poolDialState(entry, now) : null;
        const seconds = liveLeft(bucket, now);
        const daysLeft = seconds != null ? Math.ceil(seconds / 86400) : null;
        const available = headroom(bucket);
        const atRisk = daysLeft != null && daysLeft < 7 && (available != null ? available > 50 : true);
        const color = ring ? ring.color : (stale ? COLORS.stale : (atRisk ? COLORS.heat : COLORS.ready));
        const balance = formatBalance(bucket.remaining, bucket.unit);
        const countdown = stale ? `stale · ${fmtAge(bucket.measured_at, now)}`
          : bucket.reset_at && seconds != null ? `${bucket.rollover ? "resets" : "expires"} in ${fmtDur(seconds)}`
          : bucket.remaining == null ? "no reading"
          : pool && bucket.allotment != null ? `of ${formatBalance(bucket.allotment, bucket.unit)} · no expiry`
          : "no expiry";
        const icon = html`<${ToolIcon} tool=${tool} size=${pool ? 42 : 56}/>`;
        return html`<div class=${`ultra-credit-compact ${editLayout?"is-editing":""} ${isDragging?"is-dragging":""} ${isDropOver?"is-drop-over":""}`}
          key=${entry.id}
          data-ultra-edit-surface=${editLayout ? "rail" : undefined}
          data-ultra-edit-tool=${editLayout ? tool : undefined}
          onPointerDown=${editLayout ? (e)=>onDragStart?.("rail", tool, e) : undefined}
          onPointerMove=${editLayout ? onDragMove : undefined}
          onPointerUp=${editLayout ? onDragEnd : undefined}
          onPointerCancel=${editLayout ? onDragEnd : undefined}>
          ${editLayout && firstForTool ? html`<div class="ultra-edit-controls is-rail">
            <span class="ultra-edit-grip" title="Drag to reorder" aria-hidden="true">⠿</span>
            ${opt.canStage && opt.canRail ? html`<button type="button" class="ultra-edit-btn"
              title=${`Move ${tool} to Stage`} aria-label=${`Move ${tool} to Stage`}
              onPointerDown=${(e)=>e.stopPropagation()}
              onClick=${(e)=>{ e.stopPropagation(); onFlip?.(tool); }}>⇄</button>` : null}
            <button type="button" class="ultra-edit-btn is-hide"
              title=${`Hide ${tool} from Ultra`} aria-label=${`Hide ${tool} from Ultra`}
              onPointerDown=${(e)=>e.stopPropagation()}
              onClick=${(e)=>{ e.stopPropagation(); onHide?.(tool); }}>✕</button>
          </div>` : null}
          <div class=${`ultra-credit-icon-compact ${pool?"is-pool":""}`}>
            ${ring ? html`<${PoolRing} size=${62} r=${46} stroke=${8} fillPct=${ring.fill} color=${ring.color} dim=${ring.stale}/>` : null}
            ${!editLayout && (openUrlFor(tool) || autoRefreshed) ? html`<button type="button" onClick=${()=>onRefresh?.(rollup)}
              aria-label=${openUrlFor(tool) ? `Open ${tool}` : `Refresh ${tool}`}
              title=${openUrlFor(tool) ? `Open ${tool}: ${openUrlFor(tool).replace(/^https:\/\//, "")}` : `Refresh ${tool}`}>${icon}</button>` : icon}
            ${autoRefreshed ? html`<sup title="auto-refreshed">*</sup>` : null}
            ${!editLayout ? html`<${UltraRenewalBadge} mark=${mark} tool=${tool} onOpen=${onRenewal} className="is-rail"/>` : null}
          </div>
          <div class="ultra-credit-balance-compact mono" style=${{color}}>${balance}</div>
          <div class="ultra-credit-countdown-compact" style=${{color}}>
            ${entry.showLabel ? html`<span class="ultra-credit-bucket-label">${bucket.label || "balance"}</span>` : null}
            ${countdown}
          </div>
        </div>`;
      })}
    </div>
    ${credits.some((entry) => entry.autoRefreshed) ? html`<div class="ultra-credit-key">* auto-refreshed</div>` : null}
  </aside>`;
}

function UltraAvailabilityBars({ windows, now }) {
  const row = (bucket, name, segments) => {
    if (!bucket) return null;
    const left = pctLeft(bucket);
    const seconds = liveLeft(bucket, now);
    const pace = paceState(bucket);
    const meta = pace ? STATE_META[pace.state] : null;
    const stale = pace?.state === "stale";
    const used = pace?.used ?? (left != null ? 100 - left : null);
    const elapsed = pace?.elapsed ?? null;
    const delta = pace?.delta ?? null;
    const weekly = name.startsWith("week");
    // TT-072. `measurable` used to demand an elapsed percentage, so a promoted
    // pool dial — paceState returns null for reset_kind 'none' by design —
    // opened onto a dimmed empty track with nothing in it. A pool has a real
    // used fraction; what it does NOT have is a clock, so it draws the fill and
    // simply omits the PACE cursor and the delta rather than inventing one.
    const pool = bucket.reset_kind === "none";
    const measurable = used != null && !stale;
    const timed = measurable && elapsed != null;
    const color = meta?.color
      ?? (!stale && !pace ? (STATE_META[headroomVerdict(left, seconds)]?.color ?? COLORS.wallet) : COLORS.ink);
    // TT-099: a window only the claude command-line tool can read, silent for
    // over an hour, says so instead of "no current window".
    const unfed = cliUnfedNote(bucket, +now);
    return html`<div class="ultra-availability-row" key=${name}>
      <div class="ultra-availability-info">
        <span>${name}</span>
        <strong class="mono" style=${{color:stale ? COLORS.stale : color}}>${left != null ? `${left}% left` : "—"}</strong>
        <em class="mono" style=${{color:stale ? COLORS.stale : COLORS.reset}}>${
          pool ? "no expiry"
          : unfed ? unfed.short
          : !bucket.reset_at ? "no current window"
          : weekly ? `${seconds != null ? `${fmtDur(seconds)} left · ` : ""}${fmtWallDayFull(bucket.reset_at)}`
          : `${seconds != null ? fmtDurSec(seconds) : ""} · ${fmtWallTime(bucket.reset_at)}`
        }</em>
      </div>
      <div class=${`ultra-availability-track ${measurable?"":"is-empty"}`}>
        ${measurable ? html`<div class="ultra-availability-fill" style=${{width:`${used}%`,background:`linear-gradient(90deg,rgba(255,255,255,.07),${color})`,boxShadow:`0 0 20px ${color}55`}}></div>` : null}
        ${timed && delta != null && Math.abs(delta) >= 1 ? html`<div class="ultra-availability-delta" style=${{left:`${Math.min(used,elapsed)}%`,width:`${Math.abs(used-elapsed)}%`,borderColor:color}}></div>` : null}
        ${timed ? html`<div class="ultra-availability-pace" style=${{left:`clamp(22px, ${elapsed}%, calc(100% - 22px))`}}><span>PACE</span></div>` : null}
        <div class="ultra-availability-segments" style=${{backgroundSize:`calc(100%/${segments}) 100%`}}></div>
      </div>
      ${unfed ? html`<div class="ultra-availability-note">${unfed.long}</div>` : null}
      ${measurable ? html`<div class="ultra-availability-legend">
        <span style=${{color:delta>0?color:COLORS.wallet}}>${Math.round(used)}% used</span>
        ${timed ? html`<span style=${{color:COLORS.reset}}>${Math.round(elapsed)}% elapsed</span>` : null}
        ${timed && delta != null && Math.abs(delta) >= 1 ? html`<span style=${{color}}>${delta>0?"+":"−"}${Math.abs(delta)} pts</span>` : null}
      </div>` : null}
    </div>`;
  };
  return html`<section class="ultra-availability-bars" aria-label="Focused availability">
    ${(windows || []).map((window) => row(window.bucket, window.name, window.segments))}
  </section>`;
}

function UltraValueDetail({ output, color }) {
  if (!output) return null;
  const snapshotTokens = output.tokenSnapshot > 0 ? fmtTokenCount(output.tokenSnapshot) : null;
  const summary = [
    output.hours != null ? `${output.hours}H` : null,
    output.conversations != null ? `${output.conversations} CONVOS` : null,
    output.projects != null ? `${output.projects} PROJ` : null,
    snapshotTokens ? `${snapshotTokens} TOKEN SNAPSHOT` : null,
  ].filter(Boolean).join(" · ");
  const money = (value) => {
    if (value == null) return "—";
    const fixed = (+value).toFixed(2);
    return `$${fixed.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")}`;
  };
  // True Cost is the cost per use and nothing else (TT-096): per hour, and per
  // active day. The dollars behind both are the last 30 days' cost, the same
  // ones Settings divides, so the two surfaces always read alike.
  // With no hours tracked, per active day leads, as it does in Settings.
  const hasHour = output.trueCostPerHour != null;
  const hasDay = output.trueCostPerActiveDay != null;
  const lead = hasHour ? `$${(+output.trueCostPerHour).toFixed(2)}` : hasDay ? money(output.trueCostPerActiveDay) : "—";
  const leadUnit = !hasHour && hasDay ? "/ active day" : "/ hr";
  return html`<section class="ultra-output-band">
    <div class="ultra-output-main">
      <div class="ultra-output-heading"><span>30-day output</span><strong class="mono">${summary}</strong></div>
      <${Spark30} bars=${output.bars} color=${color || COLORS.ready} large=${true}/>
    </div>
    <div class="ultra-true-cost">
      <span>TRUE COST</span>
      <strong class="mono" style=${{color:COLORS.ready}}>${lead}<small>${leadUnit}</small></strong>
      ${hasHour && hasDay ? html`<div>${money(output.trueCostPerActiveDay)} / active day</div>` : null}
    </div>
  </section>`;
}

// "Also reported": everything a source sent that no reader maps (migration 63,
// observed-lib.mjs decides what is listed and how it reads). Track turns a
// number into a pool on this tool, which the helper then fills like any other;
// Ignore puts a field away. Nothing listed here draws as a gauge on its own.
function AlsoReported({ observations, sb, onChanged, compact = false, onOpenPlan }) {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [showIgnored, setShowIgnored] = useState(false);
  // Track asks for a name first: the pool keeps it, and a source's own field
  // name is not always one a person would choose.
  const [naming, setNaming] = useState(null);
  const m = observedModel(observations, Date.now());
  if (!m.any) return null;
  const act = async (id, fn, args) => {
    setBusy(id); setErr(null);
    try {
      const { error } = await sb.rpc(fn, args);
      if (error) setErr(error.message || String(error));
      else if (onChanged) await onChanged();
    } catch (e) { setErr(String(e?.message || e)); }
    finally { setBusy(null); }
  };
  const line = (r, actions) => html`<li key=${r.id} class="also-reported-row">
    <span class="also-reported-name">${r.title}</span>
    <span class="also-reported-value mono">${r.valueText}</span>
    ${compact ? null : html`<span class="also-reported-seen text-dim" title=${`from ${r.sourceText}`}>${r.seenText || ""}</span>`}
    <span class="also-reported-actions">${actions}</span>
  </li>`;
  const btn = (label, title, onClick, id) => html`<button type="button" class="also-reported-btn" title=${title}
    disabled=${busy === id} onClick=${onClick}>${label}</button>`;
  return html`<div class=${`also-reported ${compact ? "is-compact" : ""}`}>
    <div class="also-reported-head">
      <span class="settings-module-title">Also reported</span>
      ${m.count ? html`<span class="also-reported-count mono">${m.count}</span>` : null}
      ${compact ? null : html`<span class="text-dim also-reported-sub">Sent by the same source that fills this tool's dials. Track adds one as its own pool.</span>`}
    </div>
    ${err ? html`<div class="settings-drawer-banner is-err" role="alert"><span>${err}</span></div>` : null}
    ${m.facts.length ? html`<ul class="also-reported-facts">
      ${m.facts.map((f) => html`<li key=${f.id}>
        <span>${f.text}</span>
        ${onOpenPlan && !compact ? html`<button type="button" class="also-reported-btn" onClick=${onOpenPlan}>Open plan</button>` : null}
        ${compact ? null : btn("Ignore", "Stop listing this", () => act(f.id, "set_observation_status", { p_id: f.id, p_status: "ignored" }), f.id)}
      </li>`)}
    </ul>` : null}
    ${m.found.length ? html`<ul class="also-reported-list">
      ${m.found.map((r) => line(r, html`
        ${naming?.id === r.id ? html`<form class="also-reported-name-form" onSubmit=${(e) => {
            e.preventDefault();
            const p_label = naming.text.trim();
            setNaming(null);
            act(r.id, "track_observation", { p_id: r.id, p_label: p_label || null });
          }}>
          <input class="also-reported-name-input" aria-label="Name for this pool" maxLength=${80} autoFocus
            value=${naming.text} onInput=${(e) => setNaming({ id: r.id, text: e.target.value })}/>
          <button type="submit" class="also-reported-btn">Add</button>
          <button type="button" class="also-reported-btn" onClick=${() => setNaming(null)}>Cancel</button>
        </form>` : html`
        ${r.canTrack ? btn("Track", "Add this as a pool on this tool. The next reading fills it.", () => setNaming({ id: r.id, text: r.title }), r.id) : null}
        ${btn("Ignore", "Stop listing this", () => act(r.id, "set_observation_status", { p_id: r.id, p_status: "ignored" }), r.id)}`}`))}
    </ul>` : null}
    ${!compact && m.tracked.length ? html`<ul class="also-reported-list is-tracked">
      ${m.tracked.map((r) => line(r, html`<span class="also-reported-tag">tracked</span>
        ${btn("Stop", "Stop writing this field. The pool and its history stay.", () => act(r.id, "set_observation_status", { p_id: r.id, p_status: "found" }), r.id)}`))}
    </ul>` : null}
    ${!compact && m.emptyText ? html`<p class="also-reported-empty text-dim">${m.emptyText}</p>` : null}
    ${!compact && m.ignored.length ? html`<div class="also-reported-ignored">
      <button type="button" class="also-reported-btn" aria-expanded=${showIgnored} onClick=${() => setShowIgnored((v) => !v)}>
        ${showIgnored ? "Hide" : "Show"} ${m.ignored.length} ignored</button>
      ${showIgnored ? html`<ul class="also-reported-list">
        ${m.ignored.map((r) => line(r, btn("Restore", "List this again", () => act(r.id, "set_observation_status", { p_id: r.id, p_status: "found" }), r.id)))}
      </ul>` : null}
    </div>` : null}
  </div>`;
}

function UltraFocusedDetail({ gauge, valueRow, now, burn, creditGrants, observations, sb, onChanged }) {
  // Same money the Settings row counts (TT-078): the focus panel used to see
  // the local ledger only, so its True Cost was strictly weaker than Settings'.
  const entries = walletAwareCashEntries({
    buckets: gauge?.buckets,
    ledgerEntries: valueRow ? ledgerEntriesForRow(valueRow.key, valueRow.tools) : [],
    grants: creditGrants,
    burn,
  });
  const detail = ultraFocusDetailModel(gauge, valueRow, entries, now.getTime());
  const nowMs = now.getTime();
  const resetInfo = resetCreditsBadgeModel(gauge?.resetCredits, nowMs);
  const bonusInfo = dialCreditChipModel(gauge?.bonusPool, nowMs);
  return html`<div class="ultra-focused-detail">
    <${UltraAvailabilityBars} windows=${detail.windows} now=${now}/>
    ${(resetInfo || bonusInfo) ? html`<div class="ultra-credits-strip">
      ${resetInfo ? html`<span class="ultra-credits-strip-item" style=${{color:resetInfo.urgent?COLORS.heat:COLORS.ignite}}>
        <strong>↻ ${resetInfo.shortText}</strong>
        ${resetInfo.items?.length > 1
          ? html`<span class="text-dim">(${resetInfo.items.map((it) => (it.expiryText || it.fullExpiryText).replace(/^exp\s+/, "")).join(" · ")})</span>`
          : resetInfo.expiryText ? html`<span class="text-dim">(${resetInfo.expiryText})</span>` : null}
      </span>` : null}
      ${bonusInfo ? html`<span class="ultra-credits-strip-item">
        <span>${gauge.bonusPool.label}:</span>
        <strong>${bonusInfo.amountText}</strong>
        ${bonusInfo.secondsLeft != null ? html`<span class="text-dim">(resets in ${fmtDur(bonusInfo.secondsLeft)})</span>` : null}
      </span>` : null}
    </div>` : null}
    <${UltraValueDetail} output=${detail.output} color=${VERDICT_COLOR[valueRow?.verdict] || COLORS.ready}/>
    <${AlsoReported} observations=${observations} sb=${sb} onChanged=${onChanged} compact=${true}/>
  </div>`;
}

// What the stage says when it has no dials to draw. The wording is decided in
// ultra-lib.mjs (ultraStageState) rather than here, because "is this sentence
// true of every population the owner can have" is a claim a test has to be able
// to EXECUTE, and app.js can never be imported.
function UltraStageNote({ state }) {
  if (!state || state.mode === "dials") return null;
  return html`<div class=${`ultra-stage-note is-${state.mode}`} role="status">
    <p class="ultra-stage-note-title">${state.title}</p>
    ${(state.lines || []).map((line, index) => html`<p class="ultra-stage-note-line" key=${index}>${line}</p>`)}
  </div>`;
}

function UltraView({ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, creditGrants, subscriptions, subscriptionTools, subscriptionWindowCost, now, onRefresh, renewals, onFocusSubscription, ultraPlacement, observations, slugByToolId, sb, onChanged, editLayout = false, onExitEdit }) {
  const [prefs, setPrefs] = useState(readUltraLayout);
  const maxCols = prefs.stageCols === 3 ? 3 : 4;
  const setStageCols = (cols) => setPrefs((prev) => {
    const next = { ...prev, stageCols: cols };
    writeUltraLayout(next);
    return next;
  });
  const [focusedId, setFocusedId] = useState(null);
  const [flash, setFlash] = useState({ tool:null, n:0 });
  const [optimisticLists, setOptimisticLists] = useState(null);
  const [editErr, setEditErr] = useState("");
  const [dragState, setDragState] = useState(null);
  const dragRef = useRef(null);
  const marks = useMemo(() => renewalMarks(renewals), [renewals]);
  const openRenewal = (mark) => onFocusSubscription?.(mark.subscriptionId);
  const valueRows = buildUltraValueRows({ tools, settings, rollups, burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionWindowCost, now });
  const { activeTools, paidTools } = ultraToolFlags(tools, valueRows, subscriptions, subscriptionTools);
  const savedPlacement = useMemo(() => ultraPlacementByName(ultraPlacement, tools), [ultraPlacement, tools]);
  const effectivePlacement = useMemo(() => {
    if (!optimisticLists) return savedPlacement;
    const map = new Map();
    optimisticLists.stage.forEach((tool, position) => map.set(tool, { surface: "stage", position }));
    optimisticLists.rail.forEach((tool, position) => map.set(tool, { surface: "rail", position }));
    return map;
  }, [optimisticLists, savedPlacement]);
  const layout = ultraLayoutModel(rollups, {
    gaugeOrder: prefs.gaugeOrder,
    creditOrder: prefs.creditOrder,
    densityRows: prefs.densityRows,
    activeTools,
    paidTools,
    placement: effectivePlacement,
  });
  const candidates = (rollups || []).filter((r) => activeTools[r.tool] !== false);
  const placementOptions = Object.fromEntries(candidates.map((r) => [r.tool, ultraPlacementOptions(r)]));
  const currentLists = useMemo(() => {
    if (optimisticLists) return optimisticLists;
    if (savedPlacement) {
      const listed = (surface) => [...savedPlacement.entries()]
        .filter(([tool, p]) => p.surface === surface && placementOptions[tool])
        .sort((a, b) => a[1].position - b[1].position)
        .map(([tool]) => tool);
      return { stage: listed("stage"), rail: listed("rail") };
    }
    const auto = ultraPlacementFromLayout(layout);
    return {
      stage: auto.stage.filter((t) => placementOptions[t]?.canStage),
      rail: auto.rail.filter((t) => placementOptions[t]?.canRail),
    };
  }, [optimisticLists, savedPlacement, layout, candidates.map((r) => r.tool).join("|")]);
  const hiddenTools = candidates
    .map((r) => r.tool)
    .filter((t) => !currentLists.stage.includes(t) && !currentLists.rail.includes(t))
    .sort((a, b) => a.localeCompare(b));
  const placementSig = JSON.stringify(ultraPlacement || []);
  useEffect(() => { setOptimisticLists(null); }, [placementSig]);
  useEffect(() => {
    if (editLayout) setFocusedId(null);
    else { setDragState(null); dragRef.current = null; setEditErr(""); }
  }, [editLayout]);
  useEffect(() => {
    if (!editLayout) return;
    const onKey = (e) => { if (e.key === "Escape") onExitEdit?.(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editLayout, onExitEdit]);
  const commitLayout = async (nextLists) => {
    if (!sb) return;
    setOptimisticLists(nextLists);
    setEditErr("");
    try {
      const entries = ultraEditToEntries(nextLists, tools);
      const { error } = await sb.rpc("set_ultra_placement", { p_entries: entries });
      if (error) throw error;
      onChanged?.();
    } catch (e) {
      setOptimisticLists(null);
      setEditErr(`Layout not saved: ${e.message || "unknown error"}`);
    }
  };
  const onEditHide = (tool) => commitLayout(ultraEditHide(currentLists, tool));
  const onEditShow = (tool) => commitLayout(ultraEditShow(currentLists, tool, placementOptions[tool]));
  const onEditFlip = (tool) => commitLayout(ultraEditFlip(currentLists, tool, placementOptions[tool]));
  const editTargetAt = (x, y, surface) => {
    const el = document.elementFromPoint(x, y)?.closest?.(`[data-ultra-edit-surface="${surface}"]`);
    return el?.dataset?.ultraEditTool || null;
  };
  const onEditDragStart = (surface, tool, e) => {
    if (!editLayout) return;
    if (e.target.closest?.("button")) return;
    e.preventDefault();
    dragRef.current = { surface, fromTool: tool, startX: e.clientX, startY: e.clientY, dragging: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };
  const onEditDragMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.dragging && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 8) return;
    d.dragging = true;
    const overTool = editTargetAt(e.clientX, e.clientY, d.surface);
    setDragState({ surface: d.surface, fromTool: d.fromTool, overTool });
  };
  const onEditDragEnd = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.dragging) {
      const toTool = editTargetAt(e.clientX, e.clientY, d.surface);
      if (toTool && toTool !== d.fromTool) {
        commitLayout(ultraEditReorder(currentLists, d.surface, d.fromTool, toTool));
      }
    }
    dragRef.current = null;
    setDragState(null);
  };
  // TT-072. Window dials first, then pool rings into whatever room is left in
  // the same capacity, then everything that still has no ring goes to the rail.
  // Focus is keyed on the SLOT, not the tool name: one tool can now own two pool
  // rings, and two dials that both answer to "HeyGen" would open together.
  const stage = ultraStageSlots(layout);
  // Fold Google Flow's credit balance onto Antigravity's dial chip when
  // Antigravity is on stage, so Flow credits stay visible without claiming a
  // separate rail column beside the 4-dial row.
  const flowRollup = (rollups || []).find((r) => r.tool === "Google Flow");
  const flowCreditBucket = flowRollup?.buckets?.find((b) => b.unit === "credits" && b.remaining != null) || flowRollup?.buckets?.[0] || null;
  const agyOnStage = stage.slots.some((s) => s.tool === "Antigravity");
  if (agyOnStage && flowCreditBucket) {
    for (const s of stage.slots) {
      if (s.tool === "Antigravity" && s.rollup && !s.rollup.bonusPool) {
        s.rollup = { ...s.rollup, bonusPool: { ...flowCreditBucket, label: "flow credits" } };
      }
    }
    stage.railEntries = stage.railEntries.filter((e) => e.tool !== "Google Flow");
  }
  const stageState = ultraStageState({ tools, activeTools, layout });
  const slotIds = stage.slots.map((slot) => slot.id).join("|");
  useEffect(() => {
    if (localStorage.getItem(ULTRA_LAYOUT_KEY)) return;
    writeUltraLayout({ gaugeOrder:layout.gauges.map((g)=>g.tool), creditOrder:layout.credits.map((c)=>c.tool), carousel:false });
  }, [layout.gauges.map((g)=>g.tool).join("|"), layout.credits.map((c)=>c.tool).join("|")]);
  useEffect(() => {
    if (!focusedId) return;
    const dismiss = (event) => {
      if (!event.target.closest?.("[data-ultra-focus-card=true]")) setFocusedId(null);
    };
    const escape = (event) => { if (event.key === "Escape") setFocusedId(null); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [focusedId]);
  useEffect(() => {
    if (focusedId && !stage.slots.some((slot) => slot.id === focusedId)) setFocusedId(null);
  }, [focusedId, slotIds]);
  const refresh = (g) => { if (editLayout) return; setFlash((f)=>({tool:g.tool,n:f.n+1})); onRefresh?.(g); };
  const stageRef = useRef(null);
  const gridRef = useRef(null);
  useEffect(() => {
    const stage = stageRef.current, grid = gridRef.current;
    if (!stage || !grid) return;
    const fitGauges = () => {
      grid.style.setProperty("--ultra-gauge-scale", "1");
      const slots = [...grid.children];
      if (!slots.length) return;
      const css = getComputedStyle(grid);
      const gap = parseFloat(css.columnGap) || 0;
      const row = slots.slice(0, css.gridTemplateColumns.split(" ").filter(Boolean).length || 1);
      const need = row.reduce((n, el) => n + el.offsetWidth, 0) + gap * (row.length - 1);
      const have = stage.clientWidth;
      const scale = need > 0 && have > 0 ? Math.min(1, have / need) : 1;
      grid.style.setProperty("--ultra-gauge-scale", String(scale));
    };
    const ro = new ResizeObserver(fitGauges);
    ro.observe(stage);
    window.addEventListener("resize", fitGauges);
    fitGauges();
    return () => { ro.disconnect(); window.removeEventListener("resize", fitGauges); };
  }, [slotIds, prefs.densityRows, maxCols]);
  const hasRail = stage.railEntries.length > 0;
  return html`<main class=${`ultra-dashboard ${focusedId?"has-focus":""} ${hasRail?"":"no-rail"} ${editLayout?"is-editing":""}`}>
    <section class="ultra-gauge-stage" aria-label="Availability gauges" ref=${stageRef}>
      ${stage.slots.length ? html`<div class="ultra-gauge-grid" ref=${gridRef} style=${{"--ultra-gauge-cols": Math.min(maxCols, stage.slots.length)}}>
        ${stage.slots.map((slot, index) => {
          const focused = !editLayout && focusedId === slot.id;
          const muted = !editLayout && !!focusedId && !focused;
          const col = index % maxCols;
          const shift = col === 0 ? "0px" : `calc(${-100 * col}% - ${34 * col}px)`;
          const valueRow = valueRows.find((row) => row.tools?.includes(slot.tool));
          const nonce = flash.tool === slot.tool ? flash.n : 0;
          const opt = placementOptions[slot.tool] || { canStage: true, canRail: false };
          const isDragging = editLayout && dragState?.surface === "stage" && dragState?.fromTool === slot.tool;
          const isDropOver = editLayout && dragState?.surface === "stage" && dragState?.overTool === slot.tool && dragState?.fromTool !== slot.tool;
          return html`<div key=${slot.id} data-ultra-focus-card=${focused?"true":"false"}
            data-ultra-edit-surface=${editLayout ? "stage" : undefined}
            data-ultra-edit-tool=${editLayout ? slot.tool : undefined}
            onPointerDown=${editLayout ? (e)=>onEditDragStart("stage", slot.tool, e) : undefined}
            onPointerMove=${editLayout ? onEditDragMove : undefined}
            onPointerUp=${editLayout ? onEditDragEnd : undefined}
            onPointerCancel=${editLayout ? onEditDragEnd : undefined}
            class=${`ultra-gauge-slot ${focused?"is-focused":""} ${muted?"is-muted":""} ${editLayout?"is-editing":""} ${isDragging?"is-dragging":""} ${isDropOver?"is-drop-over":""}`}
            style=${{"--ultra-shift":shift}}>
            ${editLayout ? html`<div class="ultra-edit-controls is-stage">
              <span class="ultra-edit-grip" title="Drag to reorder" aria-hidden="true">⠿</span>
              <span class="ultra-edit-name mono">${slot.tool}</span>
              ${opt.canStage && opt.canRail ? html`<button type="button" class="ultra-edit-btn"
                title=${`Move ${slot.tool} to Rail`} aria-label=${`Move ${slot.tool} to Rail`}
                onPointerDown=${(e)=>e.stopPropagation()}
                onClick=${(e)=>{ e.stopPropagation(); onEditFlip(slot.tool); }}>⇄</button>` : null}
              <button type="button" class="ultra-edit-btn is-hide"
                title=${`Hide ${slot.tool} from Ultra`} aria-label=${`Hide ${slot.tool} from Ultra`}
                onPointerDown=${(e)=>e.stopPropagation()}
                onClick=${(e)=>{ e.stopPropagation(); onEditHide(slot.tool); }}>✕</button>
            </div>` : null}
            ${slot.kind === "pool"
              ? html`<${UltraPoolGauge} entry=${slot.entry} now=${now} onStatus=${editLayout ? undefined : ()=>setFocusedId(slot.id)} onRefreshTool=${refresh} flashNonce=${nonce}
                  mark=${editLayout ? null : marks.byTool[slot.tool]} onRenewal=${openRenewal}/>`
              : html`<${UltraGauge} g=${slot.rollup} now=${now} onStatus=${editLayout ? undefined : ()=>setFocusedId(slot.id)} onRefreshTool=${refresh} flashNonce=${nonce}
                  mark=${editLayout ? null : marks.byTool[slot.tool]} onRenewal=${openRenewal}/>`}
            <div class="ultra-focus-panel" aria-hidden=${!focused}>
              <${UltraFocusedDetail} gauge=${slot.rollup} valueRow=${valueRow} now=${now} burn=${burn} creditGrants=${creditGrants}
                observations=${observedForTools(observations, [slot.rollup?.tool], tools, slugByToolId)} sb=${sb} onChanged=${onChanged}/>
            </div>
          </div>`;
        })}
      </div>` : html`<${UltraStageNote} state=${stageState}/>`}
    </section>
    ${hasRail ? html`<${UltraCreditRail} credits=${stage.railEntries} now=${now} onRefresh=${refresh} marks=${marks.byTool} onRenewal=${openRenewal}
      editLayout=${editLayout} placementOptions=${placementOptions} dragState=${dragState}
      onDragStart=${onEditDragStart} onDragMove=${onEditDragMove} onDragEnd=${onEditDragEnd}
      onFlip=${onEditFlip} onHide=${onEditHide}/>` : null}
    ${editLayout ? html`<div class="ultra-edit-dock" role="region" aria-label="Edit Ultra layout">
      <div class="ultra-edit-cols" role="group" aria-label="Dials per row">
        <span class="ultra-edit-hidden-label mono">Dials / row:</span>
        ${[3, 4].map((n) => html`<button key=${n} type="button"
          class=${`ultra-edit-col-btn ${maxCols === n ? "is-active" : ""}`}
          aria-pressed=${maxCols === n}
          onClick=${() => setStageCols(n)}>${n}</button>`)}
      </div>
      <span class="ultra-edit-hint">Drag dials or rail rows to reorder · ⇄ moves dual-view pools · ✕ hides</span>
      ${hiddenTools.length ? html`<div class="ultra-edit-hidden">
        <span class="ultra-edit-hidden-label mono">Hidden:</span>
        ${hiddenTools.map((tool) => html`<button key=${tool} type="button" class="ultra-edit-add-pill"
          onClick=${()=>onEditShow(tool)}>+ ${tool}</button>`)}
      </div>` : null}
      ${editErr ? html`<span class="ultra-edit-error mono">${editErr}</span>` : null}
    </div>` : null}
  </main>`;
}

// ---- shell ----

// -----------------------------------------------------------------------------
// SetupGuide (TT-093) — what to do next, on screen, in order
// -----------------------------------------------------------------------------
// A first run used to open on an empty stage with no instruction and an Ultra
// message telling you to run `--instantiate`, a flag the picker replaced. You
// were expected to know that the helper exists, where it lives, and that it can
// feed nothing until a tool is on the board.
//
// The order here is the order that actually works: a tool first, because the
// helper writes readings into buckets and a store with no tools has none. Each
// step reports its own state from real evidence — rows in your store, and a
// LaunchAgent whose node and script are still on disk — so nothing is ticked
// off on your say-so.
// "Find my tools" (Settings, Add a tool). One press asks the store to run the
// helper's --discover, which looks for command-line tools, login folders and
// saved API key names on this machine and reads the contents of none of them
// (helper/src/discover.mjs). discover-lib.mjs decides the rows and their words;
// Add opens the same form a catalog card opens, so nothing is written here.
function FindMyTools({ catalog, onAdd }) {
  const [phase, setPhase] = useState("idle");
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const search = async () => {
    setPhase("busy"); setErr("");
    try {
      const r = await fetch("/helper/discover", { method: "POST" });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.message || `The search could not run (${r.status}).`);
      setResult(body); setPhase("done");
    } catch (e) { setErr(String(e?.message || e)); setPhase("error"); }
  };
  const rows = phase === "done" ? findMyToolsRows(result, catalog) : [];
  const empty = phase === "done" ? findMyToolsEmpty(result) : null;
  return html`<section class="find-tools" aria-label="Find my tools">
    <div class="find-tools-head">
      <div>
        <div class="find-tools-title">Find my tools</div>
        <div class="find-tools-sub text-dim">Looks on this machine for command-line tools, login folders and saved API keys. It checks that they exist and reads none of them.</div>
      </div>
      <button type="button" class="find-tools-btn" disabled=${phase==="busy"} onClick=${search}>
        ${phase==="busy" ? "Looking…" : phase==="done" ? "Look again" : "Find my tools"}
      </button>
    </div>
    ${phase==="error" ? html`<p class="find-tools-note" role="alert">${err}</p>` : null}
    ${empty ? html`<p class="find-tools-note text-dim">${empty}</p>` : null}
    ${rows.length ? html`<ul class="find-tools-list">
      ${rows.map(row => html`<li key=${row.slug} class="find-tools-row">
        <div class="find-tools-name">${row.name}</div>
        <div class="find-tools-summary text-dim">${row.summary}</div>
        <span class="find-tools-feed mono">${row.feedLabel}</span>
        <div class="find-tools-action">
          ${row.action==="add"
            ? html`<button type="button" class="find-tools-btn is-add" onClick=${()=>onAdd(row.slug)}>Add</button>`
            : html`<span class="find-tools-tag mono">${row.onBoard===true ? "On the board" : row.onBoard===false ? "Not in the catalog" : "Store not asked"}</span>`}
        </div>
      </li>`)}
    </ul>` : null}
  </section>`;
}

function SetupGuide({ tools, readings, health, onGoSettings, onDismiss }) {
  const [copied, setCopied] = useState(null);
  const hasTool     = (tools || []).length > 0;
  const helperOn    = !!health?.helperInstalled;
  const hasReading  = Number(readings || 0) > 0;
  const helperDir   = health?.helperDir;
  // Quoted: an app kept in a folder with a space in its name would otherwise get
  // a command that fails at `cd`.
  const cmd = helperDir ? `cd "${helperDir}" && ./schedule/install.sh 300` : null;

  const copy = async (text, which) => {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); setCopied(which); setTimeout(()=>setCopied(null), 1800); } catch {}
  };

  const steps = [
    { done: hasTool, title: "Tell it what you pay for",
      body: "Settings → Add a tool. Pick only the ones you pay for. Each one adds a dial.",
      action: !hasTool ? html`<button class="setup-step-action" onClick=${onGoSettings}>Open Settings</button>` : null },
    { done: helperOn, title: "Install the helper",
      // Separate states, because three of them used to fall through to "Paste
      // this in Terminal:" above a command that never rendered — on first paint
      // while /healthz is still in flight, and whenever the server cannot find
      // a runnable helper at all. A scheduled job whose node or script is gone
      // is not installed: it says what is missing and asks for the command again.
      body: helperOn
        ? "Scheduled. It runs every 5 minutes and at login, reading ChatGPT's weekly quota and Claude Code's windows from local files on this machine."
        : health == null
        ? "Checking…"
        : health.helperFromDiskImage
        ? "You are running Tokenburn from the disk image. Drag it to Applications and open it from there first; the scheduler records wherever it is run from, and a disk image goes away when you eject it."
        : !cmd
        ? "This copy of Tokenburn cannot find its own helper, so there is no command to give you. A downloaded .app should carry it; a checkout has it at helper/schedule/install.sh. ChatGPT and Claude Code stay hand-fed until it is found."
        : health.helperProblem?.kind === "node-missing"
        ? `The helper is scheduled, but the Node it runs is gone (${health.helperProblem.path}), so it has not run since. Paste this in Terminal to schedule it with the Node you have now:`
        : health.helperProblem?.kind === "script-missing"
        ? `The helper is scheduled from a copy of Tokenburn that is no longer there (${health.helperProblem.path}). Paste this in Terminal to schedule it from this one:`
        : "ChatGPT and Claude Code fill themselves once this is scheduled. It asks the codex and claude command-line tools you already use for your plan's usage: no message sent, no browser, no cost. Paste this in Terminal:",
      action: (!helperOn && cmd) ? html`<div class="setup-step-cmd">
        <code>${cmd}</code>
        <button class="setup-step-action" onClick=${()=>copy(cmd, "helper")}>${copied === "helper" ? "copied" : "copy"}</button>
      </div>` : null },
    { done: hasReading, title: "Watch a dial fill",
      body: hasReading
        ? "A reading has landed. Dials update themselves from here."
        : "Nothing has fed a dial yet. Until something does, every dial reads \u201cstale \u00b7 never\u201d \u2014 which is honest, not broken. You can always type a balance in Settings." },
  ];
  const doneCount = steps.filter(s => s.done).length;

  return html`<div class="setup-guide">
    <div class="setup-guide-head">
      <div class="setup-guide-title">Set up Tokenburn</div>
      <div class="setup-guide-count mono">${doneCount} of ${steps.length}</div>
      <button class="setup-guide-dismiss" title="Hide this. It comes back if you reload before finishing." onClick=${onDismiss}>hide</button>
    </div>
    <ol class="setup-guide-steps">
      ${steps.map((s, i) => html`<li key=${i} class=${`setup-step ${s.done ? "is-done" : ""}`}>
        <span class="setup-step-mark mono">${s.done ? "\u2713" : i + 1}</span>
        <div class="setup-step-text">
          <div class="setup-step-title">${s.title}</div>
          <div class="setup-step-body">${s.body}</div>
          ${s.action}
        </div>
      </li>`)}
    </ol>
  </div>`;
}

// The Chrome extension is a separate feed from the three steps above, so it gets
// its own card and its own condition (extensionNeedsSetup). It used to sit inside
// SetupGuide, which stops rendering once those steps are done — so on a working
// install the folder path, its copy button and Show in Finder were unreachable,
// which is exactly when you go looking for them.
function ExtensionCard({ health, onHide }) {
  const [copied, setCopied] = useState(null);
  const [revealError, setRevealError] = useState(null);
  const extensionDir = health?.extensionDir;
  // Only the installed app publishes the extension into Application Support, and
  // only the app can ask Finder to show it. Anywhere else the path and its copy
  // button are the whole offer.
  const tauri = typeof window !== "undefined" ? window.__TAURI__ : null;
  const invoke = (tauri && tauri.core && tauri.core.invoke) || (tauri && tauri.invoke);
  const canReveal = typeof invoke === "function" && /\/Application Support\/Tokenburn\/extension$/.test(extensionDir || "");
  const reveal = () => Promise.resolve(invoke("reveal_folder", { which: "extension" }))
    .then(() => setRevealError(null), (e) => setRevealError(String(e)));
  const copy = async (text) => {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(()=>setCopied(null), 1800); } catch {}
  };

  return html`<div class="setup-guide">
    <div class="setup-guide-head">
      <div class="setup-guide-title">Paying for Gemini, Google Flow, HeyGen or Agent Opus?</div>
      <button class="setup-guide-dismiss" title="Hide this. It comes back if you reload while the extension is still quiet." onClick=${onHide}>hide</button>
    </div>
    <div class="setup-guide-extra">
      <div class="setup-step-body">Those are read by the Chrome extension, and nothing in this store has had a reading from it in the last day. In Chrome open chrome://extensions, turn on Developer mode, press Load unpacked, then press ⌘⇧G in the file dialog and paste this folder:</div>
      <div class="setup-step-cmd">
        <code>${extensionDir}</code>
        <button class="setup-step-action" onClick=${()=>copy(extensionDir)}>${copied ? "copied" : "copy"}</button>
        ${canReveal ? html`<button class="setup-step-action" onClick=${reveal}>Show in Finder</button>` : null}
      </div>
      <div class="setup-step-body">Already loaded it? Press the reload arrow on its card in chrome://extensions. An app update replaces the folder, and Chrome keeps running the copy it read last.</div>
      ${revealError ? html`<div class="setup-step-body">Finder could not open it (${revealError}). The path above still works.</div>` : null}
    </div>
  </div>`;
}

function parseTokenburnHash(raw) {
  const hash = String(raw || "").replace(/^#\/?/, "");
  if (!hash || hash === "ultra") {
    return { tab: "ultra", settingsTab: "active", openKey: null, drawerTab: "plan" };
  }
  const parts = hash.split("/").filter(Boolean);
  if (parts[0] !== "settings") {
    return { tab: "ultra", settingsTab: "active", openKey: null, drawerTab: "plan" };
  }
  const second = parts[1] || "active";
  if (second === "add" || second === "archive" || second === "active") {
    return { tab: "settings", settingsTab: second, openKey: null, drawerTab: "plan" };
  }
  const openKey = decodeURIComponent(second);
  const drawerTab = ["plan", "credits", "timeline", "notes", "reported"].includes(parts[2]) ? parts[2] : "plan";
  return { tab: "settings", settingsTab: "active", openKey, drawerTab };
}

function buildTokenburnHash(state) {
  if (!state || state.tab === "ultra") return "#/ultra";
  if (state.openKey) {
    const dt = state.drawerTab && state.drawerTab !== "plan" ? `/${state.drawerTab}` : "";
    return `#/settings/${encodeURIComponent(state.openKey)}${dt}`;
  }
  if (state.settingsTab === "add" || state.settingsTab === "archive") {
    return `#/settings/${state.settingsTab}`;
  }
  return "#/settings";
}

function App(){
  // Setup state: rows come from the store, the LaunchAgent plist from the
  // server (the browser cannot see it). Polled, so installing the helper in
  // another window ticks the step without a reload. These hooks sit above
  // every early return in this component — React counts them per render.
  const [health, setHealth] = useState(null);
  const [guideHidden, setGuideHidden] = useState(false);
  const [extensionCardHidden, setExtensionCardHidden] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = () => fetch("/healthz").then(r => r.ok ? r.json() : null)
      .then(h => { if (alive) setHealth(h); }).catch(() => {});
    read();
    const id = setInterval(read, 15000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  const [sb, setSb] = useState(null);
  const sbRef = useRef(null);          // focus/wake listeners need the live client
  useEffect(()=>{ sbRef.current = sb; },[sb]);
  const [data, setData] = useState(null);
  const [routeState, setRouteState] = useState(() =>
    parseTokenburnHash(typeof window !== "undefined" ? window.location.hash : "")
  );
  const tab = routeState.tab;
  const [ultraEdit, setUltraEdit] = useState(false);
  const updateRoute = (patch) => {
    setRouteState((prev) => {
      const next = { ...prev, ...patch };
      if (typeof window !== "undefined") {
        const nextHash = buildTokenburnHash(next);
        if (window.location.hash !== nextHash) {
          try { window.history.replaceState(null, "", nextHash); } catch {}
        }
      }
      return next;
    });
  };
  useEffect(() => {
    const onHash = () => setRouteState(parseTokenburnHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const switchTab = (next) => {
    updateRoute({ tab: next, ...(next !== "settings" ? {} : {}) });
    if (next !== "ultra") setUltraEdit(false);
  };
  const resetUltraLayout = async () => {
    if (!sb) return;
    try {
      const { error } = await sb.rpc("set_ultra_placement", { p_entries: [] });
      if (error) throw error;
      safeLoad(sb);
    } catch {}
  };
  // A renewal mark's click (TT-083): land on Settings with that subscription's
  // drawer open. ValueReport remounts on the tab switch and consumes the
  // request on mount; the stamp lets the same subscription be asked for twice.
  const [focusSub, setFocusSub] = useState(null);
  const focusSubscription = (subscriptionId) => {
    if (!subscriptionId) return;
    setFocusSub({ subscriptionId, n: Date.now() });
    switchTab("settings");
  };
  const [err, setErr] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const [now, setNow] = useState(new Date());
  const pollRef = useRef(null);
  useEffect(()=>{ const id=setInterval(()=>setNow(new Date()),1000); return ()=>clearInterval(id); },[]);

  // Content-fit the MAIN window (no-op in a plain browser): a ResizeObserver
  // on the root wrapper catches every content-height change — tab switch,
  // Value's internal Receipts/Trends/Scorecard switch, data arriving — so the
  // window is only ever as tall as what's actually showing, no scrollbar and
  // no manual resize needed. Width is left alone (the layout is centered
  // within a fixed max-width); only height tracks content.
  const wrapRef = useRef(null);
  useEffect(()=>{
    if (tab === "ultra" || tab === "settings") return; // Both tabs use fixed fullscreen viewports; any scrolling stays inside the active view.
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
    if (typeof inv !== "function") return; // plain browser — nothing to fit
    const el = wrapRef.current;
    if (!el) return; // wrapper hasn't mounted yet (still connecting) — re-runs once it has
    let raf = 0;
    let settleTimer = 0;
    // +40 buffer: a live pass found a persistent few-px scrollbar the plain
    // rect measurement missed (root cause not fully pinned down — cheaper to
    // over-provide a bit of breathing room here than to under-provide).
    // NOTE: do NOT fold in document.scrollHeight/body.scrollHeight as a floor —
    // tried that; html/body/#root are forced to height:100% (index.html), so
    // scrollHeight partly reflects the CURRENT window's own viewport height,
    // creating a slow-converging feedback loop on every resize (observed live:
    // 848 -> 836 -> 824, still drifting). A fixed buffer has no such loop.
    // The 220ms follow-up catches last-mile settling ResizeObserver's own
    // callback can land just ahead of (a bar-fill transition, a badge/logo
    // finishing layout a frame late).
    const measureAndSize = () => {
      const h = Math.ceil(el.getBoundingClientRect().bottom) + 40;
      Promise.resolve(inv("set_main_window_size", { height: h })).catch(()=>{});
    };
    const fit = () => {
      cancelAnimationFrame(raf);
      clearTimeout(settleTimer);
      raf = requestAnimationFrame(measureAndSize);
      settleTimer = setTimeout(measureAndSize, 220);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => { ro.disconnect(); cancelAnimationFrame(raf); clearTimeout(settleTimer); };
  },[Boolean(data), tab]); // fires once the wrapper div actually mounts (data null -> loaded)

  const load = async (client) => {
    const c = client||sb;
    const res = await Promise.all([
      c.from("bucket_status").select("*"),
      c.from("tools").select("id,name,provider,plan,is_active"),
      c.from("limit_buckets").select("id,label,rollover,anchor_at,reset_interval,purchasable"),
      c.from("tool_settings").select("*"),
      c.from("outputs").select("*"),
      c.from("output_summary").select("*"),
    ]);
    // A failed query must NOT render as an empty-but-healthy dashboard.
    const bad = res.find(r => r.error);
    if (bad) throw bad.error;
    const [bs,tl,lb,ts,os,sm] = res.map(r => r.data);
    // daily_burn ships in migration 7 — if the view isn't there (or errors), hide
    // the runway feature (burn:null), never crash the dashboard over it. The
    // PostgREST builder is a thenable, not a Promise (no .catch) — await it and
    // read {data,error}; try/catch only guards a network-level rejection.
    let burn = null;
    try { const r = await c.from("daily_burn").select("*"); burn = r.error ? null : (r.data || []); }
    catch { burn = null; }
    // cycle_waste ships in migration 10 (same batch) — same defensive posture:
    // if the view isn't there yet, the waste cards hide; never crash over it.
    let cycleWaste = null;
    try { const r = await c.from("cycle_waste").select("*"); cycleWaste = r.error ? null : (r.data || []); }
    catch { cycleWaste = null; }
    // activity ships in migration 13 — engagement receipts from local session
    // logs; absent table = null and the Value tab says "collecting".
    let activity = null;
    try {
      // 29, not 30: `day >= today - 30` spans THIRTY-ONE calendar days once
      // today is included, and that extra day is the origin of "31 of the last
      // 30 days". The consumers are all windowed now too, but fixing it here
      // means they are never handed a day they have to throw away.
      const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
      const r = await c.from("activity").select("*").gte("day", since);
      activity = r.error ? null : (r.data || []);
    } catch { activity = null; }
    // token_usage ships in migration 17: manual/exported token-volume facts.
    // Absent table = null; Value still renders the engagement view.
    let tokenUsage = null;
    try {
      const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
      const r = await c.from("token_usage").select("*").gte("day", since);
      tokenUsage = r.error ? null : (r.data || []);
    } catch { tokenUsage = null; }
    // subscriptions + subscription_tools ship in migration 21 (TT-041 step 4).
    // Same defensive posture as the views above: absent tables mean the Value
    // tab falls back to the localStorage cost store it has always used, rather
    // than rendering an empty-but-healthy cost column. null = "not there";
    // [] = "there and genuinely empty", and those must stay distinguishable.
    let subscriptions = null, subscriptionTools = null;
    try {
      const [sr, str] = await Promise.all([
        c.from("subscriptions").select("*"),
        c.from("subscription_tools").select("subscription_id,tool_id,is_primary"),
      ]);
      if (!sr.error && !str.error) {
        subscriptions = sr.data || [];
        subscriptionTools = str.data || [];
      }
    } catch { subscriptions = null; subscriptionTools = null; }
    // subscription_periods (migration 32) — the plan as it was, one row per
    // period. Feeds the drawer's Plan history block (mockup 7d). Same
    // defensive posture: absent table = null, the block just doesn't render.
    let subscriptionPeriods = null;
    try {
      const r = await c.from("subscription_periods").select("*").order("started_on", { ascending: false });
      subscriptionPeriods = r.error ? null : (r.data || []);
    } catch { subscriptionPeriods = null; }
    // Time-weighted true cost (TT-048 step 2, migration 32). One RPC call per
    // subscription, bounded to the exact same calendar-day window
    // dollarPerActiveDay uses (derive.js:641) — 29 days back through today,
    // both ends inclusive — so the Value tab's $/day figure and this total
    // never disagree about what "the last 30 days" means. subscription_id ->
    // dollars actually incurred in that window, prorated across whichever
    // subscription_periods rows it touches. null on any failure (RPC missing,
    // offline): callers fall back to the subscription's current flat price,
    // same defensive posture as every other absent-data path in this loader.
    let subscriptionWindowCost = null;
    if (subscriptions && subscriptions.length) {
      try {
        // windowDays is the window engagementByTool counts active days and
        // hours in: the last 30 LOCAL calendar days. This used toISOString,
        // UTC dates, so from 7pm Central the cost window ran a day ahead of
        // the activity it was divided by (TT-096).
        const days = windowDays(Date.now(), 30);
        const p_start = days[0];
        const p_end = days[days.length - 1];
        const rows = await Promise.all(subscriptions.map(async (s) => {
          const r = await c.rpc("tokenburn_subscription_cost_in_window",
            { p_subscription_id: s.id, p_start, p_end });
          // null means "no periods recorded" (migration 39) and must stay null:
          // Number(null) is 0, and 0 reads as "free" downstream (derive.js's
          // `if (!cost)`). A null here falls through to the flat plan price.
          return [s.id, r.error || r.data == null ? null : Number(r.data)];
        }));
        subscriptionWindowCost = Object.fromEntries(rows.filter(([, v]) => v != null && isFinite(v)));
      } catch { subscriptionWindowCost = null; }
    }
    // renewal_queue + credit_grants ship in migrations 24 and 22/27 (TT-049).
    // Same defensive posture as everything above: null = "the view isn't there",
    // [] = "there and genuinely empty", and the card must tell those apart.
    //
    // generate_renewal_reviews() is called FIRST and deliberately on every load.
    // Migration 24 designed it that way — "Generation calls the roll first, so
    // every queue refresh settles anything now due — no cron needed" — and it is
    // idempotent (on conflict do nothing), so a re-run touches zero rows. A
    // failure here must not cost us the queue we can still read, so it is fired
    // and forgotten rather than gating the select.
    let renewals = null, creditGrants = null;
    try { await c.rpc("generate_renewal_reviews"); } catch {}
    try {
      const r = await c.from("renewal_queue").select("*");
      renewals = r.error ? null : (r.data || []);
    } catch { renewals = null; }
    try {
      const r = await c.from("credit_grants").select("*");
      creditGrants = r.error ? null : (r.data || []);
    } catch { creditGrants = null; }
    // ingestion_sources: which feed each pool expects. The only thing that knows
    // a bucket is the extension's to fill, so it is what decides whether the
    // extension card has anything to say. null = not readable; [] = readable and
    // empty. Neither is evidence the extension is wanted, so both stay silent.
    let ingestionSources = null;
    try {
      const r = await c.from("ingestion_sources").select("bucket_id,method");
      ingestionSources = r.error ? null : (r.data || []);
    } catch { ingestionSources = null; }
    // ultra_placement (migration 54, TT-079): which tools Ultra shows, where, in
    // what order. null = the table isn't there; [] = no list saved. Both mean
    // Ultra keeps its automatic layout.
    let ultraPlacement = null;
    try {
      const r = await c.from("ultra_placement").select("tool_id,surface,position");
      ultraPlacement = r.error ? null : (r.data || []);
    } catch { ultraPlacement = null; }
    // source_observations (migration 63): what each source sent that no reader
    // maps, for the "Also reported" readout. null = the table isn't there, and
    // the readout simply does not render. slugByToolId is how an observation
    // filed under a catalog slug finds the tool it belongs to.
    let observations = null, slugByToolId = {};
    try {
      const r = await c.from("source_observations").select("*");
      observations = r.error ? null : (r.data || []);
    } catch { observations = null; }
    if (observations && observations.length) {
      try {
        const r = await c.from("bucket_slugs").select("tool_id,slug");
        if (!r.error) for (const row of r.data || []) if (row.slug) slugByToolId[row.tool_id] = row.slug;
      } catch {}
    }
    // Fetch latest `raw` metadata for reset credits buckets so Ultra can show
    // every individual credit expiration in its popover when > 1 reset exists.
    const resetIds = (bs || [])
      .filter((b) => String(b.label || "").toLowerCase() === "reset credits")
      .map((b) => b.bucket_id)
      .filter(Boolean);
    if (resetIds.length) {
      try {
        const rr = await c.from("readings")
          .select("bucket_id,raw,measured_at")
          .in("bucket_id", resetIds)
          .order("measured_at", { ascending: false })
          .limit(resetIds.length * 4);
        if (!rr.error && Array.isArray(rr.data)) {
          const latestRaw = new Map();
          for (const row of rr.data) {
            if (!latestRaw.has(row.bucket_id) && row.raw != null) latestRaw.set(row.bucket_id, row.raw);
          }
          for (const b of bs) {
            if (latestRaw.has(b.bucket_id)) b.raw = latestRaw.get(b.bucket_id);
          }
        }
      } catch {}
    }
    // A retired bucket is not a live one — see mergeBucketRows in derive.js.
    const bsx = mergeBucketRows(bs, lb, tl);
    setData({ buckets:bsx, tools:tl||[], settings:ts||[], outputs:os||[], summary:sm||[], burn, cycleWaste, activity, tokenUsage, subscriptions, subscriptionTools, subscriptionPeriods, subscriptionWindowCost, renewals, creditGrants, ultraPlacement, ingestionSources, observations, slugByToolId });
    setLoadErr("");
    // Self-healing: stale helper-fed dials -> kick the local helper NOW instead
    // of waiting for the LaunchAgent tick (in-app only; rate-limited; the limit
    // stamp is shared with the popover via localStorage — same origin).
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
    if (typeof inv === "function") {
      const last = Number(localStorage.getItem(HELPER_KICK_KEY)) || null;
      if (shouldKickHelper(groupByTool(bsx), last, Date.now())) {
        localStorage.setItem(HELPER_KICK_KEY, String(Date.now()));
        Promise.resolve(inv("run_helper")).catch(()=>{});
      }
    }
  };
  const safeLoad = (c) => load(c).catch(e => setLoadErr(e.message || "data refresh failed"));
  // A tool's icon opens the tool (TT-098): its usage page, else its main page.
  // It still asks the helper to run and reloads, as the refresh it was before.
  const refreshTool = (g) => {
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
    if (typeof inv === "function") Promise.resolve(inv("run_helper")).catch(()=>{});
    const url = openUrlFor(g?.tool);
    if (url) openSite(url);
    if (sbRef.current) {
      safeLoad(sbRef.current);
      setTimeout(() => safeLoad(sbRef.current), 6000);
    }
  };
  const connect = async () => {
    const c = createStore(STORE_URL);
    await load(c);
    setSb(c); setErr("");
    // Reconnect must replace, not stack, the poller. Polling loopback is free.
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(()=>safeLoad(c), 5000);
  };
  // The desktop shell boots the store alongside the window, so the first
  // attempt can beat it to the port. Retry briefly before showing an error.
  const startRef = useRef(0);
  const start = async () => {
    const run = ++startRef.current;
    setErr("");
    for (let i = 0; i < 20 && run === startRef.current; i++) {
      try { await connect(); return; }
      catch (e) {
        if (i === 19) { if (run === startRef.current) setErr(e.message||"connect failed"); return; }
        await new Promise(r => setTimeout(r, 500));
      }
    }
  };
  useEffect(()=>{ start(); return () => { startRef.current++; }; },[]);
  // fresh-when-observed: window focus and wake-from-sleep re-query immediately,
  // so "I just looked at it" is always current rather than up to a poll behind.
  useEffect(()=>{
    const go = () => { if (sbRef.current) safeLoad(sbRef.current); };
    const onVis = () => { if (!document.hidden) go(); };
    window.addEventListener("focus", go);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("focus", go); document.removeEventListener("visibilitychange", onVis); };
  },[]);

  const rollups = useMemo(()=> data ? groupByTool(data.buckets) : [], [data]);

  if (err && !data) return html`<${StoreUnreachable} url=${STORE_URL} err=${err} onRetry=${start}/>`;
  if (!data) return html`<div class="tokenburn-shell">
    <header class="tokenburn-header">
      <img src="./vendor/brand/tokenburn-wordmark.png" alt="Tokenburn" class="tokenburn-wordmark"/>
    </header>
    <div class="flex-1 flex items-center justify-center p-10">
      <div class="text-dim text-[13px] mono">Connecting to local store…</div>
    </div>
  </div>`;

  const dueRenewalsCount = (data.renewals || []).length;
  const TabBtn = ({id,label,badge}) => html`<button type="button" role="tab" aria-selected=${tab===id} onClick=${()=>switchTab(id)}
    class=${`tokenburn-tab ${tab===id?"is-active":""}`}>${label}${badge > 0 ? html`<span class="tokenburn-tab-badge">${badge}</span>` : null}</button>`;

  // data.buckets is bucket_status — the view that actually carries measured_at.
  // data.tools is the tools table (id, name, provider, plan, is_active) and has
  // no buckets array at all, so reducing over tl.buckets returned 0 on every
  // store, however full. The setup panel then never finished and sat on a
  // working install claiming nothing had fed a dial (TT-090).
  const readingCount = (data.buckets || []).filter(b => b.measured_at != null).length;
  const setupDone = (data.tools || []).length > 0 && !!health?.helperInstalled && readingCount > 0;
  const showGuide = !guideHidden && !setupDone;
  // Independent of showGuide on purpose: the extension is a separate feed, and
  // the three steps being done says nothing about whether it is installed.
  const showExtensionCard = !extensionCardHidden && extensionNeedsSetup({
    extensionDir: health?.extensionDir,
    buckets: data.buckets,
    ingestionSources: data.ingestionSources,
    nowMs: now.getTime(),
  });
  return html`<div ref=${wrapRef} class=${`tokenburn-shell ${tab==="ultra"?"is-ultra":"is-settings"}`}>
    <header class="tokenburn-header">
      <img src="./vendor/brand/tokenburn-wordmark.png" alt="Tokenburn" class="tokenburn-wordmark"/>
      <div class="tokenburn-header-right">
        ${tab === "ultra" && rollups.length > 0 ? (ultraEdit
          ? html`<div class="tokenburn-header-actions">
              ${(data.ultraPlacement || []).length > 0 ? html`<button type="button" class="tokenburn-header-link" onClick=${resetUltraLayout}>Reset to auto</button>` : null}
              <button type="button" class="tokenburn-header-action is-active" onClick=${()=>setUltraEdit(false)}>Done</button>
            </div>`
          : html`<button type="button" class="tokenburn-header-action" onClick=${()=>setUltraEdit(true)}>Edit layout</button>`) : null}
        <nav class="tokenburn-tabs" role="tablist" aria-label="Tokenburn views">
          <${TabBtn} id="ultra" label="Ultra"/>
          <${TabBtn} id="settings" label="Settings" badge=${dueRenewalsCount}/>
        </nav>
      </div>
    </header>
    <div class=${tab==="ultra"?"tokenburn-ultra-page":"tokenburn-settings-page"}>
      ${loadErr?html`<div class="tokenburn-load-error" style=${{borderColor:COLORS.critical,color:COLORS.critical}}>
        Data refresh failed: ${loadErr}. Showing the last loaded snapshot.</div>`:null}
      ${showGuide ? html`<${SetupGuide} tools=${data.tools} readings=${readingCount} health=${health}
        onGoSettings=${()=>switchTab("settings")} onDismiss=${()=>setGuideHidden(true)}/>` : null}
      ${showExtensionCard ? html`<${ExtensionCard} health=${health}
        onHide=${()=>setExtensionCardHidden(true)}/>` : null}
      ${tab==="ultra" ? html`<${UltraView}
        tools=${data.tools} settings=${data.settings} rollups=${rollups}
        burn=${data.burn} cycleWaste=${data.cycleWaste} activity=${data.activity}
        tokenUsage=${data.tokenUsage} creditGrants=${data.creditGrants} now=${now} onRefresh=${refreshTool}
        subscriptions=${data.subscriptions} subscriptionTools=${data.subscriptionTools} subscriptionWindowCost=${data.subscriptionWindowCost}
        renewals=${data.renewals} onFocusSubscription=${focusSubscription} ultraPlacement=${data.ultraPlacement}
        observations=${data.observations} slugByToolId=${data.slugByToolId}
        sb=${sb} onChanged=${()=>safeLoad(sb)} editLayout=${ultraEdit} onExitEdit=${()=>setUltraEdit(false)}/>`
      : html`<${ValueReport} tools=${data.tools} settings=${data.settings} rollups=${rollups} burn=${data.burn} cycleWaste=${data.cycleWaste} activity=${data.activity} tokenUsage=${data.tokenUsage} subscriptions=${data.subscriptions} subscriptionTools=${data.subscriptionTools} subscriptionPeriods=${data.subscriptionPeriods} subscriptionWindowCost=${data.subscriptionWindowCost} renewals=${data.renewals} creditGrants=${data.creditGrants} ultraPlacement=${data.ultraPlacement} ingestionSources=${data.ingestionSources} observations=${data.observations} slugByToolId=${data.slugByToolId} now=${now} sb=${sb} onChanged=${()=>safeLoad(sb)}
        focusSubscription=${focusSub} onFocusConsumed=${()=>setFocusSub(null)}
        routeState=${routeState} onRouteStateChange=${(patch)=>updateRoute({ tab:"settings", ...patch })}/>`}
    </div>
  </div>`;
}

// Shown only when the store never answered. In the app it starts with the
// window, so this is the store failing to start, not a setting to fill in.
function StoreUnreachable({ url, err, onRetry }){
  return html`<div class="min-h-screen flex items-center justify-center p-6">
    <div class="w-full max-w-[420px] border border-line bg-panel p-7">
      <div class="tracking-[.2em] uppercase text-sm font-semibold">Can't reach the store</div>
      <p class="text-dim text-xs mt-2 leading-relaxed">Tokenburn keeps its data in a store on this machine, at <span class="mono">${url}</span>. It didn't answer.</p>
      <div class="text-xs mt-3" style=${{color:COLORS.critical}}>${err}</div>
      <button type="button" onClick=${onRetry} class="w-full mt-5 py-3 font-bold uppercase tracking-[.16em] text-xs" style=${{background:COLORS.ignite,color:"#111"}}>Try again</button>
    </div></div>`;
}

createRoot(document.getElementById("root")).render(html`<${App}/>`);
