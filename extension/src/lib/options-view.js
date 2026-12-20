// What the options page says, as plain data. Pure, node --test safe: the page
// only paints what these return.
import { fmtReading, timeAgo } from './format.js';

// The sites this extension reads, in the order the page lists them. `slug` is
// the lastSeen key prefix (slug::label); `hourly` marks the two the wake visits.
export const READERS = [
  { slug: 'gemini-app',  name: 'Gemini',      page: 'gemini.google.com/usage', url: 'https://gemini.google.com/usage', hourly: true },
  { slug: 'google-flow', name: 'Google Flow', page: 'one.google.com/ai/activity', url: 'https://one.google.com/ai/activity', hourly: true },
  { slug: 'heygen',      name: 'HeyGen',      page: 'app.heygen.com', url: 'https://app.heygen.com', hourly: false },
  { slug: 'agent-opus',  name: 'Agent Opus',  page: 'clip.opus.pro/dashboard', url: 'https://clip.opus.pro/dashboard', hourly: false },
];

// One sentence for the state the connection is in, and what to do about it.
export function connectionView(s) {
  const state = s?.status?.state;
  if (state === 'ok') {
    return { tone: 'ok', title: 'Connected to Tokenburn on this Mac', detail: 'Readings from the pages below are saved as you visit them.', connected: true };
  }
  if (state === 'error') {
    return { tone: 'bad', title: 'Tokenburn is not answering', detail: 'Open Tokenburn.app. The extension reconnects by itself once it is running.', connected: Boolean(s?.connected) };
  }
  return { tone: 'idle', title: 'Not connected yet', detail: 'Open Tokenburn.app, then press Connect.', connected: false };
}

// One row per site: the freshest reading the extension has taken there, or what
// to do to get the first one. When activeSlugs is provided, inactive sites with
// no prior reading are omitted so retired tools do not clutter the page.
export function readerRows(lastSeen, nowMs = Date.now(), { activeSlugs = null } = {}) {
  const seen = Object.entries(lastSeen ?? {});
  const activeSet = activeSlugs == null ? null : new Set(activeSlugs);
  return READERS
    .filter((r) => {
      if (!activeSet) return true;
      if (activeSet.has(r.slug)) return true;
      return seen.some(([key]) => key.startsWith(`${r.slug}::`));
    })
    .map((r) => {
      const mine = seen.filter(([key]) => key.startsWith(`${r.slug}::`)).map(([key, v]) => ({ label: key.split('::')[1], ...v }));
      if (!mine.length) {
        return { ...r, state: 'none', text: r.hourly ? 'No reading yet. Open the page once, signed in.' : 'No reading yet. Read only while you have the page open.' };
      }
      const newest = Math.max(...mine.map((v) => v.seenAt ?? 0));
      const untracked = mine.every((v) => v.note);
      if (untracked) {
        return { ...r, state: 'untracked', text: `Read ${timeAgo(newest, nowMs)}, but ${r.name} is not tracked in Tokenburn yet. Add it in Settings.` };
      }
      const parts = mine.filter((v) => !v.note).map((v) => (mine.length > 1 ? `${v.label}: ${fmtReading(v)}` : fmtReading(v)));
      return { ...r, state: 'ok', text: `${parts.join(' · ')} · read ${timeAgo(newest, nowMs)}` };
    });
}

// Saved "Capture this page" recipes formatted for the options page.
export function recipeRows(recipes = [], nowMs = Date.now()) {
  return (recipes ?? []).map((r) => {
    let host = r.host || '';
    if (!host && r.url) {
      try { host = new URL(r.url).host; } catch { host = r.url; }
    }
    const mins = r.refresh_minutes;
    const scheduleText = mins ? `Every ${mins}m` : 'Manual only';
    let statusText = 'No background check yet';
    if (r.last_run_at) {
      const atMs = typeof r.last_run_at === 'number' ? r.last_run_at : Date.parse(r.last_run_at);
      const when = Number.isFinite(atMs) ? timeAgo(atMs, nowMs) : null;
      const st = String(r.last_status || '').toLowerCase();
      if (st === 'signed_out') statusText = when ? `Signed out ${when}` : 'Signed out';
      else if (st === 'ok' || st === 'read') statusText = when ? `Last read ${when}` : 'Read';
      else if (st) statusText = when ? `${r.last_status} (${when})` : r.last_status;
      else if (when) statusText = `Last run ${when}`;
    }
    return {
      id: r.id,
      toolName: r.toolName || r.tool_name || host || 'Saved page',
      host,
      url: r.url || '',
      scheduleText,
      statusText,
    };
  });
}

// The hourly refresh in one line. The log holds one entry per page per hour, so
// listing it repeats itself; what matters is whether the last round worked.
export function wakeSummary(log, enabled, nowMs = Date.now()) {
  if (!enabled) return { tone: 'idle', text: 'Off. Gemini and Google Flow update only when you open their pages yourself.' };
  const entries = log ?? [];
  if (!entries.length) return { tone: 'idle', text: 'On. The first refresh runs within the hour.' };
  const last = entries[entries.length - 1];
  const round = entries.filter((e) => Math.abs(e.at - last.at) < 5 * 60 * 1000);
  const failed = round.filter((e) => !e.ok);
  if (!failed.length) return { tone: 'ok', text: `On. Last refresh ${timeAgo(last.at, nowMs)}, and it worked.` };
  const f = failed[failed.length - 1];
  return { tone: 'bad', text: `On. Last refresh ${timeAgo(last.at, nowMs)} did not finish${f.tool ? ` for ${f.tool}` : ''}: ${f.note || 'unknown error'}. It tries again next hour.` };
}
