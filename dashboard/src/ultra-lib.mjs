// Tokenburn — pure Ultra-view logic.
//
// Split out of app.js for one reason: app.js imports React and can never be
// imported by a test, so everything in it is only ever asserted by grepping its
// source text. That is fine for "is the class name there"; it is useless for
// "is this sentence TRUE for every population the user can have", which is
// exactly the claim TT-072's empty state has to make. Same split the repo
// already uses twice: compact.js/compact-lib.mjs and strip.js/menubar-lib.mjs.
//
// Nothing here touches the DOM, React, or the network.
import { isWindowGauge, isPoolGauge, gaugeBuckets, windowRingModel, isGhostReading, STATE_META, BALANCE_UNITS, displayToolName, hidesStaleFive } from "./derive.js";

// ---- 1. the monogram ----
// ToolIcon sizes its wrapper from the `size` prop but used to hardcode a 10px
// font on the fallback monogram. Ultra mounts the mark at 110, so a tool with no
// committed logo drew two 10px letters floating in a 110px hole. Unreachable
// while logo coverage was 26/26 and every tracked tool was a catalog tool;
// TT-071's Add-anything card makes an owner-named tool — which by construction
// has no mark — a normal thing to have.
//
// 0.4 is chosen to be a no-op at the sizes already in use: 26 -> 10 (exactly
// what it was), 28 -> 11. The 9px floor keeps the small badge sizes (12/16/20)
// where they are rather than shrinking them to nothing.
export function monogramFontSize(size) {
  const n = Number(size);
  if (!isFinite(n) || n <= 0) return 9;
  return Math.max(9, Math.round(n * 0.4));
}

// ---- 2. what the stage draws ----
// ultraLayoutModel hands back three arrays. `gauges` is already sliced to
// capacity; `pools` is not sliced at all and, until now, was mounted nowhere —
// a prepaid balance with a stated ceiling drew on no surface in the app.
//
// A pool ring occupies exactly the same 440px slot as a window dial (same grid,
// same media query, same fitGauges arithmetic), so pools fill whatever room the
// window dials leave and the rest fall back to the rail. That is what keeps
// TT-072's invariant true end to end: widening the gauge predicate can move a
// number between surfaces but can never take it off the screen.
export function ultraStageSlots(layout = {}) {
  const gauges = layout.gauges || [];
  const pools = layout.pools || [];
  const credits = layout.credits || [];
  const declared = Number(layout.capacity);
  const capacity = isFinite(declared) && declared > 0 ? declared : gauges.length + pools.length;
  const room = Math.max(0, capacity - gauges.length);
  const shownPools = pools.slice(0, room);
  const overflowPools = pools.slice(room);
  const slots = [
    ...gauges.map((g) => ({ kind: "gauge", id: `gauge·${g.tool}`, tool: g.tool, rollup: g, bucket: null, entry: null })),
    ...shownPools.map((e) => ({ kind: "pool", id: `pool·${e.id}`, tool: e.tool, rollup: e.rollup, bucket: e.bucket, entry: e })),
  ];
  // A placed layout (TT-079) interleaves dials and pool rings in the owner's
  // order; the automatic layout keeps dials first. The sort is stable, so one
  // tool's pool rings keep their own order.
  if (layout.stageOrder?.length) {
    const rank = new Map(layout.stageOrder.map((tool, i) => [tool, i]));
    const at = (slot) => rank.get(slot.tool) ?? Number.MAX_SAFE_INTEGER;
    slots.sort((a, b) => at(a) - at(b));
  }
  return {
    slots,
    overflowPools,
    // What the rail actually prints. An overflowed pool is a balance like any
    // other balance, and the rail already knows how to print one.
    railEntries: [...credits, ...overflowPools],
  };
}

