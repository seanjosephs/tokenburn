-- =============================================================================
-- Tokenburn - token usage: per-tool token-volume receipts
-- Migration 17: manual/imported token counts from first-party usage surfaces.
-- =============================================================================
-- Why: activity rows measure engagement time. Token hover/export screens measure
-- volume. They are different facts and should not be mixed in one table.
--
-- Semantics:
--   * day is the source UI's local date for daily rows, or the snapshot date
--     for overview/model-snapshot rows.
--   * granularity describes the row shape:
--       day            = one tool total for one date
--       overview       = one tool aggregate snapshot
--       model_snapshot = one model's aggregate snapshot inside a tool
--   * input/output may be zero when the source only exposes a combined total.
--   * source should name the manual/export path, for example
--     manual_codex_hover or manual_claude_screenshot.

create table token_usage (
  id            uuid primary key default gen_random_uuid(),
  tool_slug     text not null,                 -- tool_catalog.slug
  day           date not null,                 -- local day or snapshot date
  granularity   text not null check (granularity in ('day', 'overview', 'model_snapshot')),
  model         text not null default 'all',
  input_tokens  bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  total_tokens  bigint not null default 0 check (total_tokens >= 0),
  source        text not null default 'manual',
  notes         text,
  metadata      jsonb not null default '{}'::jsonb,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, tool_slug, day, granularity, model, source)
);

comment on table token_usage is
  'Per-tool token-volume facts from first-party usage UIs or exports. Complements activity; it does not replace engagement minutes.';

create trigger token_usage_set_updated_at
  before update on token_usage for each row execute function set_updated_at();

alter table token_usage enable row level security;
create policy token_usage_owner on token_usage
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create index token_usage_user_day on token_usage (user_id, day desc);
create index token_usage_user_tool_day on token_usage (user_id, tool_slug, day desc);
