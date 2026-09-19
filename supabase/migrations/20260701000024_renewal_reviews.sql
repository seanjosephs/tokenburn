-- =============================================================================
-- Tokenburn — Migration 24: the renewal review queue  [TT-041 step 5]
-- =============================================================================
-- Migration 21 added the charge, 22 added what it grants and what it costs in
-- arrears. This adds the only thing that makes any of it act on the world: the
-- moment before a subscription silently renews.
--
-- The whole queue derives from ONE stored fact, per Bible #34:
--
--     subscriptions.billing_anchor = the LAST date the subscription actually
--                                    billed. User-asserted. Never invented.
--
-- From that, and nothing else:
--
--     next renewal  = anchor + one cadence period
--     t-7 review    = renewal - 7 days
--     t-1 review    = renewal - 1 day
--     a KEPT renewal rolls the anchor forward one cycle
--     a NULL anchor is skipped — no review, no guess
--
-- Three date questions the spec left open, and how they are answered here.
-- Each is a place where the easy implementation would have fabricated a fact.
--
-- 1. A STALE ANCHOR. Sean's Google AI Pro anchor is 2026-06-21. Read strictly,
--    "anchor + one period" is 2026-07-21 — already in the past, so the queue
--    would raise a review for a renewal that has been and gone and never see
--    the real next one. tokenburn_next_renewal() therefore advances WHOLE
--    periods from the anchor until the date is in the future. When the anchor
--    is current (the normal case, which roll-forward maintains) that is exactly
--    anchor + one period. When it is not, the derivation degrades honestly:
--    every candidate is still anchor + N whole periods, N >= 1, and no date is
--    ever invented. Reviews already raised for the skipped cycle stay pending
--    and overdue, which is the correct signal — the cycle went unanswered.
--
--    Each candidate is measured FROM THE ANCHOR (anchor + N*interval), never by
--    chaining month-by-month. Chaining drifts: Jan 31 + 1mo = Feb 28, and
--    Feb 28 + 1mo = Mar 28, losing the 31st permanently. Measuring from the
--    anchor gives Mar 31, which is what the provider actually bills.
--
-- 2. WHEN A KEEP ROLLS THE ANCHOR. Bible #34 holds two rules that collide if
--    the roll happens at decision time: the anchor is the last date actually
--    billed, AND a kept renewal rolls it forward. Deciding "keep" at t-7 and
--    rolling immediately would make the anchor assert a charge seven days
--    before it happened — the exact fabrication the rule forbids.
--
--    So the decision and the roll are separated. decide_renewal_review()
--    records the decision only. roll_due_billing_anchors() advances the anchor
--    when the renewal date has ACTUALLY ARRIVED and a 'keep' is on record for
--    that cycle. Sean's experience is unchanged (say keep, the date rolls); the
--    stored fact just never runs ahead of reality. Generation calls the roll
--    first, so every queue refresh settles anything now due — no cron needed.
--
--    Only 'keep' rolls. 'downgrade' also bills, but at a price and plan this
--    table cannot know, and it may equally have been done BEFORE the renewal —
--    so it waits for Sean to restate the row rather than guessing which.
--
-- 3. WHAT TIME OF DAY A REVIEW IS DUE. Renewal dates are dates, not instants,
--    so due_at is midnight of (renewal - N days) in the database timezone
--    (UTC). West of UTC a review surfaces on the prior evening — early, never
--    late, which is the right direction for a warning.
--
-- Also here: `managed_via`. Bible #34 requires that App-Store-billed
-- subscriptions send Sean to iOS Settings → Subscriptions and never to the
-- provider's website. That is a rendering decision the card has to make every
-- time, so it needs a machine-readable field, not a sentence in `notes` that
-- only a human can act on. ChatGPT Pro (bought on iPhone) is backfilled to
-- 'apple_app_store'; everything else is 'provider_direct'.
--
-- Idempotent throughout: guarded types, `create table if not exists`, `add
-- column if not exists`, `create or replace` functions and view, `on conflict
-- do nothing` generation, and a backfill gated on the current value. A re-run
-- touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'review_kind') then
    -- 't_minus_7' / 't_minus_1' fire off billing_anchor. 'plan_migration' does
    -- NOT: it fires on the provider's calendar (catalog `migratesOn`, e.g.
    -- Runway Unlimited → Max on 2026-09-01) and changes the allowance SHAPE
    -- rather than the price. The catalog lives in dashboard/src/catalog.js and
    -- is not visible to SQL, so those rows are inserted by the client; the
    -- generator below deliberately raises only the two anchor-derived kinds.
    create type review_kind as enum ('t_minus_7', 't_minus_1', 'plan_migration');
  end if;
  if not exists (select 1 from pg_type where typname = 'review_status') then
    create type review_status as enum ('pending', 'acknowledged', 'dismissed');
  end if;
  if not exists (select 1 from pg_type where typname = 'renewal_decision') then
    -- Records what Sean decided. It NEVER triggers an action: a 'cancel' sets
    -- nothing on the provider and does not by itself move subscriptions.status.
    -- Sean moves that when he has actually canceled.
    create type renewal_decision as enum ('keep', 'downgrade', 'cancel', 'undecided');
  end if;
  if not exists (select 1 from pg_type where typname = 'billing_channel') then
    create type billing_channel as enum
      ('provider_direct', 'apple_app_store', 'google_play', 'other');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. subscriptions.managed_via — where cancellation actually lives
