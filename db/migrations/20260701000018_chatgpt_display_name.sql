-- Migration 18: ChatGPT is the only OpenAI display name.
-- Codex remains an internal local-log source, but the user-facing tracked tool
-- is ChatGPT everywhere. Merge any legacy Codex instance into the ChatGPT row
-- before deleting it so cascade rules do not drop buckets or readings.

do $$
declare
  legacy record;
  target_tool_id uuid;
  legacy_bucket record;
  target_bucket_id uuid;
  settings_target_id uuid;
begin
  -- Keep the catalog picker canonical.
  update public.tool_catalog
  set name = 'ChatGPT',
      provider = 'OpenAI',
      description = 'ChatGPT and Codex usage under the OpenAI subscription; Codex local logs feed the 5-hour and weekly windows.'
  where slug = 'chatgpt';

  for legacy in
    select t.*
    from public.tools t
    left join public.tool_catalog c on c.id = t.catalog_id
    where t.name in ('Codex', 'Codex CLI')
      and (c.slug = 'chatgpt' or t.provider = 'OpenAI')
  loop
    select id
    into target_tool_id
    from public.tools
    where user_id is not distinct from legacy.user_id
      and catalog_id is not distinct from legacy.catalog_id
      and name = 'ChatGPT'
      and id <> legacy.id
    order by created_at asc
    limit 1;

    if target_tool_id is null then
      update public.tools
      set name = 'ChatGPT',
          provider = 'OpenAI',
          plan = coalesce(nullif(plan, ''), 'ChatGPT'),
          updated_at = now()
      where id = legacy.id;
    else
      for legacy_bucket in
        select *
        from public.limit_buckets
        where tool_id = legacy.id
      loop
        select id
        into target_bucket_id
        from public.limit_buckets
        where tool_id = target_tool_id
          and label = legacy_bucket.label
        order by created_at asc
        limit 1;

        if target_bucket_id is null then
          update public.limit_buckets
          set tool_id = target_tool_id,
              updated_at = now()
          where id = legacy_bucket.id;
        else
          update public.readings
          set bucket_id = target_bucket_id
          where bucket_id = legacy_bucket.id;

          update public.ingestion_sources
          set bucket_id = target_bucket_id
          where bucket_id = legacy_bucket.id;

          update public.transactions
          set bucket_id = target_bucket_id
          where bucket_id = legacy_bucket.id;

          delete from public.limit_buckets
          where id = legacy_bucket.id;
        end if;
      end loop;

      select id
      into settings_target_id
      from public.tool_settings
      where tool_id = target_tool_id
      limit 1;

      if settings_target_id is null then
        update public.tool_settings
        set tool_id = target_tool_id,
            updated_at = now()
        where tool_id = legacy.id;
      else
        delete from public.tool_settings
        where tool_id = legacy.id;
      end if;

      update public.outputs
      set tool_id = target_tool_id
      where tool_id = legacy.id;

      delete from public.tools
      where id = legacy.id;
    end if;
  end loop;
end $$;
