-- =============================================================================
-- Tokenburn — Migration 64: a page to read, per tool, and how often
-- =============================================================================
-- Thirteen catalog tools have no CLI and no API, and a tool someone added by
-- hand has no reader at all. Their numbers live on a web page you are signed in
-- to: Grok shows weekly usage, the resets still available and the day they
-- expire only at grok.com/dashboard/usage. The extension's "Capture this page"
-- reads that page on a click and records what it shows as source_observations
-- (migration 63, source 'page: <host>'), where one click tracks a number.
--
-- page_recipes remembers which page that was, so it can be read again: on the
-- next click, when the page is open, or on a timer. One page per tool. The
-- binding is by tool id and not by catalog slug, so it works for a tool with no
-- catalog row.
--
-- What is kept is the address of the page and nothing from it: origin and path
-- only. The query string and the fragment are dropped before the row is
-- written, since that is where a session or an account id tends to ride. An
-- address that carries a username or a password is refused. The page's text is
-- never stored anywhere; only the numbers the extension proposes reach the
-- store, and they go to source_observations.
--
-- The timer is off unless someone turns it on (refresh_minutes is null), and it
-- has a floor of 30 minutes. The extension holds the same floor in its controls
-- and in its scheduling; the check constraint here is the one that cannot be
-- skipped.
--
-- Additive: one table, two functions. A store without this migration has no
-- captured pages, and nothing else changes.
-- =============================================================================

create table if not exists public.page_recipes (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tool_id         uuid not null references public.tools (id) on delete cascade,
  url             text not null,   -- origin + pathname: 'https://grok.com/dashboard/usage'
  -- Reload the page this often, in minutes. Null is off, which is the default.
  refresh_minutes integer check (refresh_minutes is null or refresh_minutes >= 30),
  last_run_at     timestamptz,
  -- What the last read found: numbers ('ok'), a sign-in wall ('signed_out'), or
  -- a page with nothing to keep ('nothing_found'). Null until the first read.
  last_status     text check (last_status in ('ok', 'signed_out', 'nothing_found')),
  created_at      timestamptz not null default now(),
  constraint page_recipes_one_per_tool unique (user_id, tool_id),
  constraint page_recipes_url_is_a_page check (url ~ '^https?://[^/?#@[:space:]]+/[^?#[:space:]]*$')
);

comment on table public.page_recipes is
  'The web page a tool''s numbers are read from (origin + path only), an optional reload timer with a 30 minute floor, and what the last read found.';

alter table public.page_recipes enable row level security;
drop policy if exists page_recipes_owner on public.page_recipes;
create policy page_recipes_owner on public.page_recipes
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.page_recipes to authenticated;

-- -----------------------------------------------------------------------------
-- save_page_recipe: remember the page a tool is read from.
--   p_url             any http(s) address; the query string and the fragment
--                     are dropped, the scheme and host are lowercased
--   p_refresh_minutes the reload timer; null (the default) is off
-- One page per tool, so a second save for the same tool replaces the first. The
-- same page keeps what its last read found; a different page starts clean,
-- because that outcome belonged to the old one.
-- -----------------------------------------------------------------------------
create or replace function public.save_page_recipe(
  p_tool_id         uuid,
  p_url             text,
  p_refresh_minutes integer default null
)
returns public.page_recipes
language plpgsql
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_url    text := btrim(coalesce(p_url, ''));
  v_origin text;
  v_path   text;
  v_row    public.page_recipes;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  if p_tool_id is null or not exists (
    select 1 from public.tools t where t.id = p_tool_id and t.user_id = v_uid) then
    raise exception 'tool % not found', p_tool_id;
  end if;
  if v_url !~* '^https?://[^/?#[:space:]]+' then
    raise exception 'a page address starts with http or https';
  end if;
  if p_refresh_minutes is not null and p_refresh_minutes < 30 then
    raise exception 'a page is reloaded every 30 minutes at the fastest; % minutes is under that', p_refresh_minutes;
  end if;

  v_url    := regexp_replace(v_url, '[?#].*$', '');
  v_origin := lower(substring(v_url from '^[A-Za-z]+://[^/]+'));
  v_path   := substring(v_url from '^[A-Za-z]+://[^/]+(.*)$');
  if position('@' in v_origin) > 0 then
    raise exception 'a page address cannot carry a username or a password';
  end if;
  if coalesce(v_path, '') = '' then
    v_path := '/';
  end if;
  v_url := v_origin || v_path;

  insert into public.page_recipes as r (user_id, tool_id, url, refresh_minutes)
  values (v_uid, p_tool_id, v_url, p_refresh_minutes)
  on conflict (user_id, tool_id) do update set
    refresh_minutes = excluded.refresh_minutes,
    last_run_at     = case when r.url = excluded.url then r.last_run_at end,
    last_status     = case when r.url = excluded.url then r.last_status end,
    url             = excluded.url
  returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- mark_page_recipe_run: the page was just read, and this is what it showed.
-- A signed-out read writes no reading; it is recorded here so the popup can say
-- "signed out" on that row instead of showing an old number as if it were new.
-- -----------------------------------------------------------------------------
create or replace function public.mark_page_recipe_run(p_id uuid, p_status text)
returns public.page_recipes
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.page_recipes;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;
  if p_status is null or p_status not in ('ok', 'signed_out', 'nothing_found') then
    raise exception 'status must be ok, signed_out or nothing_found';
  end if;
  update public.page_recipes r
     set last_run_at = now(), last_status = p_status
   where r.id = p_id and r.user_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'captured page % not found', p_id;
  end if;
  return v_row;
end;
$$;

grant execute on function public.save_page_recipe(uuid, text, integer) to authenticated;
grant execute on function public.mark_page_recipe_run(uuid, text) to authenticated;
