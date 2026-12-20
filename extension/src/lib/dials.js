// Compact per-tool dials for the popup — pure, node --test safe.
// Turns bucket_status rows (from Tokenburn's store) into what the popup
// paints: each tool's 5-hour and weekly headroom, color-banded, with a push
// (⚡) flag. Owner's spec: "have the percentage be a color — green means a lot
// left — and a lightning bolt next to it means push." Mirrors the dashboard's
// headroom/pushIt so all three surfaces agree.

// Green = lots left, down through yellow/orange to red near the limit.
const BANDS = [
  { min: 60, color: '#7FBF6A' }, // ready — green
  { min: 30, color: '#E4C15A' }, // usable — yellow
  { min: 10, color: '#FF6A00' }, // conserve — orange (brand ignite)
];
const RED = '#E05252';   // critical — near the wall
const GREY = '#6B7280';  // stale / no reading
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

function cell(b) {
  if (!b) return null;
  const hr = headroom(b);
  const push = pushWindow(b);
  const burn = !push && burnWindow(b);
  return {
    label: b.label,
    pct: hr == null ? null : Math.round(hr),
    color: bandColor(b.is_stale ? null : hr),
    stale: !!b.is_stale,
    push,
    burn,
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
    const weekly = cell(pick(bs, /week/));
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