// ---- 3. the empty states ----
// The line this replaces said "No active paid gauge-capable tools are enabled"
// and fired BEFORE the credit rail rendered, so a stack whose every balance was
// reading correctly saw a blank screen. Its drafted replacement said "Nothing is
// being tracked yet" whenever all three arrays were empty — which is a different
// false statement, because a tool can be tracked, active and paid and still put
// nothing on either surface.
//
// So the branch is not one condition, it is four populations, and each one gets
// a sentence that is true of it and only it. Every remedy named below is a
// control that actually exists in this build: Settings can ADD a tool (the
// catalog picker and the Add-anything card) and can set an amount. It cannot
// toggle is_active — retire_tool exists in SQL and has no UI — so the inactive
// case deliberately does not tell anyone to go flip a switch that isn't there.
//
// House rule: language about the work, never about the person. No copy in here
// grades the owner for what is or isn't on the board.
export function ultraStageState({ tools = [], activeTools = null, layout = {} } = {}) {
  const { slots, railEntries } = ultraStageSlots(layout);

  // (a) Something draws. No message at all — this is the normal screen.
  if (slots.length) return { mode: "dials", title: null, lines: [] };

  // (b) The stage is bare but balances are reading. NOT an empty state: the rail
  //     is right there with numbers on it. It gets an explanation, not a notice.
  if (railEntries.length) return railOnlyState(railEntries, layout);

  // (c) Genuinely nothing on either surface. Which of the three reasons is it?
  const roster = Object.keys(activeTools || {}).length
    ? Object.entries(activeTools).map(([name, on]) => ({ name, on: on === true }))
    : (tools || []).map((t) => ({ name: t?.name ?? "", on: t?.is_active !== false }));
  const tracked = roster.length;
  const on = roster.filter((t) => t.on).length;

  if (!tracked) {
    return {
      mode: "untracked",
      title: "Nothing is tracked yet.",
      lines: [
        "Open Settings and pick the tools you pay for. A preset arrives knowing where its numbers come from, so its dial fills itself, and anything the list doesn't carry, you can add by hand.",
      ],
    };
  }

  if (!on) {
    return {
      mode: "all-off",
      title: `${count(tracked, "tool")} tracked, and every one of them is marked inactive.`,
      lines: [
        "An inactive tool keeps every reading and every dollar it recorded, and stops drawing. Anything added in Settings starts active.",
      ],
    };
  }

  // Tracked, active, and still nothing: no active tool has a bucket at all, so
  // there is no number for a ring to be a fraction OF. This is the population
  // the drafted copy libelled as untracked.
  return {
    mode: "no-numbers",
    title: `${count(on, "tool")} active, and no amount recorded against any of them yet.`,
    lines: [
      "A dial is a fraction, so it needs a ceiling before it can draw. Set the amount in Settings. A catalog preset gets fed from there automatically; a tool you named yourself is typed in by hand.",
    ],
  };
}

// Every rail entry, when the stage is bare, falls into exactly one of THREE
// cases, all provable from the layout rather than guessed. The discriminator is
// derive's OWN predicates, deliberately — asking "does it have an allotment"
// instead would libel a percent bucket, which self-denominates and carries
// allotment null in the live store on purpose.
//
//   a balance    — credits, tokens or usd. It is on the rail because that is
//                  where balances read, not because anything is missing, and it
//                  is checked FIRST for exactly that reason: a credit grant with
//                  a real ceiling is not drawable, so the old two-case split
//                  counted it as "no size recorded" and told the owner to enter
//                  a total that is already on screen — and that supplying it
//                  would earn a ring, which it no longer would. That is the same
//                  contradiction the noAmount copy below was rewritten to end.
//   not drawable — neither isWindowGauge nor isPoolGauge, and not a balance.
//                  reset_kind 'none' then means no allotment; anything else
//                  means no denominator at all (not percent, no allotment).
//                  Either way the missing thing is the ceiling, and supplying it
//                  makes the ring.
//   not paid     — it IS drawable. It cannot be a pool (pools is empty here) so
//                  it is isWindowGauge, so its tool is gaugeCapable. `gauges` is
//                  empty and capacity is never 0, so the capacity slice cannot
//                  be what dropped it; the only filter left is paid(). Being on
//                  the rail at all already proves the tool is active.
function railOnlyState(entries, layout) {
  const drawable = (b) => isWindowGauge(b) || isPoolGauge(b);
  const balanceEntries = entries.filter((e) => BALANCE_UNITS.has(e?.bucket?.unit));
  const balances = balanceEntries.length;
  const rest = entries.filter((e) => !BALANCE_UNITS.has(e?.bucket?.unit));
  const unpaid = rest.filter((e) => drawable(e?.bucket)).length;
  const noAmount = rest.length - unpaid;
  const lines = [];
  if (balances) {
    lines.push(balances === 1
      ? "One of these is a balance, and a balance reads as a number here rather than a ring. The stage draws windows, not wallets. Nothing is missing."
      : `${balances} of these are balances, and a balance reads as a number here rather than a ring. The stage draws windows, not wallets. Nothing is missing.`);
  }
  if (noAmount) {
    lines.push(noAmount === 1
      // "no amount" was the wrong half. What a rail entry is missing is the
      // CEILING, not the balance: HeyGen's rollover pool renders 1,119 on this
      // very rail while allotment is null, so the old sentence contradicted the
      // number beside it. A ring is a fraction, and it is the denominator that
      // is absent.
      ? "One of these has no size recorded. A balance with no ceiling is not a fraction, so there is nothing to draw. Put the total in Settings and it gets a ring."
      : `${noAmount} of these have no size recorded. A balance with no ceiling is not a fraction, so there is nothing to draw. Put the totals in Settings and they get rings.`);
  }
  if (unpaid) {
    lines.push(unpaid === 1
      ? "One sits on a tool with no plan cost recorded, and the stage only draws what you pay for."
      : `${unpaid} sit on tools with no plan cost recorded, and the stage only draws what you pay for.`);
  }
  return {
    mode: "rail-only",
    title: "No dials on the stage.",
    lines,
    // Reported so a caller (or a test) can prove the sentences add up.
    counts: { entries: entries.length, balances, noAmount, unpaid, gauges: (layout.gauges || []).length },
  };
}

