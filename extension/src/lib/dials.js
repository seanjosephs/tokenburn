// Compact per-tool dials for the popup — pure, node --test safe.
// Turns bucket_status rows (from Tokenburn's store) into what the popup
// paints: each tool's 5-hour and weekly headroom colored by the canonical
// 4-state pace model (on pace, burn, over pace, use it or lose it).

// Legacy headroom color bands kept exported for compatibility.
const BANDS = [
  { min: 60, color: '#7FBF6A' }, // ready — green
  { min: 30, color: '#E4C15A' }, // usable — yellow
  { min: 10, color: '#FF6A00' }, // conserve — orange (brand ignite)
];
const RED = '#E05252';   // critical — near the wall
const GREY = '#6B7280';  // stale / no reading

export const PACE_COLORS = {
  on_pace: '#22C55E',          // green
  burn: '#00E5FF',             // cyan/blue
  over_pace: '#C084FC',        // purple
  use_it_or_lose_it: '#FC8000',// orange
  empty: '#EF4444',            // red (0% left)
  stale: '#6B7280',            // grey (stale or unknown)
};

const displayTool = (tool) => (tool === 'Codex' || tool === 'Codex CLI') ? 'ChatGPT' : tool;

export function bandColor(pct) {
  if (pct == null) return GREY;
  for (const b of BANDS) if (pct >= b.min) return b.color;
  return RED;
}

// Percent of a bucket still LEFT (null when unknowable).
export function headroom(b) {
  if (!b) return null;
  if (b.used_percent != null) return Math.max(0, Math.min(100, 100 - b.used_percent));
  if (b.remaining != null && b.allotment) return Math.max(0, Math.min(100, (b.remaining / b.allotment) * 100));
  return null;
}

// PUSH: a sprint window (~5h) with real headroom you can't burn before it
// resets. Ported from dashboard derive.pushIt. Same guards: never on stale,
// never on a reconstructed guess, never on a long/weekly window.
export function pushWindow(b) {
  if (!b || b.is_stale) return false;
  if (b.confidence === 'reconstructed') return false;
  if (b.reset_kind === 'none') return false;
  const hr = headroom(b);
  if (hr == null || b.pct_window_elapsed == null || b.seconds_left == null) return false;
  const tlf = 1 - b.pct_window_elapsed / 100;
  const totalSec = tlf > 0 ? b.seconds_left / tlf : null;
  if (totalSec == null || totalSec > 6.5 * 3600) return false;
  if (hr < 60) return false;
  if (tlf <= 0.05 || tlf >= 0.95) return false;
  return hr / 100 > tlf;
}

// BURN: 20+ percentage points behind even pace on any active resetting window
// (matches dashboard derive.paceState 'behind' = cyan/blue lightning bolt).
export function burnWindow(b) {
  if (!b || b.is_stale) return false;
  if (b.reset_kind === 'none') return false;
  const hr = headroom(b);
  if (hr == null || hr <= 0 || b.pct_window_elapsed == null) return false;
  const elapsed = Math.max(0, Math.min(100, Number(b.pct_window_elapsed)));
  const used = Math.max(0, Math.min(100, 100 - hr));
  return Math.round(used - elapsed) <= -20;
}

// Canonical 4-state pace verdict matching dashboard/src/derive.js paceState()
// plus pushWindow() sprint urgency mapped to use_it_or_lose_it.
export function windowPace(b) {
  if (!b) return { state: null, color: PACE_COLORS.stale };
  if (b.is_stale) return { state: 'stale', color: PACE_COLORS.stale };
  const hr = headroom(b);
  if (hr == null) return { state: null, color: PACE_COLORS.stale };
  if (hr <= 0) return { state: 'empty', color: PACE_COLORS.empty };
  if (b.pct_window_elapsed == null || b.reset_kind === 'none') {
    return { state: 'on_pace', color: PACE_COLORS.on_pace };
  }
  const elapsed = Math.max(0, Math.min(100, Number(b.pct_window_elapsed)));
  const used = Math.max(0, Math.min(100, 100 - hr));
  const delta = Math.round(used - elapsed);
  if ((elapsed >= 75 && hr > 50) || pushWindow(b)) {
    return { state: 'use_it_or_lose_it', color: PACE_COLORS.use_it_or_lose_it };
  }
  if (delta <= -20) return { state: 'burn', color: PACE_COLORS.burn };
  if (delta >= 20) return { state: 'over_pace', color: PACE_COLORS.over_pace };
  return { state: 'on_pace', color: PACE_COLORS.on_pace };
}

function cell(b) {
  if (!b) return null;
  const hr = headroom(b);
  const wp = windowPace(b);
  return {
    label: b.label,
    pct: hr == null ? null : Math.round(hr),
    state: wp.state,
    color: wp.color,
    stale: !!b.is_stale,
    push: wp.state === 'use_it_or_lose_it',
    burn: wp.state === 'burn',
    overPace: wp.state === 'over_pace',
  };
}

// bucket_status rows -> one entry per tool: its 5-hour + weekly cells (color +
// push), or a prepaid credits cell for pools. Sorted most-constrained-first so
// the tool you most need to watch sits on top.
export function toolDials(rows) {
  const byTool = new Map();
  for (const r of rows || []) {
    if (!r || !r.tool_name || r.is_active === false) continue;
    const tool = displayTool(r.tool_name);
    if (!byTool.has(tool)) byTool.set(tool, []);
    byTool.get(tool).push({ ...r, tool_name: tool });
  }
  const pick = (bs, re) => bs.find((b) => re.test((b.label || '').toLowerCase()));
  const isBalancePool = (b) =>
    (b.unit === 'credits' || b.unit === 'usd' || b.unit === 'tokens' || b.reset_kind === 'none')
    && !/reset credits/i.test(b.label || '');
  const out = [];
  for (const [tool, bs] of byTool) {
    const five = cell(pick(bs, /5-hour|current session/));
    const weekCandidates = bs.filter((b) => /week/.test((b.label || '').toLowerCase()));
    const weeklyBucket =
      weekCandidates.find((b) => !/fable/i.test(b.label || '') && headroom(b) != null)
      || weekCandidates.find((b) => headroom(b) != null)
      || weekCandidates.find((b) => !/fable/i.test(b.label || ''))
      || weekCandidates[0]
      || null;
    const weekly = cell(weeklyBucket);
    const balancePools = bs.filter(isBalancePool);
    const prepaidBucket = balancePools.find((b) => b.remaining != null) || balancePools[0] || null;
    const prepaid = prepaidBucket
      ? { remaining: prepaidBucket.remaining, unit: prepaidBucket.unit, stale: !!prepaidBucket.is_stale }
      : null;
    const worst = [five, weekly].filter((c) => c && c.pct != null).map((c) => c.pct).sort((a, b) => a - b)[0];
    out.push({ tool, provider: bs[0]?.provider ?? null, plan: bs[0]?.plan ?? null, five, weekly, prepaid, worst: worst ?? 999 });
  }
  return out.sort((a, b) => a.worst - b.worst || String(a.tool).localeCompare(String(b.tool)));
}
