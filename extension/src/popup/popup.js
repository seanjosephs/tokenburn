// Tokenburn — popup: compact per-tool dials, colored by headroom, with a push
// bolt. Reads the live bucket_status from Tokenburn's store (via the
// service worker) so it shows the same numbers as the dashboard, and refreshes
// on demand. Owner's spec: icon · 5-hour % · weekly %, percent IS the color,
// ⚡ = push.
import { toolDials } from '../lib/dials.js';
import { timeAgo, fmtBalance } from '../lib/format.js';
import { REFRESH_CHOICES, originPattern, describeProposal, describeRun } from '../lib/capture.js';

const $ = (id) => document.getElementById(id);

// Brand marks vendored in ./icons; monogram fallback keeps unknown tools legible.
const ICON = {
  'Claude Code': 'claude-color.svg',
  'Claude Enterprise': 'claude-enterprise-color.svg',
  'Codex': 'openai-color.svg', 'Codex CLI': 'openai-color.svg',
  'ChatGPT': 'openai-color.svg',
  'Gemini': 'gemini-color.svg', 'Gemini App': 'gemini-color.svg',
  'Antigravity': 'antigravity-color.svg',
  'Google Flow': 'flow-new-color.png',
  'HeyGen': 'heygen-color.svg',
  'DeepSeek API': 'deepseek-color.svg',
  'GitHub Copilot': 'copilot-white.svg',
  'Mistral': 'mistral-color.svg',
  'Runway': 'runway-color.png',
  'Grok / xAI API': 'grok-new-color.png',
  'Kling (via fal.ai)': 'kling-new-color.png',
  'Agent Opus': 'opus-new-color.png',
  'Cursor': 'cursor-white.svg',
  'Perplexity API': 'perplexity-color.svg',
  'Midjourney': 'midjourney-new-color.png',
  'Suno': 'suno-color.svg',
  'ElevenLabs': 'elevenlabs-color.svg',
  'Supabase': 'supabase-color.svg',
  'Cloudflare': 'cloudflare-color.svg',
  'Replit': 'replit-color.svg',
  'Windsurf': 'windsurf-color.svg',
  'v0': 'v0-color.svg',
  'Descript': 'descript-color.svg',
  'Luma Dream Machine': 'luma-color.png',
  'OpusClip': 'opusclip-color.png',
  'Recraft': 'recraft-color.png',
};
const BRAND = {
  'Claude Code': '#D97757', 'Claude Enterprise': '#D97757',
  'Codex': '#10A37F', 'Codex CLI': '#10A37F', 'ChatGPT': '#10A37F',
  'Gemini': '#4285F4', 'Gemini App': '#4285F4', 'Antigravity': '#00E5FF',
  'Google Flow': '#4285F4', 'HeyGen': '#8B7CF6', 'Agent Opus': '#E5484D',
  'DeepSeek API': '#4D6BFE', 'Runway': '#B4B4B4', 'Kling (via fal.ai)': '#FF5C00',
  'Mistral': '#FA5111', 'Grok / xAI API': '#9AA0A6', 'Perplexity API': '#20B8CD',
  'Midjourney': '#FFFFFF', 'GitHub Copilot': '#FFFFFF', 'Cursor': '#FFFFFF',
  'ElevenLabs': '#FFFFFF', 'Suno': '#FFFFFF', 'Luma Dream Machine': '#FFFFFF',
  'Recraft': '#FFFFFF', 'Descript': '#F73B3B', 'OpusClip': '#FFFFFF',
  'Supabase': '#3FCF8E', 'Cloudflare': '#F38020', 'Replit': '#F26207',
  'Windsurf': '#FFFFFF', 'v0': '#FFFFFF',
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
  const bolt = cell.push
    ? '<span class="bolt" title="push it">⚡</span>'
    : cell.burn
      ? '<span class="bolt burn" title="burn it">⚡</span>'
      : '';
  return `<span class="win"><span class="lbl">${label}</span>`
    + `<span class="pct" style="color:${cell.color}">${cell.pct}%${bolt}</span></span>`;
}

