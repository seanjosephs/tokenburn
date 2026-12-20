// Tokenburn — options page. Talks only to the service worker and paints what
// lib/options-view.js decides.
import { connectionView, readerRows, recipeRows, wakeSummary } from '../lib/options-view.js';

const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function renderStatus(s) {
  const v = connectionView(s);
  $('status').className = `state ${v.tone}`;
  $('statusTitle').textContent = v.title;
  $('statusDetail').textContent = v.detail;
  $('uselocal').hidden = v.connected;
  $('permissionNote').hidden = v.connected;
  $('disconnectRow').hidden = !v.connected;
}

function renderReaders(s) {
  const ul = $('readers');
  ul.innerHTML = '';
  for (const r of readerRows(s.lastSeen, Date.now(), { activeSlugs: s.activeSlugs })) {
    const li = document.createElement('li');
    li.className = r.state;
    const name = document.createElement('span'); name.className = 'name'; name.textContent = r.name;
    const reading = document.createElement('span'); reading.className = 'reading'; reading.textContent = r.text;
    const page = document.createElement('a'); page.className = 'page mono';
    page.href = r.url; page.target = '_blank'; page.rel = 'noreferrer'; page.textContent = r.page;
    li.append(name, reading, page);
    ul.append(li);
  }
}

function renderRecipes(s) {
  const ul = $('recipes');
  const empty = $('recipesEmpty');
  const rows = recipeRows(s.recipes);
  ul.innerHTML = '';
  ul.hidden = rows.length === 0;
  empty.hidden = rows.length > 0;
  for (const r of rows) {
    const li = document.createElement('li');
    li.className = 'ok';
    const name = document.createElement('span'); name.className = 'name'; name.textContent = r.toolName;
    const reading = document.createElement('span'); reading.className = 'reading'; reading.textContent = `${r.scheduleText} · ${r.statusText}`;
    const page = document.createElement('a'); page.className = 'page mono';
    page.href = r.url; page.target = '_blank'; page.rel = 'noreferrer'; page.textContent = r.host || r.url;
    li.append(name, reading, page);
    ul.append(li);
  }
}

function renderWake(s) {
  const v = wakeSummary(s.scheduledWakeLog, Boolean(s.scheduledWakeEnabled));
  $('wakeSummary').textContent = v.text;
}

async function refresh() {
  const s = await send({ type: 'tokentool:get-status' });
  if (!s?.ok) return;
  $('wakeToggle').checked = Boolean(s.scheduledWakeEnabled);
  renderStatus(s);
  renderReaders(s);
  renderRecipes(s);
  renderWake(s);
}

// Tokenburn on this Mac is the only place readings go. One process on loopback
// serves the API, the dashboard and the database itself, with no account and
// no key — so there is a button, and nothing to fill in.
$('uselocal').addEventListener('click', async () => {
  $('localError').textContent = '';
  $('uselocal').disabled = true;
  try {
    const url = 'http://127.0.0.1:6601';
    // 127.0.0.1 is in optional_host_permissions; Chrome still needs the grant.
    const granted = await chrome.permissions.request({ origins: [`${url}/*`] });
    if (!granted) throw new Error('Chrome did not grant the permission, so the extension cannot reach Tokenburn. Press Connect again and choose Allow.');
    const res = await send({ type: 'tokentool:connect', url });
    if (!res?.ok) throw new Error(res?.error || 'Could not reach Tokenburn on this Mac.');
    if (res.buckets === 0) $('localError').textContent = 'Connected. No tools are tracked yet, so there is nowhere to save a reading. Open Tokenburn, go to Settings, and add the tools you pay for.';
  } catch (err) {
    $('localError').textContent = /Failed to fetch|NetworkError/i.test(err.message)
      ? 'Tokenburn is not running. Open Tokenburn.app, then press Connect again.'
      : err.message;
  } finally {
    $('uselocal').disabled = false;
    refresh();
  }
});

$('disconnect').addEventListener('click', async () => {
  await send({ type: 'tokentool:disconnect' });
  refresh();
});

$('wakeToggle').addEventListener('change', async (e) => {
  await send({ type: 'tokentool:set-scheduled-wake', enabled: e.target.checked });
  refresh();
});

refresh();
setInterval(refresh, 5000);
