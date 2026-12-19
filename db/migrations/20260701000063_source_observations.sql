-- =============================================================================
-- Tokenburn — Migration 63: everything a source reports, and one click to track it
-- =============================================================================
-- A reader keeps the fields it was written for. Everything else a source sent
-- was dropped: Claude's per-model weekly slots, Codex's plan type and
-- spend-control flag, the Partner 5-hour bucket beside the weekly one. A new
-- field meant a code change and a migration, and a tool someone added by hand
-- could never be fed at all.
--
-- source_observations keeps the rest. The helper classifies each remaining
-- field (helper/src/observe.mjs: window, balance, count, reset time, expiry,
-- renewal, plan, price, flag, text, empty) and records it here. The dashboard
-- lists them per tool under "Also reported". Nothing here ever draws as a
-- measured gauge on its own.
--
-- Track turns one into a reading: track_observation binds the observation to a
-- bucket BY BUCKET ID, creating the bucket when none is named. From then on the
-- helper writes that field as an ordinary reading on every run. Because the
-- binding is by bucket id and not by catalog slug, it works for a tool with no
-- catalog row.
--
-- What is never stored: account identifiers, names, emails, keys. observe.mjs
-- drops them by key name and again by the look of the value.
--
-- Additive: one table, four functions. Clients read the table defensively, so a
-- store without this migration simply has nothing under "Also reported".
-- =============================================================================

create table if not exists public.source_observations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Which tool this belongs to: a catalog slug ('claude-code', 'chatgpt'), or a
  -- tool id for a tool with no catalog row. A slug-level row exists whether or
  -- not the tool is on the board, which is how a found CLI can say what it has.
  tool_slug     text,
  tool_id       uuid references public.tools (id) on delete cascade,
  source        text not null,   -- 'claude get_usage', 'agy usage --json', 'api.deepseek.com', 'page: <host>'
  path          text not null,   -- where in the reply: 'rateLimits.planType', 'model_scoped[Opus]'
  kind          text not null check (kind in (
                  'window', 'balance', 'count', 'reset_time', 'expiry', 'renewal',
                  'plan', 'price', 'flag', 'text', 'empty')),
  label         text not null,   -- the path as words: 'rate limits: plan type'
  value         jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  status        text not null default 'found' check (status in ('found', 'tracked', 'ignored')),
  bucket_id     uuid references public.limit_buckets (id) on delete set null,
  constraint source_observations_has_tool check (tool_slug is not null or tool_id is not null),
  constraint source_observations_tracked_has_bucket_kind check (
    status <> 'tracked' or kind in ('window', 'balance', 'count'))
);

comment on table public.source_observations is
  'Every field a source reported that no reader maps, classified. status found | tracked (bound to bucket_id, written as readings) | ignored.';

create unique index if not exists source_observations_identity
  on public.source_observations (
    user_id, coalesce(tool_slug, ''), coalesce(tool_id, '00000000-0000-0000-0000-000000000000'::uuid),
    source, path);
create index if not exists source_observations_bucket_idx
  on public.source_observations (bucket_id) where bucket_id is not null;

alter table public.source_observations enable row level security;
drop policy if exists source_observations_owner on public.source_observations;
create policy source_observations_owner on public.source_observations
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.source_observations to authenticated;

-- A tracked observation whose bucket is deleted goes back to found: there is
-- nothing left to write it to, and it should be offered again.
create or replace function public.source_observations_bucket_gone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.bucket_id is null and old.bucket_id is not null and new.status = 'tracked' then
    new.status := 'found';
  end if;
  return new;
end;
$$;

drop trigger if exists source_observations_bucket_gone on public.source_observations;
create trigger source_observations_bucket_gone
  before update of bucket_id on public.source_observations
  for each row execute function public.source_observations_bucket_gone();

