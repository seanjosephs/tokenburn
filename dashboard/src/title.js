// Menu-bar tray-title grammar for the desktop app. Pure — no DOM, no framework,
// no import from derive (takes derive's rollups as input) — node --test safe.
//
// The tray shows availability at a glance next to the clock. Default "icons"
// mode: a 2-char tool code + an availability emoji per fresh work tool, most
// constrained first. Menu-bar space is scarce, so long titles degrade
// gracefully and non-work pools (wallet/limited/stale) are dropped — their
// detail lives in the click-through popover.

const CODES = {
  'Claude Code': 'CC', 'Codex': 'GP', 'Google Flow': 'FL',
  'Gemini': 'GM', 'ChatGPT': 'GP', 'Agent Opus': 'AO',
  'Codex CLI': 'GP', 'Gemini App': 'GM', // pre-migration-12 names
  'DeepSeek API': 'DS', 'HeyGen': 'HG', 'Mistral': 'MI',
  'Runway': 'RW', 'Grok / xAI API': 'GR', 'Kling (via fal.ai)': 'KL',
  'Cursor': 'CU', 'Perplexity API': 'PX', 'GitHub Copilot': 'GH'
};

// availability by status (only the "can I work?" statuses appear in the bar)
const EMOJI = { ready: '🟢', usable: '🟡', conserve: '🟠', critical: '🔴' };
const WORK_RANK = { critical: 0, conserve: 1, usable: 2, ready: 3 };
const MAX_LEN = 24; // keep short; crowded/notched menu bars silently drop long items

// 2-char code, deduped against codes already emitted this render.
function codeFor(name, used) {
  let c = CODES[name];
  if (!c) {
    const w = String(name || '?').replace(/[^a-z0-9 ]/gi, '').trim() || '?';
    c = (w.slice(0, 2) || '?').toUpperCase();
  }
  if (!used.has(c)) { used.add(c); return c; }
  // collision: bump the 2nd char through the source name, then A–Z
  const pool = (String(name || '').replace(/[^a-z]/gi, '').toUpperCase() + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  for (const ch of pool.slice(1)) { const alt = c[0] + ch; if (!used.has(alt)) { used.add(alt); return alt; } }
  used.add(c); return c;
}

// Fresh work tools, most-constrained first. rollups come from groupByTool().
function workTools(rollups) {
  return (rollups || [])
    .filter((r) => r && !r.is_stale && WORK_RANK[r.status] != null)
    .map((r) => ({ ...r, tool: r.tool === 'Codex' || r.tool === 'Codex CLI' ? 'ChatGPT' : r.tool }))
    .sort((a, b) => (WORK_RANK[a.status] - WORK_RANK[b.status])
      || ((a.effective ?? 999) - (b.effective ?? 999)));
}

const pctLeft = (r) => (r.effective == null ? null : Math.round(r.effective));

function fmtCountdown(seconds) {
  if (seconds == null || seconds <= 0) return null;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h${String(m % 60).padStart(2, '0')}` : `${Math.floor(h / 24)}d`;
}

/**
 * Build the menu-bar title string (or null to show icon only).
 * @param rollups  output of derive.groupByTool()
 * @param opts.mode  'icons' | 'percent' | 'constrained' | 'icon-only'
 * @param opts.nowMs unused today; reserved so callers can pass a clock
 */
export function trayTitle(rollups, { mode = 'icons' } = {}) {
  if (mode === 'icon-only') return null;
  const work = workTools(rollups);
  if (!work.length) {
    // nothing fresh to report: distinguish "no data yet" from "all stale"
    const anyStale = (rollups || []).some((r) => r && r.is_stale);
    return anyStale ? 'tt stale' : 'tt —';
  }
  const used = new Set();
  const parts = work.map((r) => ({ code: codeFor(r.tool, used), r }));

  if (mode === 'constrained') {
    const { code, r } = parts[0];
    const p = pctLeft(r);
    const cd = fmtCountdown(r.nextReset);
    return [`${code}${p == null ? '' : ' ' + p + '%'}`, cd && `⟳${cd}`].filter(Boolean).join(' ');
  }

  if (mode === 'percent') {
    const seg = parts.map(({ code, r }) => { const p = pctLeft(r); return p == null ? code : `${code} ${p}`; });
    return degrade(seg, (s) => s.join(' · '), (s) => s.map((x) => x.replace(' ', '')).join(' · '), parts);
  }

  // default: icons — code + availability emoji
  const seg = parts.map(({ code, r }) => `${code}${EMOJI[r.status] || ''}`);
  return degrade(seg, (s) => s.join(' '), (s) => s.join(''), parts);
}

// Fit within MAX_LEN: full join -> tight join -> first 3 + "+N" -> constrained.
function degrade(segments, joinFull, joinTight, parts) {
  const full = joinFull(segments);
  if (full.length <= MAX_LEN) return full;
  const tight = joinTight(segments);
  if (tight.length <= MAX_LEN) return tight;
  if (segments.length > 3) {
    const head = joinTight(segments.slice(0, 3));
    return `${head}+${segments.length - 3}`;
  }
  // still too long (3 wide labels): fall back to the single binding constraint
  return trayTitle(parts.map((p) => p.r), { mode: 'constrained' });
}

export { CODES, EMOJI, MAX_LEN };
