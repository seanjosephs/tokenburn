-- =============================================================================
-- Tokenburn Migration 56: retire orphaned renewal reviews  [TT-091]
-- =============================================================================
-- generate_renewal_reviews raises the t-7 and t-1 review for each active
-- subscription's next renewal and never looks back. When a billing anchor
-- moves (a plan edit, a restate, a scheduled change settling, a reactivation)
-- the next renewal moves with it, and the reviews already raised for the old
-- date stay pending. They still come due and raise a renewal mark, a macOS
-- banner and a strip badge for a renewal that no longer exists.
--
-- The live case. ChatGPT's anchor moved to 2026-09-19, so its next renewal is
-- 2026-10-19, and the t-7 and t-1 reviews raised for 2026-09-30 were left
-- pending; the t-7 would have come due on 2026-09-23.
--
-- Owner ruling (Sean, 2026-09-19): the generator retires them. Self-healing,
-- one place, and it covers every way an anchor can move, including ways added
-- later. The first load after this migration dismisses the two live rows; no
-- data patch.
--
-- A review is an orphan only when ALL of these hold:
--
--   * status is 'pending' and no decision was recorded. An acknowledged or
--     decided review is Sean's record and is left alone whatever its date.
--   * kind is t_minus_7 or t_minus_1. plan_migration reviews come from the
--     client, carry their own date, and are never derived from the anchor.
--   * renewal_on is strictly after today. A pending review whose renewal is
--     today or past is a real unanswered renewal and must stay pending. This
--     is also what keeps the anchor roll safe: roll_due_billing_anchors only
--     moves an anchor to a kept renewal that has arrived, so the just-passed
--     cycle's reviews are never future-dated and never match here.
--   * the subscription is active, and renewal_on is not its next renewal.
--     "is distinct from", so a row whose anchor was cleared or whose cadence
--     became 'none' (next renewal null) has its future reviews retired too.
--
-- The return value stays "reviews created", unchanged for every caller.
--
-- Hosted Supabase stays frozen at migration 36 (never db push); this applies
-- to the local store on next start like every migration before it.
--
-- Idempotent: create or replace function only. A re-run touches zero rows,
-- and a second generate_renewal_reviews() call finds nothing left to retire.
-- =============================================================================

-- Migration 52's body with the retire step added after the settle, so the
-- next renewal it compares against already reflects a roll or a plan change
-- that landed in this same call.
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

  -- Then land any scheduled plan change whose day has come (migration 52).
  perform settle_pending_plan_changes();

  -- Then retire reviews raised for a renewal date the anchor has since moved
  -- away from (migration 56). Future-dated only: an overdue review stays.
  update renewal_reviews r
     set status = 'dismissed'
    from subscriptions s
   where s.id = r.subscription_id
     and s.status = 'active'
     and r.status = 'pending'
     and r.decision is null
     and r.kind in ('t_minus_7', 't_minus_1')
     and r.renewal_on > current_date
     and r.renewal_on is distinct from tokenburn_next_renewal(s.billing_anchor, s.cadence);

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
  'Raises the t-7 and t-1 review for each active subscription''s next renewal. Idempotent; first settles due anchor rolls, then due scheduled plan changes (migration 52), then dismisses pending, undecided, future-dated t-7/t-1 reviews whose renewal_on is no longer the subscription''s next renewal (migration 56). plan_migration reviews come from the client, not here.';