-- -----------------------------------------------------------------------------
-- record_observations: what one source reported on this run.
--   p_rows: [{ "path": text, "kind": text, "label": text, "value": {} }]
-- A known path gets its value and last_seen_at refreshed; its status and its
-- binding are left alone. A new path arrives as found. A path the source no
-- longer sends is removed if it was only ever found; a tracked or ignored one is
-- kept, since that was a decision.
-- Returns the tool+source's tracked rows, so the caller knows which fields to
-- write as readings without a second request.
-- -----------------------------------------------------------------------------
create or replace function public.record_observations(
  p_source    text,
  p_rows      jsonb,
  p_tool_slug text default null,
  p_tool_id   uuid default null
)
returns setof public.source_observations
language plpgsql
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_zero constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  if coalesce(p_source, '') = '' then
    raise exception 'a source name is required';
  end if;
  if (p_tool_slug is null) = (p_tool_id is null) then
    raise exception 'name the tool by catalog slug or by tool id, one of the two';
  end if;
  if p_tool_id is not null and not exists (
    select 1 from public.tools t where t.id = p_tool_id and t.user_id = v_uid) then
    raise exception 'tool % not found', p_tool_id;
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) e
     where coalesce(e->>'path', '') = '' or coalesce(e->>'label', '') = ''
        or coalesce(e->>'kind', '') not in (
             'window', 'balance', 'count', 'reset_time', 'expiry', 'renewal',
             'plan', 'price', 'flag', 'text', 'empty')
        or jsonb_typeof(coalesce(e->'value', '{}'::jsonb)) <> 'object'
  ) then
    raise exception 'each row needs a path, a label, a known kind and an object value';
  end if;

  insert into public.source_observations as o
    (user_id, tool_slug, tool_id, source, path, kind, label, value)
  select distinct on (e->>'path')
         v_uid, p_tool_slug, p_tool_id, p_source,
         e->>'path', e->>'kind', e->>'label', coalesce(e->'value', '{}'::jsonb)
    from jsonb_array_elements(p_rows) e
   order by e->>'path'
  on conflict (user_id, coalesce(tool_slug, ''), coalesce(tool_id, '00000000-0000-0000-0000-000000000000'::uuid), source, path)
  do update set
    value        = excluded.value,
    label        = excluded.label,
    last_seen_at = now(),
    -- A field can change what it is (an empty slot starts reporting a percent).
    -- A tracked row keeps its kind: its bucket was built for it.
    kind         = case when o.status = 'tracked' then o.kind else excluded.kind end;

  delete from public.source_observations o
   where o.user_id = v_uid
     and coalesce(o.tool_slug, '') = coalesce(p_tool_slug, '')
     and coalesce(o.tool_id, v_zero) = coalesce(p_tool_id, v_zero)
     and o.source = p_source
     and o.status = 'found'
     and not exists (
       select 1 from jsonb_array_elements(p_rows) e where e->>'path' = o.path);

  return query
  select o.* from public.source_observations o
   where o.user_id = v_uid
     and coalesce(o.tool_slug, '') = coalesce(p_tool_slug, '')
     and coalesce(o.tool_id, v_zero) = coalesce(p_tool_id, v_zero)
     and o.source = p_source
     and o.status = 'tracked'
     and o.bucket_id is not null;
end;
$$;

