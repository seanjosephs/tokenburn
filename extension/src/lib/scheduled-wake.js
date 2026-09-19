// Tokenburn — scheduled background wake for the visit-fed dials (TT-027 / TT-034).
// Pure decision/log logic, node --test-able with no chrome APIs; the
// chrome.alarms/chrome.tabs glue lives in src/background/service-worker.js.
// ON by default now (Sean's call 2026-07-05: fully automatic — the whole point
// is dials that stay live with zero clicks). Only an explicit opt-out disables
// it. Supersedes the earlier off-by-default / "never opens tabs" posture.

// Decision (2026-07-05): hourly cadence, matched to the 3h staleness horizon
// (migration 15) so a wake keeps every dial live well past the next wake.
export const WAKE_ALARM_NAME = 'tokentool-scheduled-wake';
export const WAKE_INTERVAL_MINUTES = 60;

// Brief flash, then auto-close. The usage surfaces the wake opens are read on
// render by the content scrapers (claude-usage.js / gemini.js) within a few
// seconds — nothing is typed and nothing is sent, so there is no composer wait
// to outlast anymore (TT-034 retired the "hi"-typing wake). 20s is ample.
export const WAKE_TAB_LIFETIME_MS = 20_000;

// Capped so scheduledWakeLog in chrome.storage.local can't grow unbounded
// across months of hourly wakes.
export const WAKE_LOG_MAX = 100;

// The dials that only refresh from a page VISIT (no passive local feed): each
// URL renders a usage surface a content scraper reads. Gemini's usage page
// carries its 5-hour + weekly; Flow's Google One AI activity page carries the
// labeled Google Flow credits counter. Nothing is typed, nothing is sent, no
// chat is saved — so no sidebar clutter (the whole reason TT-034 moved off the
// composer-typing wake + the pinned session).
//
// Claude Code was a wake target here (claude.ai's #settings/usage route, 5h +
// weekly + Fable) until TT-073 (2026-09-19): the helper's get_usage control
// request now reads the same three windows directly from the CLI, with no
// browser tab at all, so the extension no longer needs to keep this dial live.
//
// Kept in sync BY HAND with dashboard/src/derive.js VISIT_URL (extension and
// dashboard are both no-build, Decision #8 — no shared module to import from).
export const WAKE_TARGETS = [
  { tool: 'Gemini',      url: 'https://gemini.google.com/usage' },
  { tool: 'Google Flow', url: 'https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0' }
];

// Append a wake-attempt log entry, oldest dropped first once past `max`.
export function appendWakeLog(log, entry, max = WAKE_LOG_MAX) {
  return [...(log || []), entry].slice(-max);
}
