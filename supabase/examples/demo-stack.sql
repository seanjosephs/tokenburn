-- =============================================================================
-- Tokenburn — OPTIONAL demo stack. Every name, price and number below is made
-- up. It exists so you can see a populated dashboard before you have typed in
-- anything real, and so a connector you are writing has something to aim at.
--
-- It exercises four shapes end to end:
--   * a renewing percent window (a weekly cap) — draws a ring
--   * a prepaid dollar balance     — reads as a number on the credit rail
--   * a renewing credit allotment  — the use-it-or-lose-it shape
--   * a hand-fed custom tool with no catalog entry at all
-- plus the cost layer: each one carries a charge, so True Cost has something
-- to integrate.
--
-- HOW TO RUN IT
--
--   Local store (the normal path). Stop the app, then:
--     node local/src/run-sql.mjs supabase/examples/demo-stack.sql
--   or paste this file into any SQL client pointed at the store.
--
--   Hosted Supabase. Run it AS YOUR USER, not as an anonymous superuser: every
--   owner table is `user_id NOT NULL DEFAULT auth.uid()`, so rows without your
--   id are rejected and would be invisible under RLS anyway. Either
--     a) SQL editor / psql as postgres — create your user first
--        (Dashboard > Authentication > Add user), grab its UUID, put it in the
--        set_config line below, and run the file in one go; or
--     b) any authenticated client with your JWT — auth.uid() is already you, so
--        delete the set_config line.
--
-- Re-running errors on the tools natural key rather than silently duplicating
-- your stack. Remove the demo tools first if you want a clean second run.
--
-- TO UNDO: delete the four tools it creates. Everything else cascades.
--   delete from tools where name in
--     ('ChatGPT', 'Google Flow', 'Grok / xAI API', 'Nimbus Render');
-- =============================================================================

begin;

-- Hosted/superuser path only — delete this line when running as yourself.
-- The local store ignores it: auth.uid() there is a constant.
select set_config('request.jwt.claim.sub', 'YOUR-USER-ID', true);

do $$
declare
  chatgpt_tool uuid; chatgpt_week uuid; chatgpt_wallet uuid;
  flow_tool    uuid; flow_bucket  uuid;
  grok_tool    uuid; grok_bucket  uuid;
  custom_tool  uuid; custom_bucket uuid;
  proj_a uuid; proj_b uuid;
begin
  insert into projects (name, vector) values ('Sample Video Project',  'video asset')  returning id into proj_a;
  insert into projects (name, vector) values ('Sample Design Project', 'design asset') returning id into proj_b;

  -- --- three catalog presets, each with a fictional charge --------------------
  -- onboard_subscription writes the tool, its buckets, and the charge in one
  -- transaction. This is what the Settings picker calls.
  select o.tool_id into chatgpt_tool from onboard_subscription(
    'chatgpt', 'ChatGPT Plus', 'monthly', 20.00, null, null,
    current_date - 12, 'provider_direct') o;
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

commit;