-- -----------------------------------------------------------------------------
-- set_observation_status: ignore a found field, or bring an ignored one back.
-- Tracking goes through track_observation, which needs a bucket.
-- -----------------------------------------------------------------------------
create or replace function public.set_observation_status(p_id uuid, p_status text)
returns public.source_observations
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.source_observations;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  if p_status not in ('found', 'ignored') then
    raise exception 'status must be found or ignored; use track_observation to track';
  end if;
  update public.source_observations o
     set status = p_status, bucket_id = null
   where o.id = p_id and o.user_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'observation % not found', p_id;
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- track_observation: turn a found field into a reading.
--   p_bucket_id given  -> bind to that bucket (it must belong to the caller).
--   p_bucket_id null   -> create a bucket on the observation's tool, shaped by
--                         what the field is:
--       window  -> a percent window. Rolling over window_minutes when the
--                  source says how long it is; otherwise 7 days, which the
--                  owner can change in Settings like any other bucket.
--       balance -> a balance in credits (usd when the source names a currency),
--                  no reset. A used-so-far figure is a monthly spend pool.
--       count   -> a count in credits, no reset (resets available, say).
-- The tool is the one named by tool_id, or the caller's active tool on that
-- catalog slug. A slug with no tool on the board cannot be tracked yet: add the
-- tool first.
-- -----------------------------------------------------------------------------
create or replace function public.track_observation(
  p_id        uuid,
  p_bucket_id uuid default null,
  p_label     text default null
)
returns public.source_observations
language plpgsql
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_obs     public.source_observations;
  v_tool    uuid;
  v_bucket  uuid := p_bucket_id;
  v_label   text;
  v_minutes numeric;
  v_role    text;
  v_usd     boolean;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  select * into v_obs from public.source_observations o
   where o.id = p_id and o.user_id = v_uid;
  if not found then
    raise exception 'observation % not found', p_id;
  end if;
  if v_obs.kind not in ('window', 'balance', 'count') then
    raise exception 'only a window, a balance or a count can be tracked; this is a %', v_obs.kind;
  end if;

  if v_bucket is not null then
    if not exists (
      select 1 from public.limit_buckets b
        join public.tools t on t.id = b.tool_id
       where b.id = v_bucket and t.user_id = v_uid) then
      raise exception 'bucket % not found', v_bucket;
    end if;
  else
    v_tool := v_obs.tool_id;
    if v_tool is null then
      select t.id into v_tool
        from public.tools t
        join public.tool_catalog c on c.id = t.catalog_id
       where c.slug = v_obs.tool_slug and t.user_id = v_uid
       order by t.is_active desc, t.created_at
       limit 1;
    end if;
    if v_tool is null then
      raise exception 'add % to your tools first, then track this', v_obs.tool_slug;
    end if;

    v_label := left(coalesce(nullif(btrim(p_label), ''), v_obs.label), 80);
    if exists (select 1 from public.limit_buckets b where b.tool_id = v_tool and b.label = v_label) then
      raise exception 'this tool already has a pool called "%"; pick another name', v_label;
    end if;

    v_minutes := nullif(v_obs.value->>'window_minutes', '')::numeric;
    v_role    := v_obs.value->>'role';
    v_usd     := coalesce(v_obs.value->>'currency', '') <> '';

    if v_obs.kind = 'window' then
      insert into public.limit_buckets
        (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment, reset_interval)
      values
        (v_tool, v_label, 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', 100,
         case when v_minutes is not null and v_minutes > 0
              then make_interval(mins => v_minutes::integer)
              else interval '7 days' end)
      returning id into v_bucket;
    elsif v_obs.kind = 'balance' and v_role = 'used' then
      insert into public.limit_buckets
        (tool_id, label, kind, reset_kind, intent, feed_style, unit, reset_interval, anchor_at)
      values
        (v_tool, v_label, 'renewing_allotment', 'fixed', 'conserve', 'snapshot',
         (case when v_usd then 'usd' else 'credits' end)::public.usage_unit,
         interval '1 month', date_trunc('month', now()))
      returning id into v_bucket;
    else
      insert into public.limit_buckets
        (tool_id, label, kind, reset_kind, intent, feed_style, unit)
      values
        (v_tool, v_label, 'prepaid_balance', 'none', 'conserve', 'snapshot',
         (case when v_usd then 'usd' else 'credits' end)::public.usage_unit)
      returning id into v_bucket;
    end if;

    insert into public.ingestion_sources (bucket_id, method, feasibility, locator, cadence_seconds, notes)
    values (v_bucket,
            (case when v_obs.source like 'page:%' then 'browser_extension' else 'api_endpoint' end)::public.ingest_method,
            (case when v_obs.source like 'page:%' then 'scrape' else 'easy' end)::public.feasibility,
            v_obs.source || ' · ' || v_obs.path, 300,
            'Tracked from "Also reported". Written by the same reader that found it.');
  end if;

  update public.source_observations o
     set status = 'tracked', bucket_id = v_bucket
   where o.id = p_id
  returning * into v_obs;
  return v_obs;
end;
$$;

grant execute on function public.record_observations(text, jsonb, text, uuid) to authenticated;
grant execute on function public.set_observation_status(uuid, text) to authenticated;
grant execute on function public.track_observation(uuid, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- A bucket could not be deleted at all. transactions carries a stored generated
-- column (total_cost) and was given REPLICA IDENTITY FULL in migration 4, for a
-- realtime publication the local store never uses. Postgres refuses a delete on
-- such a table, and transactions cascades from limit_buckets, so deleting any
-- bucket or tool failed with 'cannot delete from table "transactions"' even
-- with no transactions in it. Nothing in the product deletes one today, which
-- is why it went unseen; "deleting the bucket hands the field back" above needs
-- it to work. The primary key is identity enough.
-- -----------------------------------------------------------------------------
alter table public.transactions replica identity default;
