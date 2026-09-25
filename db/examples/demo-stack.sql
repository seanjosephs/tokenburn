-- =============================================================================
-- Tokenburn — OPTIONAL demo stack. Every name, price and number below is made
-- up. It exists so you can see a populated dashboard before you have typed in
-- anything real, and so a connector you are writing has something to aim at.
--
-- It exercises five shapes end to end:
--   * a renewing percent window (a weekly cap) — draws a ring
--   * three concurrent windows on one tool (5-hour, weekly, weekly · Fable)
--     — one dial, three rings
--   * a prepaid dollar balance     — reads as a number on the credit rail
--   * a renewing credit allotment  — the use-it-or-lose-it shape
--   * a hand-fed custom tool with no catalog entry at all
-- plus the cost layer: each one carries a charge, so True Cost has something
-- to integrate; 30 days of hands-on activity for Claude Code and ChatGPT, so
-- the Settings rows show days used, hours and True Cost per hour instead of
-- "collecting"; and a Claude Code renewal 5 days out, so its 7-day review is
-- raised the first time the dashboard loads.
--
-- HOW TO RUN IT
--
--   Quit Tokenburn (the store holds its one connection while running), then:
--     node local/src/run-sql.mjs db/examples/demo-stack.sql
--   user_id fills itself from auth.uid(), a constant on the local store.
--
-- Re-running errors on the tools natural key rather than silently duplicating
-- your stack. Remove the demo tools first if you want a clean second run.
--
-- TO UNDO: delete the five tools it creates. Everything else cascades except
-- the activity rows, which are keyed by catalog slug rather than by tool:
--   delete from tools where name in
--     ('ChatGPT', 'Claude Code', 'Google Flow', 'Grok / xAI API', 'Nimbus Render');
--   delete from activity where tool_slug in ('claude-code', 'codex');
-- Run that second line only on a store you used just for the demo: it also
-- removes any real activity the helper recorded for those tools.
-- =============================================================================

begin;

do $$
declare
  chatgpt_tool uuid; chatgpt_week uuid; chatgpt_wallet uuid;
  claude_tool  uuid;
  flow_tool    uuid; flow_bucket  uuid;
  grok_tool    uuid; grok_bucket  uuid;
  custom_tool  uuid; custom_bucket uuid;
  proj_a uuid; proj_b uuid;
