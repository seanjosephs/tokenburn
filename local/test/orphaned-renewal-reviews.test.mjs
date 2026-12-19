// Tests for migration 56: the generator retires orphaned renewal reviews. [TT-091]
//
// Moving a billing anchor moves the next renewal, and the t-7 and t-1 reviews
// already raised for the old date used to stay pending: they came due and
// raised a mark, a banner and a strip badge for a renewal that no longer
// exists. Owner ruling (Sean, 2026-09-19): generate_renewal_reviews dismisses
// them on every load.
//
// What these lock down:
//   * a pending, undecided, future-dated t-7/t-1 review whose renewal_on is
//     no longer the subscription's next renewal is dismissed, and the new
//     next renewal's pair is raised in the same call;
//   * the pair that matches the next renewal stays pending;
//   * an overdue review, and one whose renewal is today, stay pending: those
//     are real unanswered renewals;
//   * an acknowledged review and a decided review stay as they are, whatever
//     their date;
//   * a plan_migration review is never touched;
//   * a kept cycle that rolls the anchor keeps its own reviews;
//   * a canceled subscription's pending undecided reviews are dismissed (migration 60);
//   * a cleared anchor retires the future reviews raised from it;
//   * strip_alerts raises no renewal mark for a retired orphan;
//   * a second run changes nothing, and so does re-running the migration.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const MIGRATION_56 = '20260701000056_retire_orphaned_renewal_reviews.sql'

const allFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()

const apply = async (db, files) => {
  for (const f of files) await db.exec(readFileSync(join(MIG, f), 'utf8'))
}

