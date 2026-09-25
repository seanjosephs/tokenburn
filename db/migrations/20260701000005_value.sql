-- =============================================================================
-- token tool — Tier 3 support: value report (costs + output tagging)
-- Migration 5: tool_settings, outputs, output_summary view
-- =============================================================================
-- The value report answers "what's worth paying for". That needs data usage APIs
-- can't give: what each tool COSTS you, and which generations were actually good.
-- tool_settings holds the cost/value knobs; outputs is a manual (for now) tagging
-- log. Everything owner-scoped; nothing centralized (Decision #5).
-- =============================================================================

create type output_status as enum ('generated', 'accepted', 'rejected', 'published');

-- Per-tool cost/value knobs the user configures.
create table tool_settings (
  id            uuid primary key default gen_random_uuid(),
  tool_id       uuid not null references tools(id) on delete cascade,
  monthly_cost  numeric(12,2),                 -- what you pay for this tool / month
  hourly_value  numeric(12,2),                 -- your time's worth (for time-saved math)
  max_burn_per_window numeric(6,3) not null default 1.0, -- push-it tuning (pools/window at max)
  user_id       uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tool_id)
);

-- Tagged outputs — "I burned credits" vs "I created value".
create table outputs (
  id            uuid primary key default gen_random_uuid(),
  tool_id       uuid references tools(id) on delete set null,
  project_id    uuid references projects(id) on delete set null,
  status        output_status not null default 'generated',
  client_facing boolean not null default false,
  label         text,
  occurred_at   timestamptz not null default now(),
  user_id       uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now()
);
create index outputs_tool_idx    on outputs (tool_id);
create index outputs_project_idx on outputs (project_id);
create index tool_settings_user_idx on tool_settings (user_id);
create index outputs_user_idx       on outputs (user_id);

create trigger tool_settings_set_updated_at
  before update on tool_settings for each row execute function set_updated_at();

-- Per-tool output rollup for the value report.
create or replace view output_summary with (security_invoker = true) as
select
  t.id as tool_id,
  t.name as tool_name,
  count(o.id)                                             as generated,
  count(o.id) filter (where o.status in ('accepted','published')) as accepted,
  count(o.id) filter (where o.status = 'published')       as published,
  count(o.id) filter (where o.client_facing)              as client_facing,
  case when count(o.id) > 0
       then round(count(o.id) filter (where o.status in ('accepted','published'))::numeric
                  / count(o.id) * 100, 0) end             as accepted_rate
from tools t
left join outputs o on o.tool_id = t.id
group by t.id, t.name;

comment on view output_summary is 'Per-tool generated/accepted/published counts + accepted rate for the value report.';

-- realtime + RLS
alter table tool_settings replica identity full;
alter table outputs       replica identity full;
do $$ begin
  alter publication supabase_realtime add table tool_settings;
  alter publication supabase_realtime add table outputs;
exception when duplicate_object then null; end $$;

alter table tool_settings enable row level security;
alter table outputs       enable row level security;
create policy tool_settings_owner on tool_settings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy outputs_owner on outputs
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
