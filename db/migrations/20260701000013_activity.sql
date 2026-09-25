-- =============================================================================
-- Tokenburn — activity: per-tool per-day engagement (Value tab's receipts)
-- Migration 13: what did you actually DO with each tool — sessions, turns,
--               hands-on minutes, distinct projects — one row per tool per day.
-- =============================================================================
-- Why: the Value tab judges "is this subscription worth it," and the only
-- honest input is real engagement. No consumer usage API exists for Claude
-- Max / ChatGPT Plus / Google AI Pro; the LOCAL session logs are the API.
-- The helper's activity reader (helper/src/readers/activity.mjs) parses
-- ~/.claude/projects JSONL + ~/.codex/sessions rollouts and UPSERTS one row
-- per (tool, local day). The same files that failed for rate-limit guessing
-- (server-side weighting is unobservable) are exact for activity — every
-- line carries a timestamp.
--
-- Semantics:
--   * day is the MACHINE'S local date (the human's working day, matching the
--     dashboard's Central-time display convention).
--   * active_minutes = merged event blocks (a >15min silence ends a block;
--     each block counts at least 1 minute) — a hands-on floor, not attention.
--   * turns = distinct assistant messages (Claude) / turn_context lines
--     (Codex, documented approximation).
--   * tool_slug matches tool_catalog.slug ('claude-code', 'codex', ...), so
--     future feeders (extension counters for claude.ai / gemini visits) land
--     in the same table.
-- Rows are additive facts; the reader re-upserts trailing days as logs grow.

create table activity (
  id             uuid primary key default gen_random_uuid(),
  tool_slug      text not null,                 -- tool_catalog.slug
  day            date not null,                 -- machine-local working day
  sessions       integer not null default 0 check (sessions >= 0),
  turns          integer not null default 0 check (turns >= 0),
  active_minutes integer not null default 0 check (active_minutes >= 0),
  projects       integer not null default 0 check (projects >= 0),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, tool_slug, day)
);

comment on table activity is
  'Per-tool per-day engagement from local session logs (helper activity reader): sessions, turns, hands-on minutes, distinct projects. Feeds the Value tab''s $/active-day and receipts. day = machine-local date; upserted as logs grow.';

create trigger activity_set_updated_at
  before update on activity for each row execute function set_updated_at();

alter table activity enable row level security;
create policy activity_owner on activity
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create index activity_user_day on activity (user_id, day desc);