async function newStore(files) {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  await db.exec(`
    set time zone 'UTC';
    create schema if not exists auth;
    create table if not exists auth.users(id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select '${UID}'::uuid $$;
    create or replace function auth.role() returns text language sql stable
      as $$ select 'authenticated' $$;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
    end $$;`)
  await apply(db, files)
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

// A catalog tool plus its subscription, monthly, with the next renewal about
// `daysOut` days from today, then the reviews every dashboard load raises.
async function onboard(db, slug, plan, daysOut) {
  const { rows } = await db.query(`
    select tool_id, subscription_id
      from onboard_subscription($1, $2, 'monthly'::billing_cadence, 100, null, null,
                                ((current_date + $3::int) - interval '1 month')::date)`,
    [slug, plan, daysOut])
  await db.query('select generate_renewal_reviews()')
  return rows[0]
}

const generate = async (db) =>
  (await db.query('select generate_renewal_reviews() as n')).rows[0].n

// renewal_on as text so assertions never lean on a JS Date's timezone.
const reviewsOf = async (db, subscriptionId) => (await db.query(`
  select id, kind::text, status::text, decision::text, renewal_on::text as renewal_on
    from renewal_reviews where subscription_id = $1
   order by renewal_on, due_at`, [subscriptionId])).rows

const nextRenewal = async (db, subscriptionId) => (await db.query(`
  select tokenburn_next_renewal(billing_anchor, cadence)::text as d
    from subscriptions where id = $1`, [subscriptionId])).rows[0].d

// The anchor moves the way a plan edit, a restate or a reactivation moves it:
// to today, so the next renewal lands one month out.
const moveAnchorToToday = (db, subscriptionId) =>
  db.query(`update subscriptions set billing_anchor = current_date where id = $1`, [subscriptionId])

const insertReview = async (db, subscriptionId, kind, renewalOffsetDays) => (await db.query(`
  insert into renewal_reviews (subscription_id, kind, renewal_on, due_at, user_id)
  values ($1, $2::review_kind, current_date + $3::int,
          (current_date + $3::int - 7)::timestamptz, $4)
  returning id`, [subscriptionId, kind, renewalOffsetDays, UID])).rows[0].id

const statusOf = async (db, id) =>
  (await db.query(`select status::text as s from renewal_reviews where id = $1`, [id])).rows[0].s

describe('a moved anchor', () => {
  let db, sub, oldRenewal, newRenewal

  before(async () => {
    db = await newStore(allFiles())
    const o = await onboard(db, 'chatgpt', 'Pro', 11)
    sub = o.subscription_id
    oldRenewal = await nextRenewal(db, sub)
    await moveAnchorToToday(db, sub)
    newRenewal = await nextRenewal(db, sub)
  })

  test('the setup really is the bug: two pending reviews for the old date', async () => {
    assert.notEqual(oldRenewal, newRenewal)
    const rows = await reviewsOf(db, sub)
    assert.equal(rows.length, 2)
    for (const r of rows) {
      assert.equal(r.renewal_on, oldRenewal)
      assert.equal(r.status, 'pending')
    }
  })

  test('the next load dismisses the orphans and raises the new pair', async () => {
    const created = await generate(db)
    assert.equal(created, 2, 'the return value is still reviews created')
    const rows = await reviewsOf(db, sub)
    const old = rows.filter(r => r.renewal_on === oldRenewal)
    const fresh = rows.filter(r => r.renewal_on === newRenewal)
    assert.deepEqual(old.map(r => [r.kind, r.status]).sort(),
      [['t_minus_1', 'dismissed'], ['t_minus_7', 'dismissed']])
    assert.deepEqual(fresh.map(r => [r.kind, r.status]).sort(),
      [['t_minus_1', 'pending'], ['t_minus_7', 'pending']])
  })

  test('renewal_queue shows no pending row for the old date', async () => {
    const { rows } = await db.query(`
      select renewal_on::text as renewal_on from renewal_queue
       where subscription_id = $1 and status = 'pending'`, [sub])
    assert.equal(rows.length, 2)
    for (const r of rows) assert.equal(r.renewal_on, newRenewal)
  })

  test('a second run is a no-op', async () => {
    const before = await reviewsOf(db, sub)
    assert.equal(await generate(db), 0)
    assert.deepEqual(await reviewsOf(db, sub), before)
  })

  test('re-running the migration touches nothing', async () => {
    const before = await reviewsOf(db, sub)
    await apply(db, [MIGRATION_56])
    assert.equal(await generate(db), 0)
    assert.deepEqual(await reviewsOf(db, sub), before)
  })
})

describe('what is never retired', () => {
  let db, sub

  before(async () => {
    db = await newStore(allFiles())
    const o = await onboard(db, 'chatgpt', 'Pro', 20)
    sub = o.subscription_id
  })

  test('the pair matching the next renewal stays pending', async () => {
    await generate(db)
    const rows = await reviewsOf(db, sub)
    assert.equal(rows.length, 2)
    for (const r of rows) assert.equal(r.status, 'pending')
  })

  test('an overdue review stays pending', async () => {
    const id = await insertReview(db, sub, 't_minus_7', -12)
    await generate(db)
    assert.equal(await statusOf(db, id), 'pending')
  })

  test('a review whose renewal is today stays pending', async () => {
    const id = await insertReview(db, sub, 't_minus_1', 0)
    await generate(db)
    assert.equal(await statusOf(db, id), 'pending')
  })

  test('an acknowledged future mismatch stays acknowledged', async () => {
    const id = await insertReview(db, sub, 't_minus_7', 5)
    await db.query(`update renewal_reviews set status = 'acknowledged' where id = $1`, [id])
    await generate(db)
    assert.equal(await statusOf(db, id), 'acknowledged')
  })

  test('a decided future mismatch keeps its status and its decision', async () => {
    const id = await insertReview(db, sub, 't_minus_1', 5)
    await db.query(`select decide_renewal_review($1, 'cancel'::renewal_decision)`, [id])
    const was = await statusOf(db, id)
    await generate(db)
    assert.equal(await statusOf(db, id), was)
    const { rows } = await db.query(`select decision::text as d from renewal_reviews where id = $1`, [id])
    assert.equal(rows[0].d, 'cancel')
  })

  test('a plan_migration review is never touched', async () => {
    const id = await insertReview(db, sub, 'plan_migration', 9)
    await generate(db)
    assert.equal(await statusOf(db, id), 'pending')
  })

  test('the control: an undecided future mismatch beside them is retired', async () => {
    const id = await insertReview(db, sub, 't_minus_7', 6)
    await generate(db)
    assert.equal(await statusOf(db, id), 'dismissed')
  })
})

describe('the anchor roll', () => {
  test('a kept cycle that rolls the anchor keeps its own reviews', async () => {
    const db = await newStore(allFiles())
    const { subscription_id: sub } = await onboard(db, 'chatgpt', 'Pro', 20)
    // Last cycle: renewal three days ago, t-7 kept, t-1 never answered. The
    // anchor is still a month behind it, so this load rolls it forward.
    const kept = await insertReview(db, sub, 't_minus_7', -3)
    const unanswered = await insertReview(db, sub, 't_minus_1', -3)
    await db.query(`
      update subscriptions set billing_anchor = ((current_date - 3) - interval '1 month')::date
       where id = $1`, [sub])
    await db.query(`
      update renewal_reviews set decision = 'keep', decided_at = now(), status = 'acknowledged'
       where id = $1`, [kept])

    await generate(db)

    const { rows } = await db.query(
      `select (billing_anchor = current_date - 3) as rolled from subscriptions where id = $1`, [sub])
    assert.equal(rows[0].rolled, true, 'the anchor rolled to the kept renewal')
    assert.equal(await statusOf(db, kept), 'acknowledged')
    assert.equal(await statusOf(db, unanswered), 'pending', 'the just-passed cycle is not swept up')

    // The pair raised at onboarding was for a renewal the roll moved away
    // from; the pair for the rolled anchor's next renewal is pending.
    const next = await nextRenewal(db, sub)
    const pending = (await reviewsOf(db, sub))
      .filter(r => r.status === 'pending' && r.id !== unanswered)
    assert.deepEqual(pending.map(r => r.renewal_on), [next, next])
  })
})

describe('rows the generator does not derive a renewal for', () => {
  test('a canceled subscription dismisses its pending undecided reviews (migration 60)', async () => {
    const db = await newStore(allFiles())
    const { subscription_id: sub } = await onboard(db, 'chatgpt', 'Pro', 11)
    await moveAnchorToToday(db, sub)
    await db.query(`update subscriptions set status = 'canceled' where id = $1`, [sub])
    await generate(db)
    for (const r of await reviewsOf(db, sub)) assert.equal(r.status, 'dismissed')
  })

  test('a cleared anchor retires the future reviews raised from it', async () => {
    const db = await newStore(allFiles())
    const { subscription_id: sub } = await onboard(db, 'chatgpt', 'Pro', 11)
    await db.query(`update subscriptions set billing_anchor = null where id = $1`, [sub])
    assert.equal(await generate(db), 0)
    const rows = await reviewsOf(db, sub)
    assert.equal(rows.length, 2)
    for (const r of rows) assert.equal(r.status, 'dismissed')
  })
})

describe('the strip', () => {
  test('no renewal mark for a retired orphan that would have been due', async () => {
    const db = await newStore(allFiles())
    // Renewal four days out, so the t-7 review is already due. Claude Code,
    // because a tool with no live bucket (ChatGPT since migration 53) has no
    // strip row to carry a mark.
    const { subscription_id: sub } = await onboard(db, 'claude-code', 'Max', 4)
    const marked = async () => (await db.query(
      `select renewal_marked from strip_alerts where tool = 'Claude Code'`)).rows[0]?.renewal_marked ?? false
    assert.equal(await marked(), true, 'due and pending: the mark is up')
    await moveAnchorToToday(db, sub)
    await generate(db)
    assert.equal(await marked(), false, 'the anchor moved: the mark is gone')
  })
})
