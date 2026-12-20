-- Migration 67: Sync stale subscription labels and linked tools.plan.
--
-- When a Google subscription switched from AI Pro / AI Plus to AI Ultra (or
-- back), presetDraft previously kept seeded parenthetical labels like
-- "Google AI Pro (5TB)" and defaultPlanName dropped the 5x / 20x tier suffix.
-- Fix those mismatched labels as an in-place 'correction' (so the open period
-- keeps its history without forking a bogus price_change row), then align
-- active linked tools.plan with their subscription's label.

update public.subscriptions
   set label = case
         when lower(provider) = 'google' and catalog_plan_id = 'ultra20' then 'Google AI Ultra 20×'
         when lower(provider) = 'google' and catalog_plan_id = 'ultra5'  then 'Google AI Ultra 5×'
         when lower(provider) = 'google' and catalog_plan_id = 'pro'     then 'Google AI Pro'
         when lower(provider) = 'google' and catalog_plan_id = 'plus'    then 'Google AI Plus'
         else label
       end,
       edit_intent = 'correction'
 where lower(provider) = 'google'
   and (
     (catalog_plan_id = 'ultra20' and (label ilike '%AI Pro%' or label ilike '%AI Plus%' or label = 'Google AI Ultra'))
     or (catalog_plan_id = 'ultra5' and (label ilike '%AI Pro%' or label ilike '%AI Plus%' or label = 'Google AI Ultra'))
     or (catalog_plan_id = 'pro' and (label ilike '%AI Ultra%' or label ilike '%AI Plus%'))
     or (catalog_plan_id = 'plus' and (label ilike '%AI Pro%' or label ilike '%AI Ultra%'))
   );

update public.tools t
   set plan = trim(s.label)
  from public.subscription_tools st
  join public.subscriptions s on s.id = st.subscription_id
 where st.tool_id = t.id
   and s.status = 'active'
   and trim(coalesce(s.label, '')) <> ''
   and t.plan is distinct from trim(s.label);
