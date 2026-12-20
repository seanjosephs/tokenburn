// Display formatting shared by popup + options. Pure, node --test safe.

// Always frame as what's LEFT to use, never what's consumed — the product rule.
// "84% left" (from 16% utilization) / "850 left" / "1240 used" (last-resort).
export function fmtReading(r) {
  if (r == null) return '—';
  if (r.used_percent != null) {
    const left = Math.max(0, Math.min(100, Math.round(100 - r.used_percent)));
    return `${left}% left`;
  }
  if (r.remaining_amount != null) return `${r.remaining_amount} left`;
  if (r.used_amount != null) return `${r.used_amount} used`;
  return '—';
}

// "just now" / "2m ago" / "3h ago" / "5d ago".
export function timeAgo(thenMs, nowMs = Date.now()) {
  if (thenMs == null || !Number.isFinite(thenMs)) return 'never';
  const s = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Clean balance string for the popup: drops trailing SQL decimals and formats
// whole credit counts with commas while keeping USD cents when non-zero.
export function fmtBalance(value, unit = 'cr') {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (unit === 'usd') return `$${n.toFixed(2).replace(/\.00$/, '')}`;
  return `${Math.round(n).toLocaleString('en-US')} ${unit || 'cr'}`;
}

// "resets in 2h 14m" from an ISO timestamp; null when past/absent.
export function resetsIn(resetsAtIso, nowMs = Date.now()) {
  if (!resetsAtIso) return null;
  const ms = new Date(resetsAtIso).getTime() - nowMs;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `resets in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `resets in ${h}h ${m % 60}m`;
  return `resets in ${Math.floor(h / 24)}d`;
}