-- -----------------------------------------------------------------------------
alter table subscriptions
  add column if not exists managed_via billing_channel not null default 'provider_direct';

comment on column subscriptions.managed_via is
  'Where the subscription is billed and cancelled. apple_app_store means the review card must point at iOS Settings → Subscriptions, never the provider''s site (Bible #34).';

-- ChatGPT Pro ($100/mo, 5x Plus) was bought on Sean's iPhone: the renewal date
-- is only visible in iOS subscription settings and cancellation happens there.
--
-- Resolved through the TOOL, not through catalog_plan_id or plan text. Keying
-- on the plan id would have assumed a value nobody can confirm without reading
-- the live row, and migration 23 already proved plan text is exactly what a
-- rename does not survive. tool_catalog.slug = 'chatgpt' is stable, and
-- migration 18 locked tools.name = 'ChatGPT' as the only OpenAI display name —
-- the same join dashboard/src/subs.js resolves subscriptions through.
--
-- This is a one-time SEED, not a rule that keeps reasserting itself.
-- managed_via is user-editable afterward and the UI is the place to change it.
-- Being exact about the limit, because an earlier draft of this comment claimed
-- a guarantee it did not deliver: re-running this migration after someone has
-- set the row back to 'provider_direct' WILL re-flag it. There is no stored
-- signal that distinguishes "never seeded" from "deliberately set to the
-- default", and inventing one (a marker column, a settings row) costs more than
-- the case is worth — migrations apply once, tracked by the ledger, so this
-- only bites a deliberate re-run.
update subscriptions s
   set managed_via = 'apple_app_store'
 where s.managed_via = 'provider_direct'
   and exists (
     select 1
     from subscription_tools st
     join tools t on t.id = st.tool_id
     left join tool_catalog c on c.id = t.catalog_id
     where st.subscription_id = s.id
       and (c.slug = 'chatgpt' or t.name = 'ChatGPT')
   );

-- -----------------------------------------------------------------------------
-- 3. renewal_reviews — the decision queue
-- -----------------------------------------------------------------------------
create table if not exists renewal_reviews (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  kind            review_kind not null,
  -- The renewal this review is ABOUT. The design doc keyed uniqueness on
  -- (subscription_id, kind, due_at); storing the cycle itself is stronger, and
  -- is what makes the roll-forward query exact instead of re-deriving a date
  -- from due_at. It also means a change to the 7/1-day offsets can never
  -- duplicate a review for a cycle already answered.
  renewal_on      date not null,
  due_at          timestamptz not null,
  status          review_status not null default 'pending',
  decision        renewal_decision,
  decided_at      timestamptz,
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),

  unique (subscription_id, kind, renewal_on),
  -- A decision and its timestamp travel together or not at all.
  constraint renewal_reviews_decision_dated check (
    (decision is null) = (decided_at is null)
  )
);

comment on table renewal_reviews is
  'One row per subscription per cycle per warning. Generated from billing_anchor; records what Sean decided and never acts on it.';
comment on column renewal_reviews.renewal_on is
  'The renewal date this review warns about — anchor + N whole cadence periods. The uniqueness key, so a cycle is only ever raised once.';
comment on column renewal_reviews.due_at is
  'Midnight (DB timezone, UTC) of renewal_on minus the kind''s offset. West of UTC a review surfaces the prior evening: early, never late.';
comment on column renewal_reviews.decision is
  'What Sean decided. Purely a record — Tokenburn never cancels, downgrades, or contacts a provider.';

create index if not exists renewal_reviews_due_idx
  on renewal_reviews (due_at) where status = 'pending';