function count(n, noun) {
  return n === 1 ? `One ${noun} is` : `${n} ${noun}s are`;
}

function formatResetExpiry(expMs, nowMs) {
  const expDate = new Date(expMs);
  const nowDate = new Date(nowMs);
  const sameDay = expDate.getFullYear() === nowDate.getFullYear()
    && expDate.getMonth() === nowDate.getMonth()
    && expDate.getDate() === nowDate.getDate();
  const h = expDate.getHours();
  const m = String(expDate.getMinutes()).padStart(2, "0");
  const h12 = h % 12 || 12;
  const suffix = h < 12 ? "a" : "p";
  const ampm = h < 12 ? "AM" : "PM";
  const datePart = expDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return {
    expiryText: sameDay ? `exp today ${h12}:${m}${suffix}` : `exp ${datePart}`,
    fullExpiryText: sameDay ? `Today, ${h12}:${m} ${ampm}` : `${datePart}, ${h12}:${m} ${ampm}`,
  };
}

// Build a clean dial-badge view model for Reset Credits (e.g. OpenAI Codex
// "Full reset" grants or Claude manual reset slots). Never mounts when 0.
export function resetCreditsBadgeModel(bucket, nowMs = Date.now()) {
  if (!bucket || bucket.remaining == null) return null;
  const countNum = Number(bucket.remaining);
  if (!isFinite(countNum) || countNum <= 0) return null;

  const rawCredits = Array.isArray(bucket.raw?.credits) ? bucket.raw.credits : null;
  let items = [];
  if (rawCredits && rawCredits.length > 0) {
    items = rawCredits
      .map((c, idx) => {
        const expIso = c?.expiresAt ?? c?.expires_at ?? c?.reset_at ?? null;
        const expMs = expIso ? Date.parse(expIso) : NaN;
        if (Number.isFinite(expMs) && expMs <= nowMs) return null;
        const secondsLeft = Number.isFinite(expMs) ? Math.round((expMs - nowMs) / 1000) : null;
        const fmt = Number.isFinite(expMs) ? formatResetExpiry(expMs, nowMs) : { expiryText: null, fullExpiryText: "No expiry" };
        return {
          id: c?.id || `reset-${idx}`,
          title: c?.title || "Reset",
          expiresAt: expIso,
          expMs: Number.isFinite(expMs) ? expMs : Infinity,
          secondsLeft,
          urgent: secondsLeft != null && secondsLeft <= 86400,
          expiryText: fmt.expiryText,
          fullExpiryText: fmt.fullExpiryText,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.expMs - b.expMs)
      .map(({ expMs, ...rest }) => rest);
    if (!items.length) return null;
  } else {
    const expMs = bucket.reset_at ? Date.parse(bucket.reset_at) : NaN;
    if (Number.isFinite(expMs) && expMs <= nowMs) return null;
    const secondsLeft = Number.isFinite(expMs) ? Math.round((expMs - nowMs) / 1000) : null;
    const fmt = Number.isFinite(expMs) ? formatResetExpiry(expMs, nowMs) : { expiryText: null, fullExpiryText: "No expiry" };
    items = [{
      id: "reset-0",
      title: "Reset",
      expiresAt: bucket.reset_at ?? null,
      secondsLeft,
      urgent: secondsLeft != null && secondsLeft <= 86400,
      expiryText: fmt.expiryText,
      fullExpiryText: fmt.fullExpiryText,
    }];
  }

  const count = rawCredits ? items.length : Math.round(countNum);
  const first = items[0];
  return {
    count,
    nextExpiresAt: first?.expiresAt ?? bucket.reset_at ?? null,
    secondsLeft: first?.secondsLeft ?? null,
    urgent: items.some((it) => it.urgent),
    shortText: `${count} ${count === 1 ? "reset" : "resets"}`,
    expiryText: first?.expiryText ?? null,
    items,
  };
}

// Compact badge for live dial-attached balance pools (Codex 52,820 credits,
// Claude $88.87 harbor_lantern extra allowance).
export function dialCreditChipModel(bucket, nowMs = Date.now()) {
  if (!bucket || bucket.remaining == null) return null;
  const n = Number(bucket.remaining);
  if (!isFinite(n)) return null;
  const numberText = bucket.unit === "usd"
    ? `$${n.toFixed(2).replace(/\.00$/, "")}`
    : Math.round(n).toLocaleString("en-US");
  const amountText = bucket.unit === "usd" ? numberText : `${numberText} cr`;
  const expMs = bucket.reset_at ? Date.parse(bucket.reset_at) : NaN;
  const secondsLeft = Number.isFinite(expMs) ? Math.max(0, Math.round((expMs - nowMs) / 1000)) : null;
  return {
    label: bucket.label || "credits",
    numberText,
    amountText,
    secondsLeft,
    urgent: secondsLeft != null && secondsLeft > 0 && secondsLeft <= 86400,
  };
}

// ---- 4. printing a balance ----
// The rail formatted every balance as a bare rounded integer, which was fine
// while `credits` only ever held credit pools. TT-072 makes it the total
// remainder, so Claude Code's usd wallet now reaches it: 39.42 rendered as "39",
// silently losing 42 cents and, worse, the currency.
export function formatBalance(value, unit) {
  if (value == null) return "—";
  const n = +value;
  if (!isFinite(n)) return "—";
  if (unit === "usd") return `$${n.toFixed(2).replace(/\.00$/, "")}`;
  return `${Number.isInteger(n) ? n : Math.round(n)}`;
}

// The unit is already spoken by the "$" for money, so repeating it would read
// as "$39.42 usd". Everything else names itself.
export function balanceUnitLabel(unit) {
  return !unit || unit === "usd" ? null : unit;
}

// ---- 6. gauge bands ----
// The TT-072 seam, made testable. ultraLayoutModel marks every bucket that
// gaugeBuckets() claims as drawn and removes it from the credit rail; UltraGauge
// used to draw rings only for the three NAMED windows (five/week/weekFable).
// A credits or usd bucket promoted by the widened gaugeCapable therefore
// rendered an empty 440px dial while its number was deleted from the rail the
// model had already given it up from — present on neither surface, which is
// strictly worse than before the widening. The old test could not catch it
// because it measured gaugeBuckets() rather than what renders; these functions
// exist so the renderer's own input can be asserted directly.
export function gaugeBandModels(g, ringModel = windowRingModel) {
  if (!g) return [];
  // When a tool's weekly window has a fresh live `measured` reading (e.g.
  // Claude Ultra via claude get_usage, where no 5-hour cap is reported), drop
  // a dead expired `reconstructed` 5-hour ghost ring so Ultra does not wrap
  // live rings in a stale days-old estimate.
  const dropFive = hidesStaleFive(g, ringModel);
  return gaugeBuckets(g)
    .map((bucket) => ({ bucket, model: ringModel(bucket) }))
    .filter((b) => {
      if (!b.model) return false;
      if (dropFive && b.bucket === g.five) return false;
      return true;
    })
    .map((b) => ({ ...b,
      name: b.bucket === g.five ? "5-hour" : b.bucket === g.week ? "week"
          : b.bucket === g.weekFable ? "fable" : (b.bucket.label || ""),
      segments: b.bucket === g.five ? 5 : 7 }));
}

// Band radii, measured edge to edge rather than centre to centre — the only
// spacing the eye actually reads. The innermost edge stays at 18.5 so the centre
// hole stays 163px and the 110px provider mark clears it; the outermost stays at
// 49.5 so the dial keeps its footprint. Three bands of 6 with two gaps of 6.5 is
// the hand-tuned case and this reproduces it exactly (46.5 / 34 / 21.5), as well
// as the two-band one (46.5 / 34). A fourth band shrinks the set to fit rather
// than overflowing the hole.
export const BAND_OUTER = 49.5, BAND_SPAN = 31, BAND_GAP_RATIO = 6.5 / 6;
export function bandGeometry(n) {
  if (!(n > 0)) return [];
  const stroke = Math.min(6, BAND_SPAN / (n + BAND_GAP_RATIO * (n - 1)));
  const pitch = stroke * (1 + BAND_GAP_RATIO);
  // Rounded to 3dp: at viewBox 100 rendered to 440px one unit is 4.4px, so
  // 0.001 is 0.0044px — invisible, and it keeps float noise (21.500000000000004)
  // out of the DOM and out of the geometry assertions.
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return Array.from({ length: n }, (_, k) => ({ r: r3(BAND_OUTER - stroke / 2 - k * pitch), stroke: r3(stroke) }));
}

// A label sits ~6.5 outside its own ring. The innermost of three has no room
// above it, so it sits inside instead — the owner's call, kept verbatim.
export const BAND_LABEL_R = [53, 40, 16];
export const bandLabelRadius = (k, n, r) =>
  (n <= 3 ? BAND_LABEL_R[k] : (k === n - 1 ? r - 5.5 : r + 6.5));

// cardVerdict's own precedence (derive.js, cardVerdict), applied to whatever
// bands a dial actually has rather than to five/week alone. Over pace ranks
// ahead of use-it-or-lose-it, as it does there: a dial about to hit a wall
// should not tell you to burn more. ultra-view.test.mjs pins the two together. cardVerdict returns null for
// a tool whose only bucket is credits or usd, and the old code fell through to
// STATE_META.ready — a green ON PACE on a dial whose own pace said the opposite.
export const BAND_ORDER = ["depleted", "danger", "wasting", "behind", "healthy"];
export function worstBandVerdict(bands) {
  let best = null;
  for (const b of bands || []) {
    const s = b.model?.ps?.state ?? b.model?.pace?.state;
    const i = s ? BAND_ORDER.indexOf(s) : -1;
    if (i < 0) continue;
    if (best == null || i < best.i) best = { i, state: s };
  }
  return best ? { state: best.state } : null;
}

// What the dial's chip actually says, for a given verdict. null is not "on
// pace" — no reading at all has no STATE_META entry, and the glyph falls
// through to ultraStatusGlyph's own circle.
export const bandBadgeLabel = (verdict) =>
  (verdict && STATE_META[verdict.state]) ? STATE_META[verdict.state].label : null;

// ---- 7. in-place Ultra layout editing (pure state transitions) ----
// Direct-manipulation replacement for the old Settings Stage/Rail table:
// drag-reorder within Stage or Rail, flip dual-capable pools between Stage and
// Rail, hide any active tool, or show a hidden active tool back onto Ultra.
export function ultraEditReorder(draft, surface, fromTool, toTool) {
  if (!draft || (surface !== "stage" && surface !== "rail")) return draft;
  const list = [...(draft[surface] || [])];
  const fromIdx = list.indexOf(fromTool);
  const toIdx = list.indexOf(toTool);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return draft;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  return { ...draft, [surface]: list };
}

export function ultraEditHide(draft, tool) {
  if (!draft || !tool) return draft;
  return {
    stage: (draft.stage || []).filter((t) => t !== tool),
    rail: (draft.rail || []).filter((t) => t !== tool),
  };
}

export function ultraEditShow(draft, tool, opt = {}) {
  if (!draft || !tool) return draft;
  const target = opt.canStage ? "stage" : opt.canRail ? "rail" : null;
  if (!target) return draft;
  const next = ultraEditHide(draft, tool);
  next[target] = [...next[target], tool];
  return next;
}

export function ultraEditFlip(draft, tool, opt = {}) {
  if (!draft || !tool) return draft;
  const onStage = (draft.stage || []).includes(tool);
  const onRail = (draft.rail || []).includes(tool);
  if (onStage && opt.canRail) {
    const next = ultraEditHide(draft, tool);
    next.rail = [...next.rail, tool];
    return next;
  }
  if (onRail && opt.canStage) {
    const next = ultraEditHide(draft, tool);
    next.stage = [...next.stage, tool];
    return next;
  }
  return draft;
}

export function ultraEditToEntries(draft, tools = [], displayName = displayToolName) {
  const entries = [];
  for (const surface of ["stage", "rail"]) {
    (draft?.[surface] || []).forEach((name, position) => {
      for (const t of tools || []) {
        if (displayName(t.name) === name) entries.push({ tool_id: t.id, surface, position });
      }
    });
  }
  return entries;
}