function creditsHTML(prepaid) {
  const txt = fmtBalance(prepaid?.remaining, prepaid?.unit || 'cr');
  return `<span class="win"><span class="lbl">balance</span><span class="pct" style="color:${prepaid?.stale ? '#6B7280' : '#7FBF6A'}">${esc(txt)}</span></span>`;
}

function rowHTML(d) {
  const cells = [];
  if (d.five && d.five.pct != null) cells.push(winHTML('5-hour', d.five));
  if (d.weekly && d.weekly.pct != null) cells.push(winHTML('weekly', d.weekly));
  if (!cells.length && d.prepaid && d.prepaid.remaining != null) {
    cells.push(creditsHTML(d.prepaid));
  }
  if (!cells.length) return '';
  const plan = d.plan ? `<span class="plan">${esc(d.plan)}</span>` : '';
  return `<div class="row">${iconHTML(d.tool)}<span class="name">${esc(d.tool)}${plan}</span><span class="metrics">${cells.join('')}</span></div>`;
}

async function render() {
  const [status, dials] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'tokentool:get-status' }).catch(() => null),
    chrome.runtime.sendMessage({ type: 'tokentool:dials' }).catch(() => null),
  ]);

  const st = $('state');
  const state = status?.status?.state ?? (dials?.notConnected ? 'not_configured' : 'error');
  st.textContent = { ok: 'synced', not_configured: 'set up', error: 'error' }[state] ?? '…';
  st.className = state === 'ok' ? 'ok' : 'bad';
  $('msg').textContent = state === 'ok'
    ? (status?.status?.at ? `synced ${timeAgo(status.status.at)}` : '')
    : (status?.status?.message ?? dials?.error ?? '');

  const box = $('dials');
  const rows = toolDials(dials?.rows || []);
  if (!rows.length) {
    box.innerHTML = state === 'ok'
      ? `<div class="empty">No dials yet. Add the tools you pay for in Tokenburn, under Settings.</div>`
      : `<div class="empty">${esc(status?.status?.message || 'Open options to connect to Tokenburn.')}</div>`;
    return;
  }
  const html = rows.map(rowHTML).filter(Boolean).join('');
  if (!html) {
    box.innerHTML = `<div class="empty">No active readings yet.</div>`;
    return;
  }
  box.innerHTML = html;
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

// --- Capture this page ---
// Opening this popup grants the extension the open tab (activeTab), so the
// button reads that page and nothing else. Nothing is stored until Save.

let lastRead = null;

function setNote(text) { $('captureNote').textContent = text; }