begin
  insert into projects (name, vector) values ('Sample Video Project',  'video asset')  returning id into proj_a;
  insert into projects (name, vector) values ('Sample Design Project', 'design asset') returning id into proj_b;

  -- --- four catalog presets, each with a fictional charge ---------------------
  -- onboard_subscription writes the tool, its buckets, and the charge in one
  -- transaction. This is what the Settings picker calls.
  select o.tool_id into chatgpt_tool from onboard_subscription(
    'chatgpt', 'ChatGPT Plus', 'monthly', 20.00, null, null,
    current_date - 12, 'provider_direct') o;
  select o.tool_id into claude_tool from onboard_subscription(
    'claude-code', 'Claude Max 5x', 'monthly', 100.00, null, null,
    current_date - 25, 'provider_direct') o;
  select o.tool_id into flow_tool from onboard_subscription(
    'google-flow', 'Google AI Pro', 'monthly', 19.99, null, null,
    current_date - 5, 'provider_direct') o;
  select o.tool_id into grok_tool from onboard_subscription(
    'grok', 'pay-as-you-go', 'monthly', 0.00, null, null,
    null, 'provider_direct') o;

  select id into chatgpt_week   from limit_buckets where tool_id = chatgpt_tool and label = 'weekly cap';
  select id into chatgpt_wallet from limit_buckets where tool_id = chatgpt_tool and label = 'usage credits';
  select id into flow_bucket    from limit_buckets where tool_id = flow_tool    and label = 'monthly credits';
  select id into grok_bucket    from limit_buckets where tool_id = grok_tool    and label = 'prepaid balance';

  -- --- one tool the catalog has never heard of --------------------------------
  -- A dated, non-rolling shape: a monthly allotment that expires. Its dial can
  -- ONLY ever be fed by hand — see "What feeds each dial" in the README.
  select o.tool_id, o.bucket_id into custom_tool, custom_bucket
  from onboard_custom_subscription(
    'Nimbus Render', 'Placeholder Labs', 500, 'credits',
    (date_trunc('month', current_date) + interval '1 month')::date,
    false, 12.00, 'monthly', 'Nimbus Studio', 'provider_direct') o;

  -- --- readings: all illustrative, all fake -----------------------------------
  -- Weekly cap at 41% with the week resetting in 14h: plenty of headroom left
  -- and almost no time to spend it, which is the UNDERUTILIZED state the whole
  -- instrument exists to show you.
  insert into readings (bucket_id, used_percent, resets_at, via, confidence)
    values (chatgpt_week, 41.0, now() + interval '14 hours', 'local_file', 'measured');

  -- Claude Code: three windows at three paces, the way the helper reports
  -- them. 5-hour: 58% used with 2h10m of 5h left, on pace. Weekly: 64% used
  -- with 2d9h left, on pace. The Fable weekly cap: 91% used with the same
  -- 2d9h left, ahead of the clock, which for a window meant to be used up is
  -- fine rather than a warning.
  insert into readings (bucket_id, used_percent, resets_at, via, confidence)
    select id, 58.0, now() + interval '2 hours 10 minutes', 'api_endpoint', 'measured'
    from limit_buckets where tool_id = claude_tool and label = '5-hour window';
  insert into readings (bucket_id, used_percent, resets_at, via, confidence)
    select id, 64.0, now() + interval '2 days 9 hours', 'api_endpoint', 'measured'
    from limit_buckets where tool_id = claude_tool and label = 'weekly cap';
  insert into readings (bucket_id, used_percent, resets_at, via, confidence)
    select id, 91.0, now() + interval '2 days 9 hours', 'api_endpoint', 'measured'
    from limit_buckets where tool_id = claude_tool and label = 'weekly cap · Fable';

  -- Overflow wallet: pay-as-you-go money, drawn only past the plan cap. It
  -- renders nowhere as a balance by design; what counts is money actually spent.
  insert into readings (bucket_id, remaining_amount, via, confidence)
    values (chatgpt_wallet, 6.25, 'manual', 'manual');

  -- Prepaid dollars under the default low-balance threshold -> 'warning'.
  insert into readings (bucket_id, remaining_amount, via, confidence)
    values (grok_bucket, 4.00, 'api_endpoint', 'measured');

  -- Google Flow is snapshot-fed: the extension writes the remaining-credits
  -- counter it reads off the page, and the dial follows it.
  insert into readings (bucket_id, remaining_amount, via, confidence)
    values (flow_bucket, 820, 'browser_extension', 'scraped');

  -- The custom tool: typed in from Settings, and that is the only way it moves.
  insert into readings (bucket_id, remaining_amount, via, confidence)
    values (custom_bucket, 320, 'manual', 'manual');

  -- Supplemental project-tagged events. These feed project_breakdown for
  -- per-project attribution; they do NOT drive the snapshot-fed dial above.
  insert into transactions (bucket_id, project_id, asset_type, unit_cost, quantity, description)
    values (flow_bucket, proj_a, 'video', 20, 6,  'sample video generations');
  insert into transactions (bucket_id, project_id, asset_type, unit_cost, quantity, description)
    values (flow_bucket, proj_b, 'image', 5,  12, 'sample image generations');
end $$;

-- --- 30 days of hands-on activity: all illustrative, all fake ----------------
-- What the helper's activity reader would record from local session logs, one
-- row per tool per day. Claude Code: every weekday, 1 to 3.5 hours. ChatGPT,
-- through Codex: every fifth day, under an hour. A day that already has a row
-- is left alone, so this never overwrites real activity.
insert into activity (tool_slug, day, sessions, turns, active_minutes, projects)
  select 'claude-code', current_date - d, 2 + d % 3, 40 + (d * 17) % 60,
         60 + (d * 37) % 150, 1 + d % 2
  from generate_series(0, 29) d
  where extract(isodow from current_date - d) < 6
  on conflict (user_id, tool_slug, day) do nothing;
insert into activity (tool_slug, day, sessions, turns, active_minutes, projects)
  select 'codex', current_date - d, 1, 6 + d % 5, 20 + (d * 13) % 35, 1
  from generate_series(0, 29) d
  where d % 5 = 2
  on conflict (user_id, tool_slug, day) do nothing;

commit;
