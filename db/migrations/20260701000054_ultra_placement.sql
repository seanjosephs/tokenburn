-- =============================================================================
-- Tokenburn — Migration 54: Ultra placement, chosen in Settings  [TT-079]
-- =============================================================================
-- What reaches Ultra's stage and rail used to be decided entirely by derive.js
-- predicates plus a localStorage order. Sean, 2026-08-27: "ultra view needs to
-- be managed in settings in terms of what's shown and in what order."
--
-- Design, settled 2026-09-19:
--   * The control is per TOOL, never per bucket.
--   * It is an ALLOWLIST: once a list is saved, a tool absent from it is off
--     Ultra, including a tool onboarded later. No rows at all means no list has
--     been saved, and Ultra keeps its automatic layout.
--   * Each listed tool has one fixed surface, 'stage' or 'rail', and a position
--     within it. Nothing overflows from stage to rail on its own.
--   * Stored here, server-side, like every other Settings surface.
-- One-tool-one-surface and the balance-units pool/rail split remain product
-- rules in derive.js; this table decides membership and order only.
--
-- Additive: a new table and one function. The dashboard reads the table
-- defensively, so an app without this migration keeps the automatic layout.
-- =============================================================================

create table if not exists public.ultra_placement (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tool_id    uuid not null references public.tools (id) on delete cascade,
  surface    text not null check (surface in ('stage', 'rail')),
  position   integer not null check (position >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, tool_id)
);

comment on table public.ultra_placement is
  'Which tools Ultra shows, on which surface, in what order. An allowlist once any row exists; no rows means the automatic layout.';

alter table public.ultra_placement enable row level security;
drop policy if exists ultra_placement_owner on public.ultra_placement;
create policy ultra_placement_owner on public.ultra_placement
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Replace the caller's whole list in one statement, so a half-saved order can
-- never be read. p_entries: [{ "tool_id": uuid, "surface": "stage"|"rail",
-- "position": int }]. An empty array clears the list and returns Ultra to its
-- automatic layout.
create or replace function public.set_ultra_placement(p_entries jsonb)
returns setof public.ultra_placement
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_bad text;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'p_entries must be a JSON array';
  end if;

  select e->>'tool_id' into v_bad
    from jsonb_array_elements(p_entries) e
   where not exists (
     select 1 from public.tools t
      where t.id::text = e->>'tool_id' and t.user_id = v_uid)
   limit 1;
  if found then
    raise exception 'tool % not found or not owned by the current user', v_bad;
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_entries) e
     where coalesce(e->>'surface', '') not in ('stage', 'rail')
        or coalesce(e->>'position', '') !~ '^\d+$'
  ) then
    raise exception 'each entry needs surface stage or rail and a non-negative integer position';
  end if;

  if (select count(*) from jsonb_array_elements(p_entries))
     <> (select count(distinct e->>'tool_id') from jsonb_array_elements(p_entries) e) then
    raise exception 'a tool can be placed only once';
  end if;

  delete from public.ultra_placement where user_id = v_uid;

  return query
  insert into public.ultra_placement (user_id, tool_id, surface, position)
  select v_uid, (e->>'tool_id')::uuid, e->>'surface', (e->>'position')::integer
    from jsonb_array_elements(p_entries) e
  returning *;
end;
$$;
