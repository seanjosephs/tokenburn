-- -----------------------------------------------------------------------------
-- Migration 40: catalog expansion.
--
-- Two gaps closed:
--
-- (1) dashboard/src/catalog.js carried verified pricing for 17 providers while
--     tool_catalog only had presets for 14. Midjourney, OpusClip, Supabase and
--     Cloudflare had prices you could not attach to any dial.
--
-- (2) Tools a Tokenburn user plausibly pays for had no preset at all.
--
-- SOURCING. Every quota figure below was read off the vendor's own page on
-- 2026-08-24 and then adversarially re-checked against that same page; anything
-- the page did not literally state is recorded as null, never inferred. Three
-- tools (Replit, Windsurf, Vercel v0) had their PRICES confirmed but their quota
-- mechanics refuted as unsourced, so they get a manual bucket the user fills in
-- rather than an invented allotment. Ideogram and Lovable were dropped entirely:
-- Ideogram's pricing page serves a bot challenge to every automated fetch, and
-- Lovable's cited page omits 13 of its 22 priced tiers.
--
-- default_allotment stays null wherever the size is per-plan — instantiate_tool
-- creates the bucket and Settings is where you say which tier you are on.
-- -----------------------------------------------------------------------------

insert into tool_catalog (slug, provider, name, description, default_method, default_feasibility, docs_url) values
  ('elevenlabs', 'ElevenLabs', 'ElevenLabs',
   'Voice synthesis. Monthly credits that roll over up to 2 extra months (3x cap); the free tier does not roll over.',
   'manual', 'manual', 'https://elevenlabs.io/pricing'),
  ('suno', 'Suno', 'Suno',
   'Music generation. Subscription credits are strictly use-it-or-lose-it; purchased top-ups persist.',
   'manual', 'manual', 'https://suno.com/pricing'),
  ('luma', 'Luma', 'Luma Dream Machine',
   'Video generation. Monthly credits forfeited at reset; top-ups persist.',
   'manual', 'manual', 'https://lumalabs.ai/pricing'),
  ('recraft', 'Recraft', 'Recraft',
   'Image and vector generation. Monthly credits forfeited at reset; wallet top-ups persist.',
   'manual', 'manual', 'https://www.recraft.ai/docs/plans-and-billing/paid-plans'),
  ('descript', 'Descript', 'Descript',
   'Video and audio editing. Two independent monthly quotas: media minutes and AI credits.',
   'manual', 'manual', 'https://www.descript.com/pricing'),
  ('midjourney', 'Midjourney', 'Midjourney',
   'Image generation. Fast GPU time per month; Relax is unlimited on Standard and above.',
   'manual', 'manual', 'https://docs.midjourney.com'),
  ('opusclip', 'OpusClip', 'OpusClip',
   'Clip generation. Monthly processing minutes.',
   'manual', 'manual', 'https://opus.pro/pricing'),
  ('supabase-platform', 'Supabase', 'Supabase',
   'Backend platform. Pro includes a monthly compute credit that does not roll over.',
   'manual', 'manual', 'https://supabase.com/pricing'),
  ('cloudflare', 'Cloudflare', 'Cloudflare',
   'Flat plan tier with no use-it-or-lose-it quota — tracked for cost, not for a dial.',
   'manual', 'manual', 'https://www.cloudflare.com/plans'),
  ('replit', 'Replit', 'Replit',
   'Coding agent. Plan prices confirmed; credit expiry NOT stated on the pricing page, so the quota is yours to enter.',
   'manual', 'manual', 'https://replit.com/pricing'),
  ('windsurf', 'Cognition', 'Windsurf',
   'Coding IDE. windsurf.com/pricing now redirects to devin.ai/pricing; quota refreshes daily and weekly but no number is published.',
   'manual', 'manual', 'https://devin.ai/pricing'),
  ('vercel-v0', 'Vercel', 'v0',
   'UI generation. Included monthly credits roll over one month on paid plans; purchased credits expire after a year.',
   'manual', 'manual', 'https://v0.app/pricing')
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Bucket templates. maximize = "spend it before it evaporates" (a renewing
-- allotment); conserve = "do not overspend" (a prepaid wallet).
-- -----------------------------------------------------------------------------
insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit, default_allotment, reset_interval, method, feasibility, notes)
select c.id, v.label, v.kind::bucket_kind, v.reset_kind::reset_kind, v.intent::bucket_intent,
       v.feed_style::feed_style, v.unit::usage_unit, v.allot, v.reset_interval::interval,
       v.method::ingest_method, v.feasibility::feasibility, v.notes