async function capture() {
  const btn = $('captureBtn');
  btn.disabled = true;
  $('capturePanel').hidden = false;
  $('capturePick').hidden = true;
  $('captureFound').innerHTML = '';
  $('captureHost').textContent = '';
  setNote('Reading this page…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('There is no page open to read.');
    const r = await chrome.runtime.sendMessage({ type: 'tokentool:capture-read', tabId: tab.id });
    if (!r?.ok) {
      setNote(r?.notConnected ? 'Connect to Tokenburn first, under options.' : (r?.error || 'This page cannot be read.'));
      return;
    }
    lastRead = r;
    $('captureHost').textContent = r.host;
    if (r.status === 'signed_out') {
      setNote('This page looks signed out. Sign in, then capture again. Nothing was saved.');
      return;
    }
    if (r.status === 'nothing_found') {
      setNote('Nothing here looks like usage. Try the page that shows your credits, limits or plan.');
      return;
    }
    $('captureFound').innerHTML = r.proposals
      .map((p) => `<span class="k">${esc(p.label)}</span><span class="v">${esc(describeProposal(p))}</span>`).join('');
    const tools = r.tools || [];
    if (!tools.length) {
      setNote('Add this tool in Tokenburn under Settings first, then capture again.');
      return;
    }
    $('captureTool').innerHTML = (r.suggested ? '' : '<option value="">Which tool is this?</option>')
      + tools.map((t) => `<option value="${esc(t.id)}"${t.id === r.suggested ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
    $('capturePick').hidden = false;
    setNote('Pick the tool, then Save. Saving keeps the page on manual refresh.');
  } catch (e) {
    setNote(e.message);
  } finally {
    btn.disabled = false;
  }
}

async function saveCapture() {
  const toolId = $('captureTool').value;
  if (!toolId) { setNote('Pick the tool this page belongs to.'); return; }
  $('captureSave').disabled = true;
  try {
    const r = await chrome.runtime.sendMessage({ type: 'tokentool:capture-save', toolId, url: lastRead.url, read: lastRead });
    if (!r?.ok) throw new Error(r?.error || 'Not saved.');
    $('capturePick').hidden = true;
    setNote(r.wrote
      ? `Saved. ${r.wrote} tracked number${r.wrote === 1 ? '' : 's'} updated.`
      : `Saved. ${r.found} number${r.found === 1 ? '' : 's'} found. Track the ones you want in Tokenburn, under Also reported for this tool.`);
    renderRecipes();
  } catch (e) {
    setNote(e.message);
  } finally {
    $('captureSave').disabled = false;
  }
}

function timerSelect(r) {
  const opts = [['', 'manual'], ...REFRESH_CHOICES.map((m) => [String(m), m < 60 ? `every ${m}m` : `every ${m / 60}h`])];
  const cur = r.refresh_minutes == null ? '' : String(r.refresh_minutes);
  return `<select data-recipe="${esc(r.id)}" data-url="${esc(r.url)}" aria-label="How often to read this page">`
    + opts.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('') + '</select>';
}

async function renderRecipes() {
  const r = await chrome.runtime.sendMessage({ type: 'tokentool:recipes' }).catch(() => null);
  const list = r?.recipes || [];
  $('recipesBox').hidden = !list.length;
  if (!list.length) return;
  const now = Date.now();
  $('recipes').innerHTML = list.map((x) => {
    const run = describeRun(x, now);
    const warn = x.last_status === 'signed_out' ? ' class="warn"' : '';
    return `<div class="recipe"><span class="who">${esc(x.toolName || x.host)}<small${warn}>${esc(x.host)} · ${esc(run)}</small></span>`
      + `${timerSelect(x)}<button class="forget" data-forget="${esc(x.id)}" title="Stop reading this page">forget</button></div>`;
  }).join('');
}

async function changeTimer(sel) {
  const minutes = sel.value ? Number(sel.value) : null;
  const recipeId = sel.dataset.recipe;
  if (minutes != null) {
    const origin = originPattern(sel.dataset.url);
    // Leave a note with the worker first: Chrome's prompt can close this popup,
    // and the worker starts the timer when the site is allowed.
    const first = chrome.runtime.sendMessage({ type: 'tokentool:recipe-refresh', recipeId, minutes });
    const allowed = origin ? await chrome.permissions.request({ origins: [origin] }).catch(() => false) : false;
    await first.catch(() => {});
    if (!allowed) { sel.value = ''; return; }
  }
  const r = await chrome.runtime.sendMessage({ type: 'tokentool:recipe-refresh', recipeId, minutes }).catch((e) => ({ ok: false, error: e.message }));
  if (!r?.ok) { sel.value = ''; $('msg').textContent = r?.error || ''; }
  renderRecipes();
}

$('captureBtn').addEventListener('click', capture);
$('captureSave').addEventListener('click', saveCapture);
$('recipes').addEventListener('change', (e) => { if (e.target.matches('select[data-recipe]')) changeTimer(e.target); });
$('recipes').addEventListener('click', async (e) => {
  const id = e.target?.dataset?.forget;
  if (!id) return;
  await chrome.runtime.sendMessage({ type: 'tokentool:recipe-forget', recipeId: id }).catch(() => {});
  renderRecipes();
});
renderRecipes();