create index if not exists renewal_reviews_sub_idx  on renewal_reviews (subscription_id, renewal_on desc);
create index if not exists renewal_reviews_user_idx on renewal_reviews (user_id);

-- -----------------------------------------------------------------------------
-- 4. Row-level security — owner-scoped, same shape as migrations 4, 21 and 22
-- -----------------------------------------------------------------------------
alter table renewal_reviews enable row level security;

drop policy if exists renewal_reviews_owner on renewal_reviews;
create policy renewal_reviews_owner on renewal_reviews
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 5. tokenburn_next_renewal — the one date derivation
-- -----------------------------------------------------------------------------
-- Returns the next renewal strictly after today, or null when there is nothing
-- to derive from. Null anchor → null. cadence 'none' (a prepaid wallet, no
-- recurring charge) → null. Both are skipped honestly rather than guessed.
create or replace function tokenburn_next_renewal(p_anchor date, p_cadence billing_cadence)
returns date
language plpgsql
stable
as $$
declare
  step      interval;
  n         integer := 1;
  candidate date;
begin
  if p_anchor is null or p_cadence = 'none' then
    return null;
  end if;

  step := case p_cadence when 'annual' then interval '1 year' else interval '1 month' end;

  -- Measured from the anchor every time (see header note 1) — n * step, never
  -- a chain of single steps, so month-end anchors keep their day of month.
  loop
    candidate := (p_anchor + (n * step))::date;
    -- 600 periods is 50 years at monthly. A guard against a nonsense anchor
    -- spinning forever, not a case that occurs in real data.
    exit when candidate > current_date or n >= 600;
    n := n + 1;
  end loop;

  return candidate;
end;
$$;

comment on function tokenburn_next_renewal(date, billing_cadence) is
  'Next renewal after today: anchor + N whole cadence periods, N >= 1. Null anchor or cadence ''none'' returns null — never a guessed date.';

-- -----------------------------------------------------------------------------
-- 6. roll_due_billing_anchors — a kept renewal moves the anchor, once it happens
-- -----------------------------------------------------------------------------
-- Advances billing_anchor to a renewal that (a) Sean recorded a 'keep' for and
-- (b) has actually arrived. Never runs ahead of the calendar, so the anchor
-- keeps meaning "last date actually billed". Returns the number of rows moved.
create or replace function roll_due_billing_anchors()
returns integer
language plpgsql
as $$
declare
  rolled integer;
begin
  with due as (
    select
      r.subscription_id,
      -- max(): if several cycles were kept and the anchor is behind all of
      -- them, land on the latest one that has actually passed rather than
      -- crawling forward one refresh at a time. Both the t-7 and t-1 review of
      -- a single cycle carrying 'keep' collapses here too.
      max(r.renewal_on) as roll_to
    from renewal_reviews r
    join subscriptions s on s.id = r.subscription_id
    where r.decision = 'keep'
      and r.kind in ('t_minus_7', 't_minus_1')
      and r.renewal_on <= current_date
      and s.status = 'active'
      and s.billing_anchor is not null
      and s.billing_anchor < r.renewal_on
    group by r.subscription_id
  )
  update subscriptions s
     set billing_anchor = d.roll_to
    from due d
   where s.id = d.subscription_id;

  get diagnostics rolled = row_count;
  return rolled;
end;
$$;

comment on function roll_due_billing_anchors() is
  'Moves billing_anchor to a kept renewal once that date has arrived. Deliberately not done at decision time — that would assert a charge before it happened.';

-- -----------------------------------------------------------------------------
-- 7. generate_renewal_reviews — raise t-7 and t-1 for every live renewal
-- -----------------------------------------------------------------------------
-- Safe to call on every dashboard load: it settles any due roll first, then
-- inserts only reviews that do not exist. Returns how many were newly raised.
create or replace function generate_renewal_reviews()
returns integer
language plpgsql
as $$
declare
  created integer;
begin
  -- Roll first, so a cycle that closed since the last refresh advances the
  -- anchor before the next renewal is derived from it.
  perform roll_due_billing_anchors();

  with live as (
    select
      s.id,
      s.user_id,
      tokenburn_next_renewal(s.billing_anchor, s.cadence) as renewal_on
    from subscriptions s
    where s.status = 'active'
      and s.cadence <> 'none'
      and s.billing_anchor is not null   -- null anchor: skipped, never guessed
  ),
  wanted as (
    select
      l.id,
      l.user_id,
      l.renewal_on,
      k.kind,
      (l.renewal_on - k.lead_days)::timestamptz as due_at
    from live l
    cross join (values
      ('t_minus_7'::review_kind, 7),
      ('t_minus_1'::review_kind, 1)
    ) as k(kind, lead_days)
    where l.renewal_on is not null
  )
  insert into renewal_reviews (subscription_id, kind, renewal_on, due_at, user_id)
  select w.id, w.kind, w.renewal_on, w.due_at, w.user_id
  from wanted w
  on conflict (subscription_id, kind, renewal_on) do nothing;

  get diagnostics created = row_count;
  return created;
