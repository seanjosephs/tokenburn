// Tokenburn — popup: compact per-tool dials, colored by headroom, with a push
// bolt. Reads the live bucket_status from the user's own Supabase (via the
// service worker) so it shows the same numbers as the dashboard, and refreshes
// on demand. Owner's spec: icon · 5-hour % · weekly %, percent IS the color,
// ⚡ = push.
import { toolDials } from '../lib/dials.js';
import { timeAgo } from '../lib/format.js';

const $ = (id) => document.getElementById(id);

// Brand marks vendored in ./icons; monogram fallback keeps unknown tools legible.
const ICON = {
  'Claude Code': 'claude-color.svg',
  'Codex': 'openai-color.svg', 'Codex CLI': 'openai-color.svg',
  'ChatGPT': 'openai-color.svg',
  'Gemini': 'gemini-color.svg', 'Gemini App': 'gemini-color.svg',
  'Google Flow': 'google-color.svg',
};
const BRAND = {
  'Claude Code': '#D97757', 'Codex': '#10A37F', 'Codex CLI': '#10A37F', 'ChatGPT': '#10A37F',
  'Gemini': '#4285F4', 'Gemini App': '#4285F4', 'Google Flow': '#4285F4', 'Agent Opus': '#E5484D',
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mono = (t) => String(t || '?').split(' ')[0].slice(0, 2).toUpperCase();
const displayTool = (tool) => (tool === 'Codex' || tool === 'Codex CLI') ? 'ChatGPT' : tool;

function iconHTML(tool) {
  tool = displayTool(tool);
  const b = BRAND[tool] || '#8A8A84';
  const f = ICON[tool];
  // No inline onerror — MV3's CSP blocks inline handlers; the fallback is wired
  // programmatically in wireIconFallbacks() after each render.
  if (f) return `<span class="icon"><img class="ticon" src="icons/${f}" alt="" data-mono="${esc(mono(tool))}" data-brand="${b}"></span>`;
  return `<span class="icon"><span class="mono" style="color:${b};background:${b}22">${esc(mono(tool))}</span></span>`;
}

// Swap any logo that fails to load for its brand-tinted monogram (CSP-safe).
function wireIconFallbacks(box) {
  for (const img of box.querySelectorAll('img.ticon')) {
    img.addEventListener('error', () => {
      const span = document.createElement('span');
      span.className = 'mono';
      span.textContent = img.dataset.mono;
      span.style.color = img.dataset.brand;
      span.style.background = `${img.dataset.brand}22`;
      img.replaceWith(span);
    }, { once: true });
  }
}

function winHTML(label, cell) {
  if (!cell || cell.pct == null) return `<span class="win"><span class="lbl">${label}</span><span class="pct dash">—</span></span>`;
  return `<span class="win"><span class="lbl">${label}</span>`
    + `<span class="pct" style="color:${cell.color}">${cell.pct}%`
    + `${cell.push ? '<span class="bolt" title="push it">⚡</span>' : ''}</span></span>`;
}

function creditsHTML(prepaid) {
  const v = prepaid?.remaining;
  const txt = v == null ? '—' : `${Number.isInteger(+v) ? v : Math.round(+v)} ${prepaid.unit || 'cr'}`;
  return `<span class="win"><span class="lbl">balance</span><span class="pct" style="color:${prepaid?.stale ? '#6B7280' : '#7FBF6A'}">${esc(txt)}</span></span>`;
}

function rowHTML(d) {
  const right = d.prepaid && !d.five && !d.weekly
    ? `${creditsHTML(d.prepaid)}<span class="win"></span>`
    : `${winHTML('5-hour', d.five)}${winHTML('weekly', d.weekly)}`;
  const plan = d.plan ? `<span class="plan">${esc(d.plan)}</span>` : '';
  return `<div class="row">${iconHTML(d.tool)}<span class="name">${esc(d.tool)}${plan}</span>${right}</div>`;
}

async function render() {
  const [status, dials] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'tokentool:get-status' }).catch(() => null),
    chrome.runtime.sendMessage({ type: 'tokentool:dials' }).catch(() => null),
  ]);

  const st = $('state');
  const state = status?.status?.state ?? (dials?.signedOut ? 'signed_out' : 'error');
  st.textContent = { ok: 'synced', signed_out: 'sign in', not_configured: 'set up', error: 'error' }[state] ?? '…';
  st.className = state === 'ok' ? 'ok' : 'bad';
  $('msg').textContent = state === 'ok'
    ? (status?.status?.at ? `synced ${timeAgo(status.status.at)}` : '')
    : (status?.status?.message ?? dials?.error ?? '');

  const box = $('dials');
  const rows = toolDials(dials?.rows || []);
  if (!rows.length) {
    box.innerHTML = state === 'ok'
      ? `<div class="empty">No dials yet. Add tools with the helper<br>(<code>--instantiate</code>) or visit claude.ai / gemini usage.</div>`
      : `<div class="empty">${esc(status?.status?.message || 'Open options to connect to Tokenburn.')}</div>`;
    return;
  }
  box.innerHTML = rows.map(rowHTML).join('');
  wireIconFallbacks(box);
}

async function refresh() {
  const btn = $('refresh');
  btn.classList.add('spin');
  // The "faster if I want" manual force: fire an on-demand wake (Claude usage
  // panel + Gemini usage, background tabs that auto-close — no clutter), then
  // re-read. Fire-and-forget; the scraped readings land async and the 5s
  // auto-refresh below picks them up.
  chrome.runtime.sendMessage({ type: 'tokentool:wake-now' }).catch(() => {});
  await render().catch(() => {});
  setTimeout(() => btn.classList.remove('spin'), 600);
}

$('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('refresh').addEventListener('click', refresh);
render();
setInterval(render, 5000);