from tool_catalog c
join (values
  -- ElevenLabs — rollover is the nuance: NOT plain use-it-or-lose-it on paid tiers.
  ('elevenlabs','monthly credits','renewing_allotment','fixed','maximize','snapshot','credits',null::numeric,'1 mon','manual','manual',
   'Unused credits roll over up to two months (balance caps at 3x the monthly quota). Anything above 3x IS forfeited, so the real signal is proximity to the cap, not "did you use this month". Rollover does not apply to Free, and is forfeited on downgrade or cancellation. Resets on the subscription anniversary, not the 1st.'),
  ('elevenlabs','top-up credits','prepaid_balance','none','conserve','snapshot','credits',null,null,'manual','manual',
   'Pay-as-you-go top-ups are separate from the monthly allowance and are not subject to the 3x rollover cap.'),

  -- Suno — strictly use-it-or-lose-it, with a daily fallback once monthly runs out.
  ('suno','monthly credits','renewing_allotment','fixed','maximize','snapshot','credits',null,'1 mon','manual','manual',
   'Subscription credits do not carry over day to day or month to month. Replenishes on the purchase anniversary including time of day, not the 1st. ~5 credits per song.'),
  ('suno','daily credits','renewing_allotment','fixed','maximize','snapshot','credits',50,'1 day','manual','manual',
   'Free tier gets 50/day. Paid users fall back to this same 50/day allowance once the monthly allotment is exhausted, until the cycle renews.'),
  ('suno','top-up credits','prepaid_balance','none','conserve','snapshot','credits',null,null,'manual','manual',
   'Purchased top-ups do not expire but require an active subscription to spend.'),

  -- Luma
  ('luma','monthly credits','renewing_allotment','fixed','maximize','snapshot','credits',null,'1 mon','manual','manual',
   'Plan credits are forfeited at reset.'),
  ('luma','top-up credits','prepaid_balance','none','conserve','snapshot','credits',null,null,'manual','manual',
   'Purchased credits persist.'),

  -- Recraft
  ('recraft','monthly credits','renewing_allotment','fixed','maximize','snapshot','credits',null,'1 mon','manual','manual',
   'Subscription credits are forfeited at reset.'),
  ('recraft','daily credits','renewing_allotment','fixed','maximize','snapshot','credits',null,'1 day','manual','manual',
   'Free-tier daily allowance.'),
  ('recraft','top-up credits','prepaid_balance','none','conserve','snapshot','credits',null,null,'manual','manual',
   'Wallet top-ups persist.'),

  -- Descript — two independent monthly quotas.
  ('descript','media minutes','renewing_allotment','fixed','maximize','snapshot','minutes',null,'1 mon','manual','manual',
   'Transcription/media minutes, separate from AI credits. Forfeited at reset.'),
  ('descript','AI credits','renewing_allotment','fixed','maximize','snapshot','credits',null,'1 mon','manual','manual',
   'Underlord AI credits, separate from media minutes. Forfeited at reset.'),
  ('descript','top-up media minutes','prepaid_balance','none','conserve','snapshot','minutes',null,null,'manual','manual',
   'Purchased minutes persist.'),
  ('descript','top-up AI credits','prepaid_balance','none','conserve','snapshot','credits',null,null,'manual','manual',
   'Purchased AI credits persist.'),

  -- Midjourney — Fast GPU time, tracked in minutes (3.3/15/30/60 hr per tier).
  ('midjourney','fast minutes','renewing_allotment','fixed','maximize','snapshot','minutes',null,'1 mon','manual','manual',
   'Fast GPU time per month: 3.3 hr Basic, 15 hr Standard, 30 hr Pro, 60 hr Mega (198/900/1800/3600 minutes). Relax mode is unlimited on Standard and above. Enter your tier''s allotment in Settings.'),

  -- OpusClip
  ('opusclip','monthly minutes','renewing_allotment','fixed','maximize','snapshot','minutes',null,'1 mon','manual','manual',
   'Processing minutes per month: 60 Free, 150 Starter, 300 Pro.'),

  -- Supabase — the compute credit is explicitly no-rollover on Pro.
  ('supabase-platform','monthly compute credit','renewing_allotment','fixed','maximize','snapshot','usd',10,'1 mon','manual','manual',
   'Pro and Team include $10/mo of compute credit. The pricing page states it does not roll over, so unspent credit is forfeited at reset.'),

  -- Prices confirmed, quota mechanics NOT stated on the vendor page.
  ('replit','monthly credits','renewing_allotment','fixed','maximize','snapshot','usd',null,'1 mon','manual','manual',
   'Core includes $25 and Pro $100 "towards most powerful models". The pricing page states NO expiry, rollover or reset policy for these credits — do not assume they are forfeited. Enter what your account actually shows.'),
  ('windsurf','usage allowance','renewing_allotment','fixed','maximize','snapshot','percent',null,'1 week','manual','manual',
   'The vendor states only that paid-plan allowance "refreshes automatically on a daily and weekly basis". No unit, no number and no expiry policy is published, so this is a manual dial. Free tier is not covered by that statement.'),
  ('vercel-v0','included monthly credits','renewing_allotment','fixed','maximize','snapshot','usd',null,'1 mon','manual','manual',
   'Free includes $5/mo, Plus and Business $30/mo per user. Unused included credits roll over for ONE month on paid plans only — Free''s $5 does not roll over.'),
  ('vercel-v0','purchased credits','prepaid_balance','none','conserve','snapshot','usd',null,null,'manual','manual',
   'Additional purchased credits expire one year after purchase.')
) as v(slug, label, kind, reset_kind, intent, feed_style, unit, allot, reset_interval, method, feasibility, notes)
  on v.slug = c.slug
where not exists (
  select 1 from catalog_bucket_templates t where t.catalog_id = c.id and t.label = v.label);