end;
$$;

comment on function generate_renewal_reviews() is
  'Raises the t-7 and t-1 review for each active subscription''s next renewal. Idempotent; settles due anchor rolls first. plan_migration reviews come from the client, not here.';

-- -----------------------------------------------------------------------------
-- 8. renewal_queue — what the dashboard reads
-- -----------------------------------------------------------------------------
-- Facts only, no copy: the card decides its own wording from managed_via.
-- Putting "cancel in iOS Settings" in a view would bury product copy in a
-- migration, where nobody editing the UI would ever find it.
--
-- Dropped rather than `create or replace`d. Replace cannot reshape a view — it
-- can only append columns at the end — so a re-run after any column is
-- inserted, renamed or reordered fails with "cannot change name of view
-- column". That is not hypothetical: it broke this migration's own re-run
-- during verification. Nothing depends on this view, so the drop is free and
-- it stays re-runnable no matter how the column list later changes.
drop view if exists renewal_queue;
create view renewal_queue with (security_invoker = true) as
select
  r.id                                   as review_id,
  r.kind,
  r.status,
  r.decision,
  r.due_at,
  r.renewal_on,
  r.decided_at,
  r.notes                                as review_notes,
  (r.renewal_on - current_date)          as days_until_renewal,
  (r.due_at <= now())                    as is_due,
  -- True when this review's cycle has come and gone with no decision: the
  -- warning was never answered. Surface it; do not quietly delete it.
  (r.renewal_on < current_date and r.status = 'pending') as is_overdue,
  s.id                                   as subscription_id,
  s.label,
  s.provider,
  s.price,
  s.currency,
  s.cadence,
  s.billing_anchor,
  s.managed_via,
  s.status                               as subscription_status,
  -- The card offers keep / downgrade / cancel, so it needs to know which plan
  -- it is standing on (to price the alternatives out of catalog.js) and whether
  -- the price shown is the public one or Sean's own contract figure.
  s.catalog_plan_id,
  s.is_override,
  -- The subscription's CURRENT next renewal. Differs from renewal_on exactly
  -- when this review belongs to a superseded cycle.
  tokenburn_next_renewal(s.billing_anchor, s.cadence) as next_renewal_on,
  pt.name                                as primary_tool
from renewal_reviews r
join subscriptions s on s.id = r.subscription_id
left join lateral (
  select t.name
  from subscription_tools st
  join tools t on t.id = st.tool_id
  where st.subscription_id = s.id and st.is_primary
  limit 1
) pt on true;

comment on view renewal_queue is
  'Every renewal review joined to its charge, with days_until_renewal, is_due, is_overdue and managed_via. Facts only — the card writes its own copy.';

-- -----------------------------------------------------------------------------
-- 9. decide_renewal_review — record the decision, then settle any due roll
-- -----------------------------------------------------------------------------
create or replace function decide_renewal_review(
  p_review_id uuid,
  p_decision  renewal_decision,
  p_notes     text default null
)
returns renewal_reviews
language plpgsql
as $$
declare
  result renewal_reviews;
begin
  update renewal_reviews
     set decision   = p_decision,
         decided_at = now(),
         status     = 'acknowledged',
         notes      = coalesce(p_notes, notes)
   where id = p_review_id
  returning * into result;

  if result.id is null then
    raise exception 'renewal review % not found', p_review_id;
  end if;

  -- Rolls only if the renewal has actually arrived. Deciding early records the
  -- decision and leaves the anchor alone until the date comes.
  perform roll_due_billing_anchors();

  return result;
end;
$$;

comment on function decide_renewal_review(uuid, renewal_decision, text) is
  'Records Sean''s decision on one review and settles any anchor roll now due. Records only — it never contacts a provider or changes subscription status.';

-- -----------------------------------------------------------------------------
-- 10. Seed the queue
-- -----------------------------------------------------------------------------
-- user_id is taken from each subscription row inside the generator, never from
-- `default auth.uid()`: this runs as the migration role with no JWT claim, so
-- the default would resolve to null — the gotcha migrations 14, 20 and 21 hit.
select generate_renewal_reviews();
