// Catalog onboarding, proved for the whole price catalog against the real schema.
//
// The claim under test: pick a plan in the Add form and the charge is stored at
// the catalog's figure for the period chosen, on the right cadence, with the
// catalog snapshot date beside it, and every renewal review follows from the
// last-billed date and nothing else. One hand-picked plan passing says little,
// so the first suite adds every priced plan of every provider, monthly and
// yearly, through every catalog card that can reach it, and reads the result
// back out of the store. The second suite walks the same paths through time.
//
// How the calls are built. The dashboard's own pure builders are imported and
// reused (onboardDraftMissing, creditGrantInsertPayload, restateDraft,
// restatePlanArgs, indexSubscriptions and the rest). The Add form's handlers
// are inline in app.js, which mounts the UI on import and cannot be loaded
// here, so they are transcribed below and the first test pins the source lines
// they were copied from. Every call then goes through local/src/postgrest.mjs,
// the same dispatcher the running app talks to.
//
// Prices. No figure is written in this file. Every expected charge is read out
// of dashboard/src/catalog.js at run time, and the plan counts are derived from
// it and printed, so a catalog edit changes what is swept without a test edit.
//
// Dates. The store runs in UTC and every date here is a 'YYYY-MM-DD' string
// handled with UTC arithmetic, so the process time zone cannot move a result.
// The first suite runs on the real clock and takes "today" from the store. The
// second pins the store's clock (PGlite reads it from Date.now) to fixed days
// in 2027 and 2028, which is the only way to watch a renewal date arrive.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Schema, buildGet, buildInsert, buildPatch, buildRpc } from '../src/postgrest.mjs'
import { CATALOG, planOptions, catalogAsOf, planMeta, purchasablePlans,
         defaultPlanName } from '../../dashboard/src/catalog.js'
import { onboardDraftMissing, validateCreditEntry, creditGrantInsertPayload,
         indexSubscriptions, toolIdsForClientSub, planMonthlyPrice, monthlyCommitmentForSub,
         priceProvenance, needsRestatement, planActionState, restateDraft, restatePlanArgs,
         restateOutcome, numOrNull, poolForPurchase } from '../../dashboard/src/subs.js'
import { mergeBucketRows, groupByTool, subscriptionsOf, creditsAtRisk, isCustomTool,
         isResetCreditsBucket } from '../../dashboard/src/derive.js'
import { computeAppServerReadings } from '../../helper/src/readers/codex-app-server.mjs'
import { buildRow } from '../../helper/src/rows.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const APP_JS = join(REPO, 'dashboard', 'src', 'app.js')
const UID = '00000000-0000-4000-8000-000000000001'

async function newStore() {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  await db.exec(`
    set time zone 'UTC';
    create schema if not exists auth;
    create table if not exists auth.users(id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select coalesce(nullif(current_setting('test.uid', true), ''), '${UID}')::uuid $$;
    create or replace function auth.role() returns text language sql stable
      as $$ select 'authenticated' $$;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
    end $$;`)
  for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIG, f), 'utf8'))
  }
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

// The store as the dashboard sees it. server.mjs hands a DATE back as Postgres
// wrote it and sends every row through JSON, so a date is 'YYYY-MM-DD' and a
// timestamp is an ISO string by the time client code reads it. Both happen
// here too, or the dashboard helpers would be fed shapes they never meet.
const PARSERS = { parsers: { 1082: v => v } }
const wire = rows => JSON.parse(JSON.stringify(rows))

async function openStore() {
  const db = await newStore()
  const schema = await Schema.load(db)
  const run = async ({ sql, bind }) => wire((await db.query(sql, bind, PARSERS)).rows)
  let users = 100
  return {
    sql: async (text, bind = []) => wire((await db.query(text, bind, PARSERS)).rows),
    // Tools are unique per (user, catalog, name), so each onboarding gets a
    // user of its own. The auth.uid() stub reads this setting.
    as: uid => db.query(`select set_config('test.uid', $1, false)`, [uid]),
    newUser: async () => {
      const uid = `00000000-0000-4000-8000-${String(++users).padStart(12, '0')}`
      await db.query(`insert into auth.users(id, email) values ($1, $2)`, [uid, `${users}@local`])
      return uid
    },
    rpc: async (fn, args = {}) => run(await buildRpc(db, fn, args)),
    get: (rel, qs = 'select=*') => run(buildGet(schema, rel, new URLSearchParams(qs))),
    insert: (rel, body) => run(buildInsert(schema, rel, body, { returning: true })),
    patch: (rel, body, qs) => run(buildPatch(schema, rel, body, new URLSearchParams(qs), { returning: true })),
    today: async () => wire((await db.query(`select current_date::text d`)).rows)[0].d,
    // Postgres keeps an idle timer armed. Left open, a store whose clock was
    // pinned ahead re-arms it forever once the real clock is back.
    close: () => db.close(),
  }
}

// --- Calendar arithmetic on 'YYYY-MM-DD', all of it in UTC -------------------
// An independent statement of the rule migration 24 states in SQL: a cycle is
// measured from the anchor in whole months, and a day the target month does
// not have falls back to that month's last day.
const pad = n => String(n).padStart(2, '0')
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const addDays = (day, n) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const addMonths = (day, n) => {
  const [y, m, d] = day.split('-').map(Number)
  const at = y * 12 + (m - 1) + n
  const ty = Math.floor(at / 12), tm = (at % 12) + 1
  return `${ty}-${pad(tm)}-${pad(Math.min(d, daysIn(ty, tm)))}`
}
const cycleMonths = cadence => (cadence === 'annual' ? 12 : 1)
const nextRenewalAfter = (anchor, cadence, today) => {
  for (let n = 1; ; n++) {
    const candidate = addMonths(anchor, n * cycleMonths(cadence))
    if (candidate > today) return candidate
  }
}
const midnight = day => `${day}T00:00:00.000Z`
const dayOf = v => (v == null ? null : String(v).slice(0, 10))

// --- The Add form, transcribed from app.js -----------------------------------
// openOnboard seeds the draft, the Plan select rewrites the plan fields and
// always returns the cycle to monthly, the Billed buttons set the cadence, and
// submitOnboard turns the draft into the RPC arguments.
const pickPlan = (c, p) => ({
  attachMode: false,
  attachSubId: '',
  planId: p.id,
  planLabel: p ? defaultPlanName(c.provider, p, c.name) : '',
  cadence: 'monthly',
  priceEdit: false,
  price: p?.price != null ? String(p.price) : '',
  priceYr: p?.priceYr != null ? String(p.priceYr) : '',
  lastBilled: '',
  dontKnow: false,
  managedVia: '',
})
const pickCadence = (d, v) => ({ ...d, cadence: v, ...(v === 'none' ? { lastBilled: '', dontKnow: false } : {}) })
const onboardArgs = (c, d) => {
  const price = d.cadence === 'none' ? null
    : (d.cadence === 'annual' ? d.priceYr : d.price) === '' ? null
    : Number(d.cadence === 'annual' ? d.priceYr : d.price)
  return {
    p_slug: c.slug,
    p_plan_label: (d.planLabel || c.name).trim(),
    p_cadence: d.cadence,
    p_price: price,
    p_plan_catalog_id: d.planId || null,
    p_catalog_as_of: d.planId ? catalogAsOf(c.provider, d.planId) : null,
    p_billing_anchor: d.dontKnow ? null : (d.lastBilled || null),
    p_managed_via: d.managedVia || 'provider_direct',
  }
}
// The lines above, as they stand in app.js. Whitespace and quote style aside,
// each must still be there, or the transcription has gone stale.
const ADD_FORM_SOURCE = [
  `planLabel: p ? defaultPlanName(c.provider, p, c.name) : "",`,
  `cadence: "monthly",`,
  `price: p?.price!=null ? String(p.price) : "",`,
  `priceYr: p?.priceYr!=null ? String(p.priceYr) : "" }));`,
  `setOnboardDraft(prev=>({...prev, cadence:v, ...(v==="none"?{lastBilled:"", dontKnow:false}:{})}))`,
  `const price = d.cadence === "none" ? null`,
  `: (d.cadence === "annual" ? d.priceYr : d.price) === "" ? null`,
  `: Number(d.cadence === "annual" ? d.priceYr : d.price);`,
  `p_plan_label: (d.planLabel || c.name).trim(),`,
  `p_cadence: d.cadence,`,
  `p_price: price,`,
  `p_plan_catalog_id: d.planId || null,`,
  `p_catalog_as_of: d.planId ? catalogAsOf(c.provider, d.planId) : null,`,
  `p_billing_anchor: d.dontKnow ? null : (d.lastBilled || null),`,
  `p_managed_via: d.managedVia || "provider_direct",`,
  `sb.rpc("onboard_tool_on_subscription", { p_slug: c.slug, p_subscription_id: d.attachSubId, });`,
]

// --- The Credits drawer, transcribed from app.js -----------------------------
// Whether the "add credits" band shows for a row, and which of the row's pools
// its Add button writes the grant to.
const canPurchase = pools => !pools.length || pools.some(b => b.purchasable)
const CREDITS_SOURCE = [
  `const canPurchase = !subBalanceBuckets.length || subBalanceBuckets.some((b) => b.purchasable);`,
  `let bucket = poolForPurchase(subBalanceBuckets);`,
  `.select("id,unit").in("tool_id", toolIds).eq("purchasable", true).limit(1);`,
  `if (prior?.length) bucket = { bucket_id: prior[0].id, unit: prior[0].unit };`,
  `const unit = checked.value.creditValue == null ? "usd" : "credits";`,
  `label: unit === "usd" ? "usage credits" : "purchased credits",`,
  `kind: "prepaid_balance", reset_kind: "none", intent: "conserve", feed_style: "snapshot", unit, rollover: true, purchasable: true,`,
  `const { error } = await sb.from("credit_grants").insert(payload);`,
  `const { error } = await sb.from("limit_buckets").update({ rollover: nextRollover }).eq("id", b.bucket_id);`,
  `remaining_amount: remaining, via: "manual", confidence: "manual",`,
  `granted_on: new Date().toISOString().slice(0, 10), amount: pend.amount, unit: pend.unit, cost: null,`,
]
const squash = text => text.replace(/\/\/[^\n]*\n/g, '\n').replace(/\s+/g, '').replace(/'/g, '"')
const assertStillInApp = lines => {
  const source = squash(readFileSync(APP_JS, 'utf8'))
  for (const line of lines) assert.ok(source.includes(squash(`${line}\n`)), `app.js no longer contains: ${line}`)
}

// Fill the form the way a person does and press Add. Refuses to submit a draft
// the real form would have kept disabled.
async function addFromCatalog(store, c, p, { period = 'monthly', lastBilled = '', dontKnow = false } = {}) {
  let draft = pickPlan(c, p)
  if (period !== 'monthly') draft = pickCadence(draft, period)
  if (period !== 'none') draft = { ...draft, lastBilled: dontKnow ? '' : lastBilled, dontKnow }
  draft = { ...draft, managedVia: 'provider_direct' }
  assert.deepEqual(onboardDraftMissing(draft), [], `${c.slug} / ${p.id}: the form would not let this through`)
  const uid = await store.newUser()
  await store.as(uid)
  const [row] = await store.rpc('onboard_subscription', onboardArgs(c, draft))
  return { uid, c, p, period, draft, anchor: draft.lastBilled || null, toolId: row.tool_id, subId: row.subscription_id }
}

// What app.js load() does on every open: settle the queue, then read it.
async function openDashboard(store, uid) {
  await store.as(uid)
  await store.rpc('generate_renewal_reviews')
}
const queueOf = (store, subId) =>
  store.get('renewal_queue', `select=*&subscription_id=eq.${subId}&order=renewal_on.asc,due_at.asc`)
const subOf = async (store, subId) => (await store.get('subscriptions', `select=*&id=eq.${subId}`))[0]
const periodsOf = (store, subId) => store.sql(
  `select label, catalog_plan_id, price, cadence, reason, started_on, ended_on
     from subscription_periods where subscription_id = $1 order by started_on`, [subId])

// The Settings row's renewal date is computed in the browser, not read from
// the queue, and the always-on plan actions find their reviews by that date.
// The function is self-contained, so it is lifted out of app.js and run as is.
function dashboardNextRenewal() {
  const m = readFileSync(APP_JS, 'utf8')
    .match(/function tokenburnNextRenewal\(billingAnchor, cadence, today\)\{[\s\S]*?\n\}/)
  assert.ok(m, 'app.js no longer defines tokenburnNextRenewal(billingAnchor, cadence, today) as a standalone function')
  const fn = new Function(`${m[0]}; return tokenburnNextRenewal`)()
  // It reads the calendar day off local getters, so hand it local noon of the
  // store's day: the same day in every time zone.
  return (anchor, cadence, today) => {
    const [y, mo, d] = today.split('-').map(Number)
    const r = fn(anchor, cadence, new Date(y, mo - 1, d, 12))
    return r ? r.toISOString().slice(0, 10) : null
  }
}

// --- Reading the catalog -----------------------------------------------------
const kindOf = p => (p.metered ? 'metered'
  : p.priceUnpublished ? 'unpublished'
  : p.price === 0 ? 'free'
  : typeof p.price === 'number' && p.price > 0 ? 'priced'
  : 'unclassified')
const periodsFor = p => ['monthly', ...(p.priceYr != null ? ['annual'] : [])]
const chargeFor = (p, period) => (period === 'annual' ? p.priceYr : p.price)
// Which CATALOG entry a tool_catalog row's provider resolves to. catalog.js
// keeps its alias table private, so identity of the plan list is the test.
const catalogKeyFor = provider => Object.keys(CATALOG).find(k => CATALOG[k].plans === planOptions(provider)) ?? null
const PROVIDERS = Object.keys(CATALOG)
const tagOf = j => `${j.c.slug} / ${j.p.id} / ${j.period}`

// =============================================================================
// Suite 1: the whole catalog, on the real clock
// =============================================================================
describe('every plan in the catalog, added from its card', () => {
  let store, today, catalog, shownRenewal
  const jobs = []            // one per onboarding attempted
  const state = {}           // the store, read back once after the sweep
  // Last-billed dates a few days to three weeks back. Never more than 20: a
  // month is at least 28 days, so anchor + one cycle stays ahead of today even
  // if the run straddles midnight UTC.
  const DAYS_BACK = [1, 3, 6, 10, 15, 20]

  before(async () => {
    store = await openStore()
    today = await store.today()
    shownRenewal = dashboardNextRenewal()
    catalog = await store.get('tool_catalog', 'select=slug,name,provider&order=slug.asc')

    let n = 0
    const plan = (group, c, p, opts) => jobs.push({ group, c, p, key: catalogKeyFor(c.provider), ...opts })
    for (const c of catalog) {
      for (const p of planOptions(c.provider)) {
        const lastBilled = () => addDays(today, -DAYS_BACK[n++ % DAYS_BACK.length])
        const kind = kindOf(p)
        if (kind === 'priced') {
          for (const period of periodsFor(p)) plan('priced', c, p, { period, lastBilled: lastBilled() })
          // One of each priced plan's cards also goes in with "don't know".
          if (p === planOptions(c.provider).find(x => kindOf(x) === 'priced')) plan('undated', c, p, { period: 'monthly', dontKnow: true })
        } else if (kind === 'free') {
          plan('free-dated', c, p, { period: 'monthly', lastBilled: lastBilled() })
          plan('free-undated', c, p, { period: 'monthly', dontKnow: true })
        } else if (kind === 'metered') {
          plan('metered-prepaid', c, p, { period: 'none' })
          plan('metered-monthly', c, p, { period: 'monthly', dontKnow: true })
        } else if (kind === 'unpublished') {
          plan('unpublished', c, p, { period: 'monthly', lastBilled: lastBilled() })
        }
      }
    }
    // A failed add is kept on the job and reported by the test that owns it,
    // so one bad plan cannot take the whole sweep down in a hook.
    for (const j of jobs) {
      try { Object.assign(j, await addFromCatalog(store, j.c, j.p, j)) }
      catch (e) { j.error = e.message }
    }

    await openDashboard(store, UID)

    const by = (rows, col) => rows.reduce((m, r) => m.set(r[col], [...(m.get(r[col]) || []), r]), new Map())
    state.subs = new Map((await store.get('subscriptions')).map(s => [s.id, s]))
    state.tools = new Map((await store.get('tools', 'select=id,name,provider,plan,is_active,user_id')).map(t => [t.id, t]))
    state.links = by(await store.get('subscription_tools'), 'subscription_id')
    state.queue = by(await store.get('renewal_queue'), 'subscription_id')
    state.periods = by(await store.sql(
      `select subscription_id, price, cadence, reason, started_on, ended_on from subscription_periods`), 'subscription_id')
  })

  const jobsIn = (group, key) => jobs.filter(j => j.group === group && (key == null || j.key === key))

  // What every onboarding must leave behind, whatever the plan costs.
  function checkStored(j, { price, cadence, anchor }) {
    const tag = tagOf(j)
    assert.equal(j.error, undefined, `${tag}: the add failed`)
    const sub = state.subs.get(j.subId)
    assert.ok(sub, `${tag}: no subscription row`)
    if (price === null) assert.equal(sub.price, null, `${tag}: a price was stored where the catalog publishes none`)
    else {
      assert.notEqual(sub.price, null, `${tag}: no price stored`)
      assert.equal(Number(sub.price), price, `${tag}: stored charge`)
    }
    assert.equal(sub.cadence, cadence, `${tag}: cadence`)
    assert.equal(sub.billing_anchor, anchor, `${tag}: billing anchor`)
    assert.equal(sub.catalog_plan_id, j.p.id, `${tag}: catalog plan id`)
    assert.equal(sub.is_override, false, `${tag}: a catalog plan is not an override`)
    assert.equal(sub.catalog_as_of, planMeta(j.c.provider, j.p).verifiedOn, `${tag}: catalog snapshot date`)
    assert.match(sub.catalog_as_of, /^\d{4}-\d{2}-\d{2}$/, `${tag}: catalog snapshot date is a date`)
    assert.equal(sub.status, 'active', `${tag}: status`)
    assert.equal(sub.provider, j.c.provider, `${tag}: provider`)
    assert.equal(sub.label, j.draft.planLabel, `${tag}: plan name`)
    assert.equal(sub.managed_via, 'provider_direct', `${tag}: billed through`)
    assert.equal(sub.user_id, j.uid, `${tag}: owner`)

    const tool = state.tools.get(j.toolId)
    assert.ok(tool, `${tag}: no tool row`)
    assert.equal(tool.plan, sub.label, `${tag}: the tool carries the plan it was added on`)
    assert.equal(tool.name, j.c.name, `${tag}: tool name`)
    assert.equal(tool.is_active, true, `${tag}: tool is live`)
    const links = state.links.get(j.subId) || []
    assert.equal(links.length, 1, `${tag}: one tool behind the charge`)
    assert.equal(links[0].tool_id, j.toolId, `${tag}: linked tool`)
    assert.equal(links[0].is_primary, true, `${tag}: the only tool fronts the charge`)

    // The cost history opens with the same figure, or True Cost starts wrong.
    const periods = state.periods.get(j.subId) || []
    assert.equal(periods.length, 1, `${tag}: one opening period`)
    assert.equal(periods[0].reason, 'initial', `${tag}: opening period`)
    assert.equal(periods[0].ended_on, null, `${tag}: the opening period is open`)
    assert.equal(periods[0].cadence, cadence, `${tag}: period cadence`)
    assert.equal(periods[0].price === null ? null : Number(periods[0].price), price, `${tag}: period price`)
    // The history starts on the last-billed date, or today when none is known
    // (tomorrow, if the sweep ran across midnight UTC).
    if (anchor) assert.equal(periods[0].started_on, anchor, `${tag}: period start`)
    else assert.ok([today, addDays(today, 1)].includes(periods[0].started_on), `${tag}: period start ${periods[0].started_on}`)
    return sub
  }

  const noReviews = j => assert.deepEqual((state.queue.get(j.subId) || []).map(r => `${r.kind} ${r.renewal_on}`), [],
    `${tagOf(j)}: renewal reviews raised`)

  after(() => store.close())

  test('the Add form is still built the way this file transcribes it', () => {
    assertStillInApp(ADD_FORM_SOURCE)
  })

  test('every plan is priced, free, metered or unpublished, and a yearly price is a yearly total', () => {
    for (const key of PROVIDERS) {
      const entry = CATALOG[key]
      assert.match(String(entry.verifiedOn), /^\d{4}-\d{2}-\d{2}$/, `${key}: verifiedOn`)
      assert.equal(new Set(entry.plans.map(p => p.id)).size, entry.plans.length, `${key}: plan ids are unique`)
      for (const p of entry.plans) {
        const tag = `${key} / ${p.id}`
        assert.notEqual(kindOf(p), 'unclassified', `${tag}: neither priced, free, metered nor unpublished`)
        if (kindOf(p) !== 'priced') {
          assert.equal(p.priceYr, undefined, `${tag}: a yearly price on a plan with no monthly charge`)
          continue
        }
        if (p.priceYr == null) continue
        assert.equal(typeof p.priceYr, 'number', `${tag}: priceYr`)
        // A yearly total is more than one month and never more than twelve.
        // A figure at or under the monthly price is a per-month rate filed
        // in the yearly field, which would be stored as the whole year.
        assert.ok(p.priceYr > p.price, `${tag}: priceYr ${p.priceYr} is not above the monthly ${p.price}`)
        assert.ok(p.priceYr <= p.price * 12 + 1e-9, `${tag}: priceYr ${p.priceYr} is above twelve months at ${p.price}`)
      }
    }
  })

  test('every provider has a card that reaches it, and every card has a price list', () => {
    const reached = new Set()
    for (const c of catalog) {
      const key = catalogKeyFor(c.provider)
      assert.ok(key, `${c.slug}: provider "${c.provider}" resolves to no catalog entry, so its card offers no plans`)
      reached.add(key)
    }
    assert.deepEqual(PROVIDERS.filter(k => !reached.has(k)), [], 'providers no catalog card can add')
  })

  describe('priced plans: charge, cadence, provenance and renewal reviews', () => {
    for (const key of PROVIDERS) {
      test(key, t => {
        const mine = jobsIn('priced', key)
        const want = CATALOG[key].plans.filter(p => kindOf(p) === 'priced')
        if (!want.length) return t.diagnostic(`${key}: no priced plans`)
        assert.ok(mine.length > 0, `${key}: priced plans exist but none was added`)

        for (const j of mine) {
          const tag = tagOf(j)
          const charge = chargeFor(j.p, j.period)
          assert.equal(typeof charge, 'number', `${tag}: the catalog has no figure for this period`)
          const sub = checkStored(j, { price: charge, cadence: j.period, anchor: j.anchor })

          // Read back the way Settings does: the price is the catalog's, and
          // a year is shown as its twelfth.
          const source = priceProvenance({ server: sub, plan: j.p, meta: planMeta(j.c.provider, j.p), cadence: sub.cadence })
          assert.equal(source.source, 'catalog', `${tag}: Settings would not call this the catalog price`)
          assert.equal(source.catalogPrice, charge, `${tag}: the catalog figure Settings compares against`)
          assert.equal(planMonthlyPrice(sub), j.period === 'annual' ? j.p.priceYr / 12 : j.p.price, `${tag}: monthly figure shown`)

          // One cycle on from the last-billed date, clamped to the month's end.
          const renewal = addMonths(j.anchor, cycleMonths(j.period))
          assert.ok(renewal > today, `${tag}: the fixture's anchor is too old`)
          assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, today), renewal, `${tag}: renewal date Settings computes`)
          const reviews = state.queue.get(j.subId) || []
          assert.deepEqual(reviews.map(r => r.kind).sort(), ['t_minus_1', 't_minus_7'], `${tag}: one 7-day and one 1-day review`)
          for (const r of reviews) {
            const lead = r.kind === 't_minus_7' ? 7 : 1
            assert.equal(r.renewal_on, renewal, `${tag}: ${r.kind} is about the next renewal`)
            assert.equal(r.next_renewal_on, renewal, `${tag}: next renewal in the queue`)
            assert.equal(r.due_at, midnight(addDays(renewal, -lead)), `${tag}: ${r.kind} due date`)
            assert.equal(r.status, 'pending', `${tag}: ${r.kind} status`)
            assert.equal(r.decision, null, `${tag}: ${r.kind} carries no decision`)
            assert.equal(Number(r.price), charge, `${tag}: charge on the review card`)
            assert.equal(r.cadence, j.period, `${tag}: cadence on the review card`)
            assert.equal(r.catalog_plan_id, j.p.id, `${tag}: plan on the review card`)
            assert.equal(r.is_override, false, `${tag}: override flag on the review card`)
            assert.equal(r.primary_tool, j.c.name, `${tag}: tool on the review card`)
            assert.equal(r.subscription_status, 'active', `${tag}: status on the review card`)
          }
        }

        // Nothing in this provider's price list was skipped.
        const cards = catalog.filter(c => catalogKeyFor(c.provider) === key)
        const expected = cards.length * want.reduce((n, p) => n + periodsFor(p).length, 0)
        assert.equal(mine.length, expected, `${key}: plan-periods added`)
        t.diagnostic(`${key}: ${want.length} priced plans, ${want.reduce((n, p) => n + periodsFor(p).length, 0)} plan-periods, ` +
          `through ${cards.length} card${cards.length === 1 ? '' : 's'} (${cards.map(c => c.slug).join(', ')})`)
      })
    }
  })

  test('the sweep covered the whole catalog: counts', t => {
    const priced = PROVIDERS.flatMap(k => CATALOG[k].plans.filter(p => kindOf(p) === 'priced').map(p => [k, p]))
    const periods = priced.reduce((n, [, p]) => n + periodsFor(p).length, 0)
    const swept = jobsIn('priced')
    const sweptPlans = new Set(swept.map(j => `${j.key}/${j.p.id}`))
    const sweptPeriods = new Set(swept.map(j => `${j.key}/${j.p.id}/${j.period}`))
    const providers = new Set(swept.map(j => j.key))
    const failed = swept.filter(j => j.error)
    const summary = `${providers.size} providers with priced plans (of ${PROVIDERS.length} in the catalog), ` +
      `${sweptPlans.size} priced plans, ${sweptPeriods.size} plan-periods ` +
      `(${swept.filter(j => j.period === 'monthly').length} monthly and ${swept.filter(j => j.period === 'annual').length} yearly onboardings, ` +
      `${swept.length} in all through ${catalog.length} catalog cards)`
    t.diagnostic(`swept ${summary}`)
    const closed = swept.filter(j => planMeta(j.c.provider, j.p).availability !== 'open')
    t.diagnostic(`of those, ${new Set(closed.map(j => `${j.key}/${j.p.id}`)).size} priced plan(s) are legacy or retired and the Add form still lists them: ` +
      ([...new Set(closed.map(j => `${j.key}/${j.p.id}`))].join(', ') || 'none'))
    t.diagnostic(`also added: ${jobsIn('free-dated').length} free plans with a date, ${jobsIn('free-undated').length} without, ` +
      `${jobsIn('undated').length} priced plans with no date, ${jobsIn('metered-prepaid').length} metered plans as prepaid, ` +
      `${jobsIn('metered-monthly').length} left on monthly, ${jobsIn('unpublished').length} with an unpublished price`)
    assert.equal(sweptPlans.size, priced.length, `priced plans swept: ${summary}`)
    assert.equal(sweptPeriods.size, periods, `plan-periods swept: ${summary}`)
    assert.deepEqual(failed.map(j => `${tagOf(j)}: ${j.error}`), [], `onboardings that failed: ${summary}`)
    assert.ok(sweptPlans.size > 0 && sweptPeriods.size >= sweptPlans.size, summary)
  })

  test('the snapshot date recorded is the date that plan was verified', () => {
    // A plan may carry its own verifiedOn (catalog.js, "provenance is now per
    // row"), resolved by planMeta. catalog_as_of exists so a later refresh can
    // tell a stale row from a deliberately different one, which only works if
    // it names the sweep that actually confirmed this plan's price.
    const wrong = new Set(jobsIn('priced').filter(j => !j.error)
      .filter(j => state.subs.get(j.subId).catalog_as_of !== planMeta(j.c.provider, j.p).verifiedOn)
      .map(j => `${j.key}/${j.p.id} (stored ${state.subs.get(j.subId).catalog_as_of}, verified ${planMeta(j.c.provider, j.p).verifiedOn})`))
    assert.equal(wrong.size, 0, `${wrong.size} plans recorded the provider's date over their own: ${[...wrong].join(', ')}`)
  })

  test('a free plan: a charge of zero, counted as nothing', () => {
    const mine = [...jobsIn('free-dated'), ...jobsIn('free-undated')]
    assert.ok(mine.length > 0, 'the catalog has free plans')
    for (const j of mine) {
      const sub = checkStored(j, { price: 0, cadence: 'monthly', anchor: j.anchor })
      // Zero, not null: a free plan is a known price, not a missing one.
      assert.equal(planMonthlyPrice(sub), 0, `${tagOf(j)}: monthly figure`)
      assert.equal(monthlyCommitmentForSub(sub, null), 0, `${tagOf(j)}: monthly commitment`)
    }
    for (const j of jobsIn('free-undated')) noReviews(j)
  })

  test('a free plan given a last-billed date still raises no renewal review', () => {
    // The form demands a date or "don't know" even for a $0 plan. Nothing is
    // charged at the end of a free cycle, so there is nothing to decide.
    for (const j of jobsIn('free-dated')) {
      assert.equal(j.error, undefined, tagOf(j))
      noReviews(j)
    }
  })

  test('a plan added with no last-billed date: the price is kept and nothing is invented', () => {
    const mine = jobsIn('undated')
    assert.equal(mine.length, catalog.filter(c => planOptions(c.provider).some(p => kindOf(p) === 'priced')).length,
      'one undated plan per card that has a priced plan')
    for (const j of mine) {
      const sub = checkStored(j, { price: j.p.price, cadence: 'monthly', anchor: null })
      noReviews(j)
      assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, today), null, `${tagOf(j)}: Settings shows no renewal date`)
    }
  })

  test('a metered or API plan: no price is made up', () => {
    const prepaid = jobsIn('metered-prepaid')
    assert.ok(prepaid.length > 0, 'the catalog has metered plans')
    for (const j of prepaid) {
      const sub = checkStored(j, { price: null, cadence: 'none', anchor: null })
      noReviews(j)
      const source = priceProvenance({ server: sub, plan: j.p, meta: planMeta(j.c.provider, j.p), cadence: sub.cadence })
      assert.equal(source.catalogPrice, null, `${tagOf(j)}: Settings claims a catalog price`)
      assert.equal(planMonthlyPrice(sub), null, `${tagOf(j)}: a monthly figure was shown`)
      assert.equal(monthlyCommitmentForSub(sub, null), 0, `${tagOf(j)}: a prepaid wallet is no monthly commitment`)
    }
    // Left on the form's default of Monthly, the empty price box is still
    // "not known", never zero.
    for (const j of jobsIn('metered-monthly')) {
      const sub = checkStored(j, { price: null, cadence: 'monthly', anchor: null })
      noReviews(j)
      assert.equal(planMonthlyPrice(sub), null, `${tagOf(j)}: a monthly figure was shown`)
    }
  })

  test('a plan whose price the vendor does not publish: no price is made up', t => {
    const mine = jobsIn('unpublished')
    t.diagnostic(`${mine.length} unpublished-price onboarding(s): ${mine.map(tagOf).join(', ') || 'none in the catalog'}`)
    for (const j of mine) {
      const sub = checkStored(j, { price: null, cadence: 'monthly', anchor: j.anchor })
      const source = priceProvenance({ server: sub, plan: j.p, meta: planMeta(j.c.provider, j.p), cadence: sub.cadence })
      assert.equal(source.source, 'yours', `${tagOf(j)}: the price can only be the owner's`)
      assert.equal(source.catalogPrice, null, `${tagOf(j)}: Settings claims a catalog price`)
      assert.equal(planMonthlyPrice(sub), null, `${tagOf(j)}: a monthly figure was shown`)
    }
  })
})

// =============================================================================
// Suite 2: one store on a pinned clock, walked forward through 2027 and 2028
// =============================================================================
describe('renewals, plan changes and credits over time', () => {
  let store, cards, shownRenewal
  const realNow = Date.now
  let pinned = -Infinity
  // Noon UTC unless said otherwise, so the store's date is the day named
  // whatever zone this runs in. Forward only: the tests below are in calendar
  // order, and a clock that steps back under a live Postgres leaves its idle
  // timer waiting on a moment that has un-happened.
  const at = (day, time = '12:00:00') => {
    const ms = Date.parse(`${day}T${time}Z`)
    assert.ok(ms >= pinned, `the pinned clock only moves forward: ${day} ${time} is before the last pin`)
    pinned = ms
    Date.now = () => ms
  }
  // A scenario two tests read from is played once.
  const once = fn => { let played; return () => (played ??= fn()) }

  before(async () => {
    at('2027-01-05')
    store = await openStore()
    shownRenewal = dashboardNextRenewal()
    cards = new Map((await store.get('tool_catalog', 'select=slug,name,provider')).map(c => [c.slug, c]))
  })
  // Close before the real clock comes back, for the reason given at `at`.
  after(async () => {
    await store.close()
    Date.now = realNow
  })

  const planOf = (slug, id) => {
    const c = cards.get(slug)
    assert.ok(c, `no catalog card ${slug}`)
    const p = planOptions(c.provider).find(x => x.id === id)
    assert.ok(p && kindOf(p) === 'priced', `${slug} has no priced plan "${id}"`)
    return [c, p]
  }
  const add = (slug, id, opts) => addFromCatalog(store, ...planOf(slug, id), opts)
  const pendingOf = rows => rows.filter(r => r.status === 'pending')

  // The always-on Renew / Downgrade on the Plan band (app.js decidePlan): the
  // reviews of the renewal the row is heading for all take the one decision.
  async function decide(h, decision) {
    await store.as(h.uid)
    const sub = await subOf(store, h.subId)
    const state = planActionState({
      subscriptionId: sub.id,
      renewalOn: shownRenewal(sub.billing_anchor, sub.cadence, await store.today()),
      renewals: await queueOf(store, h.subId),
    })
    assert.ok(state.reviews.length > 0, 'the plan band found no review to record the decision on')
    for (const r of state.reviews) {
      await store.rpc('decide_renewal_review', { p_review_id: r.review_id, p_decision: decision })
    }
    return state.reviews
  }

  test('the store keeps the pinned time', async () => {
    assert.equal(await store.today(), '2027-01-05')
    at('2027-01-06', '23:59:59')
    assert.equal(await store.today(), '2027-01-06')
    at('2027-01-07', '00:00:00')
    assert.equal(await store.today(), '2027-01-07')
  })

  test('the Credits drawer is still built the way this file transcribes it', () => {
    assertStillInApp(CREDITS_SOURCE)
  })

  // ---- month ends -----------------------------------------------------------
  async function renewsOn(day, cases) {
    at(day)
    for (const [anchor, period, want] of cases) {
      const tag = `billed ${anchor}, ${period}, seen on ${day}`
      const h = await add('cursor', 'pro', { period, lastBilled: anchor })
      await openDashboard(store, h.uid)
      const sub = await subOf(store, h.subId)
      assert.equal(Number(sub.price), chargeFor(h.p, period), `${tag}: charge`)
      assert.equal(sub.billing_anchor, anchor, `${tag}: anchor`)
      assert.equal(nextRenewalAfter(anchor, period, day), want, `${tag}: this file's own calendar disagrees with the case`)
      assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, day), want, `${tag}: Settings`)
      const rows = await queueOf(store, h.subId)
      assert.deepEqual(rows.map(r => [r.kind, r.status, r.renewal_on, r.next_renewal_on, r.due_at]), [
        ['t_minus_7', 'pending', want, want, midnight(addDays(want, -7))],
        ['t_minus_1', 'pending', want, want, midnight(addDays(want, -1))],
      ], tag)
    }
  }

  test('billed on the 31st of January: February renews on its last day', async () => {
    await renewsOn('2027-02-10', [
      ['2027-01-31', 'monthly', '2027-02-28'],
      ['2027-01-30', 'monthly', '2027-02-28'],
      ['2027-01-29', 'monthly', '2027-02-28'],
      ['2027-01-28', 'monthly', '2027-02-28'],
      ['2027-01-27', 'monthly', '2027-02-27'],
      ['2027-01-31', 'annual', '2028-01-31'],
    ])
  })

  test('billed on the 31st of March: April renews on the 30th, and May is back on the 31st when nobody answered', async () => {
    at('2027-04-05')
    const h = await add('heygen', 'creator', { lastBilled: '2027-03-31' })
    await openDashboard(store, h.uid)
    assert.deepEqual((await queueOf(store, h.subId)).map(r => [r.renewal_on, r.due_at]), [
      ['2027-04-30', midnight('2027-04-23')],
      ['2027-04-30', midnight('2027-04-29')],
    ])

    // April comes and goes with no decision. The anchor does not move, the
    // unanswered reviews stay visible as overdue, and the next cycle is
    // measured from the anchor, so the 31st is not lost.
    at('2027-05-01')
    await openDashboard(store, h.uid)
    const sub = await subOf(store, h.subId)
    assert.equal(sub.billing_anchor, '2027-03-31', 'an unanswered renewal leaves the anchor alone')
    assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, '2027-05-01'), '2027-05-31')
    const rows = await queueOf(store, h.subId)
    assert.deepEqual(rows.map(r => [r.renewal_on, r.status, r.is_overdue, r.next_renewal_on]), [
      ['2027-04-30', 'pending', true, '2027-05-31'],
      ['2027-04-30', 'pending', true, '2027-05-31'],
      ['2027-05-31', 'pending', false, '2027-05-31'],
      ['2027-05-31', 'pending', false, '2027-05-31'],
    ])
  })

  // A plan billed on the 31st of May, kept through June.
  const keptThroughJune = once(async () => {
    at('2027-06-05')
    const h = await add('heygen', 'creator', { lastBilled: '2027-05-31' })
    await openDashboard(store, h.uid)
    const kept = await decide(h, 'keep')
    assert.deepEqual(kept.map(r => r.renewal_on), ['2027-06-30', '2027-06-30'])
    at('2027-06-30')
    await openDashboard(store, h.uid)
    return h
  })

  test('billed on the 31st of May and kept: June billed on the 30th, and the anchor keeps the 31st', async () => {
    // Moving the anchor to 30 June would make every later month renew on the
    // 30th. It moves again when a kept renewal lands on the 31st (migration 65).
    const h = await keptThroughJune()
    assert.equal((await subOf(store, h.subId)).billing_anchor, '2027-05-31')
  })

  test('billed on the 31st of May and kept: July still renews on the 31st', async () => {
    // Migration 24 measures every cycle from the anchor because a chain drifts:
    // "Jan 31 + 1mo = Feb 28, and Feb 28 + 1mo = Mar 28, losing the 31st
    // permanently". A kept renewal must not reintroduce that drift.
    const h = await keptThroughJune()
    const sub = await subOf(store, h.subId)
    assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, '2027-06-30'), '2027-07-31', 'Settings')
    assert.deepEqual(pendingOf(await queueOf(store, h.subId)).map(r => [r.renewal_on, r.next_renewal_on]), [
      ['2027-07-31', '2027-07-31'],
      ['2027-07-31', '2027-07-31'],
    ])
  })

  test('billed on the 31st of May: a kept July, which has a 31st, moves the anchor to it', async () => {
    const h = await keptThroughJune()
    at('2027-07-10')
    await openDashboard(store, h.uid)
    assert.deepEqual((await decide(h, 'keep')).map(r => r.renewal_on), ['2027-07-31', '2027-07-31'])
    at('2027-07-31')
    await openDashboard(store, h.uid)
    const sub = await subOf(store, h.subId)
    assert.equal(sub.billing_anchor, '2027-07-31')
    assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, '2027-07-31'), '2027-08-31')
  })

  // ---- keep ----------------------------------------------------------------
  test('keep is recorded at once, and rolls the anchor one cycle only on the renewal date', async () => {
    at('2027-08-10')
    const h = await add('heygen', 'creator', { lastBilled: '2027-08-01' })
    await openDashboard(store, h.uid)
    const anchor = async () => (await subOf(store, h.subId)).billing_anchor

    // Decided three weeks early. The decision is on record; the date is not
    // moved, because nothing has been billed yet.
    const kept = await decide(h, 'keep')
    assert.deepEqual(kept.map(r => [r.kind, r.renewal_on]), [['t_minus_7', '2027-09-01'], ['t_minus_1', '2027-09-01']])
    assert.equal(await anchor(), '2027-08-01', 'the anchor moved on the day of the decision')
    assert.deepEqual((await queueOf(store, h.subId)).map(r => [r.status, r.decision, r.next_renewal_on]), [
      ['acknowledged', 'keep', '2027-09-01'],
      ['acknowledged', 'keep', '2027-09-01'],
    ])

    at('2027-08-31')
    await openDashboard(store, h.uid)
    assert.equal(await anchor(), '2027-08-01', 'the anchor moved the day before the renewal')

    at('2027-09-01')
    await openDashboard(store, h.uid)
    assert.equal(await anchor(), '2027-09-01', 'the kept renewal did not roll the anchor on its day')
    await openDashboard(store, h.uid)
    assert.equal(await anchor(), '2027-09-01', 'a second load rolled it again')
    const rows = await queueOf(store, h.subId)
    assert.deepEqual(rows.map(r => [r.kind, r.renewal_on, r.status, r.decision, r.due_at]), [
      ['t_minus_7', '2027-09-01', 'acknowledged', 'keep', midnight('2027-08-25')],
      ['t_minus_1', '2027-09-01', 'acknowledged', 'keep', midnight('2027-08-31')],
      ['t_minus_7', '2027-10-01', 'pending', null, midnight('2027-09-24')],
      ['t_minus_1', '2027-10-01', 'pending', null, midnight('2027-09-30')],
    ])
    // The charge itself never moved: keep is a decision, not a price.
    assert.equal(Number((await subOf(store, h.subId)).price), h.p.price)
    assert.equal((await periodsOf(store, h.subId)).length, 1)

    // A keep recorded on the renewal date itself rolls as it is recorded.
    at('2027-10-01')
    await store.as(h.uid)
    for (const r of pendingOf(await queueOf(store, h.subId))) {
      await store.rpc('decide_renewal_review', { p_review_id: r.review_id, p_decision: 'keep' })
    }
    assert.equal(await anchor(), '2027-10-01')
  })

  // ---- cancel and reactivate -------------------------------------------------
  const cancelledThenReactivated = once(async () => {
    at('2027-10-10')
    const h = await add('runway', 'standard', { lastBilled: '2027-10-03' })
    await openDashboard(store, h.uid)
    const before = await queueOf(store, h.subId)
    await store.as(h.uid)
    await store.rpc('cancel_subscription', { p_subscription_id: h.subId })
    const cancelled = { sub: await subOf(store, h.subId), queue: await queueOf(store, h.subId) }
    await openDashboard(store, h.uid)
    cancelled.afterLoad = await queueOf(store, h.subId)

    at('2027-10-20')
    await store.as(h.uid)
    await store.rpc('reactivate_subscription', { p_subscription_id: h.subId })
    return { h, before, cancelled }
  })

  test('cancel dismisses the pending reviews, and reactivate reopens the plan from today', async () => {
    const { h, before, cancelled } = await cancelledThenReactivated()
    assert.deepEqual(before.map(r => [r.status, r.renewal_on]), [['pending', '2027-11-03'], ['pending', '2027-11-03']])

    assert.equal(cancelled.sub.status, 'canceled')
    assert.deepEqual(cancelled.queue.map(r => [r.status, r.next_renewal_on]), [['dismissed', null], ['dismissed', null]])
    assert.deepEqual(cancelled.afterLoad.map(r => r.status), ['dismissed', 'dismissed'], 'a load raised reviews on a cancelled plan')

    const sub = await subOf(store, h.subId)
    assert.equal(sub.status, 'active')
    assert.equal(sub.canceled_at, null)
    assert.equal(Number(sub.price), h.p.price, 'the reopened plan is the same charge')
    assert.deepEqual((await periodsOf(store, h.subId)).map(p => [p.reason, p.started_on, p.ended_on, Number(p.price)]), [
      ['initial', '2027-10-03', '2027-10-10', h.p.price],
      ['reactivation', '2027-10-20', null, h.p.price],
    ])
    const [tool] = await store.get('tools', `select=is_active&id=eq.${h.toolId}`)
    assert.equal(tool.is_active, true, 'the tool came back with the plan')
  })

  test('a reactivated plan gets its renewal reviews back', async () => {
    // The plan is live again and renews on 3 November. The reviews for that
    // date were dismissed by the cancel, so unless the queue reopens or
    // re-raises them the renewal passes with no warning at all.
    const { h } = await cancelledThenReactivated()
    await openDashboard(store, h.uid)
    const rows = await queueOf(store, h.subId)
    assert.equal(rows[0].next_renewal_on, '2027-11-03', 'the queue knows the plan renews again')
    assert.deepEqual(pendingOf(rows).map(r => [r.kind, r.renewal_on]), [
      ['t_minus_7', '2027-11-03'],
      ['t_minus_1', '2027-11-03'],
    ])
  })

  // ---- restate after a downgrade ----------------------------------------------
  // Agent Opus on its dearest plan, a downgrade recorded on the review, then
  // the restate step exactly as RestatePlanStep opens and applies it.
  async function downgradeRecorded() {
    at('2027-11-10')
    const [c] = planOf('agent-opus', 'max')
    const h = await add('agent-opus', 'max', { lastBilled: '2027-10-20' })
    await openDashboard(store, h.uid)
    await decide(h, 'downgrade')
    const server = await subOf(store, h.subId)
    const review = (await queueOf(store, h.subId)).find(r => needsRestatement(r) && r.subscription_id === server.id)
    assert.ok(review, 'no review asks for the plan to be restated')
    const nameFor = p => defaultPlanName(review.provider, p, review.primary_tool)
    const draft = restateDraft({ review, server, plans: purchasablePlans(c.provider), decision: review.decision, today: '2027-11-10', nameFor })
    const next = purchasablePlans(c.provider).find(p => p.id === draft.planId)
    assert.ok(next && next.price < h.p.price && next.price > 0, 'the step did not open on a cheaper paid plan')
    assert.equal(draft.price, next.price, 'the step did not open on the cheaper plan\'s catalog price')

    const apply = async effectiveOn => {
      const annual = draft.cadence === 'annual'
      const price = numOrNull(annual ? draft.priceYr : draft.price)
      const conf = { planId: next.id, label: String(draft.label ?? '').trim() || nameFor(next), cadence: draft.cadence,
                     price: annual ? null : price, priceYr: annual ? price : null }
      await store.as(h.uid)
      await store.rpc('restate_subscription_plan', restatePlanArgs(review.review_id, conf, effectiveOn, catalogAsOf(review.provider, conf.planId)))
      return { conf, outcome: restateOutcome({ effectiveOn, today: '2027-11-10' }) }
    }
    return { h, c, next, apply }
  }

  test('a downgrade restated for a past date applies at once, as of that date', async () => {
    const { h, c, next, apply } = await downgradeRecorded()
    const { conf, outcome } = await apply('2027-11-05')
    assert.equal(outcome, 'applied')

    const sub = await subOf(store, h.subId)
    assert.deepEqual([Number(sub.price), sub.catalog_plan_id, sub.label, sub.cadence, sub.is_override, sub.catalog_as_of],
      [next.price, next.id, conf.label, 'monthly', false, planMeta(c.provider, next).verifiedOn])
    assert.deepEqual([sub.pending_plan_id, sub.pending_price, sub.pending_effective_on], [null, null, null])
    assert.equal(sub.billing_anchor, '2027-10-20', 'a plan change is not a renewal')
    assert.deepEqual((await periodsOf(store, h.subId)).map(p => [p.started_on, p.ended_on, Number(p.price), p.catalog_plan_id]), [
      ['2027-10-20', '2027-11-04', h.p.price, h.p.id],
      ['2027-11-05', null, next.price, next.id],
    ])
    const rows = await queueOf(store, h.subId)
    assert.ok(rows.every(r => !needsRestatement(r)), 'the step would ask again')
    assert.ok(rows.every(r => Number(r.price) === next.price), 'the review card still shows the old price')
    const [tool] = await store.get('tools', `select=plan&id=eq.${h.toolId}`)
    assert.equal(tool.plan, conf.label)
  })

  test('a downgrade restated for a future date is scheduled, and lands on that date', async () => {
    const { h, next, apply } = await downgradeRecorded()
    const { conf, outcome } = await apply('2027-11-25')
    assert.equal(outcome, 'scheduled')

    let sub = await subOf(store, h.subId)
    assert.equal(Number(sub.price), h.p.price, 'the old price must keep billing until the date')
    assert.equal(sub.catalog_plan_id, h.p.id)
    assert.deepEqual([sub.pending_plan_id, Number(sub.pending_price), sub.pending_label, sub.pending_cadence, sub.pending_effective_on],
      [next.id, next.price, conf.label, 'monthly', '2027-11-25'])
    assert.equal((await periodsOf(store, h.subId)).length, 1, 'a schedule wrote cost history early')
    assert.ok((await queueOf(store, h.subId)).every(r => !needsRestatement(r)), 'the step would ask again')

    at('2027-11-24')
    await openDashboard(store, h.uid)
    assert.equal(Number((await subOf(store, h.subId)).price), h.p.price, 'the schedule landed a day early')

    at('2027-11-25')
    await openDashboard(store, h.uid)
    sub = await subOf(store, h.subId)
    assert.deepEqual([Number(sub.price), sub.catalog_plan_id, sub.label, sub.cadence, sub.is_override],
      [next.price, next.id, conf.label, 'monthly', false])
    assert.deepEqual([sub.pending_plan_id, sub.pending_price, sub.pending_label, sub.pending_effective_on], [null, null, null, null])
    assert.equal(sub.billing_anchor, '2027-10-20', 'a plan change is not a renewal')
    assert.deepEqual((await periodsOf(store, h.subId)).map(p => [p.started_on, p.ended_on, Number(p.price), p.catalog_plan_id]), [
      ['2027-10-20', '2027-11-24', h.p.price, h.p.id],
      ['2027-11-25', null, next.price, next.id],
    ])
    const [tool] = await store.get('tools', `select=plan&id=eq.${h.toolId}`)
    assert.equal(tool.plan, conf.label, 'the tool still names the old plan')
  })

  // ---- what the dashboard has loaded for one user -------------------------------
  // app.js load(), relation for relation. The user filters are this fixture's
  // only addition: the real store holds one person, this one holds many.
  async function loaded(uid) {
    await store.as(uid)
    const tools = await store.get('tools', `select=id,name,provider,plan,is_active&user_id=eq.${uid}`)
    const ids = tools.map(t => t.id).join(',')
    const status = await store.get('bucket_status', `select=*&tool_id=in.(${ids})`)
    const buckets = await store.get('limit_buckets', `select=id,label,rollover,anchor_at,reset_interval,purchasable&tool_id=in.(${ids})`)
    const sources = await store.get('ingestion_sources', `select=bucket_id,method&bucket_id=in.(${buckets.map(b => b.id).join(',')})`)
    const subscriptions = await store.get('subscriptions', `select=*&user_id=eq.${uid}`)
    const links = await store.get('subscription_tools', `select=subscription_id,tool_id,is_primary&user_id=eq.${uid}`)
    const rollups = groupByTool(mergeBucketRows(status, buckets, tools))
    const subIndex = indexSubscriptions(subscriptions, links, tools)
    const manual = new Set(sources.filter(s => s.method === 'manual').map(s => s.bucket_id))
    // The Credits drawer's pools (app.js balanceBuckets).
    const balanceBuckets = rollups.flatMap(r => (r.buckets || [])
      .filter(b => b.bucket_id && (b.unit === 'credits' || b.unit === 'usd' || isCustomTool(r.tool)
        || manual.has(b.bucket_id) || r.tool === 'Antigravity'))
      .map(b => ({ ...b, tool: r.tool, provider: r.provider, plan: r.plan })))
    return { tools, subscriptions, links, rollups, subIndex, balanceBuckets, rows: subscriptionsOf(rollups, { subIndex }) }
  }
  const rowFor = (view, toolName) => {
    const row = view.rows.find(r => r.tools.includes(toolName))
    assert.ok(row, `Settings has no row for ${toolName}`)
    return row
  }
  const poolsOf = (view, row) => row.tools.flatMap(t => view.balanceBuckets.filter(b => b.tool === t))

  // ---- a shared charge ----------------------------------------------------------
  test('Google AI Pro funding Gemini, Flow and Antigravity is one charge, counted once', async () => {
    at('2027-12-05')
    const h = await add('gemini-app', 'pro', { lastBilled: '2027-11-28' })
    // Opening another Google card finds the live Google charge and offers to
    // include the tool in it (app.js activeProviderSub and the attach branch).
    for (const slug of ['google-flow', 'antigravity']) {
      const c = cards.get(slug)
      const existing = (await store.get('subscriptions', `select=*&user_id=eq.${h.uid}`)).find(
        s => s.status !== 'canceled' && String(s.provider || '').toLowerCase() === String(c.provider || '').toLowerCase())
      assert.equal(existing?.id, h.subId, `${slug}: the form did not find the Google charge to attach to`)
      const draft = { attachMode: !!existing, attachSubId: existing.id }
      await store.as(h.uid)
      const [row] = await store.rpc('onboard_tool_on_subscription', { p_slug: c.slug, p_subscription_id: draft.attachSubId })
      assert.equal(row.subscription_id, h.subId)
    }
    await openDashboard(store, h.uid)

    const view = await loaded(h.uid)
    assert.equal(view.subscriptions.length, 1, 'attaching a tool created a second charge')
    assert.equal(Number(view.subscriptions[0].price), h.p.price)
    assert.equal(view.subscriptions.reduce((n, s) => n + monthlyCommitmentForSub(s, null), 0), h.p.price, 'monthly commitment')
    assert.deepEqual(view.tools.map(t => [t.name, t.plan]).sort(), [
      ['Antigravity', h.draft.planLabel], ['Gemini', h.draft.planLabel], ['Google Flow', h.draft.planLabel],
    ])
    assert.deepEqual(view.links.filter(l => l.is_primary).map(l => l.tool_id), [h.toolId], 'Gemini fronts the charge, alone')

    // Settings groups the three tools under the one row, Gemini first.
    assert.equal(view.rows.length, 1, 'Settings shows more than one row for the one charge')
    assert.equal(view.rows[0].subId, h.subId)
    assert.equal(view.rows[0].tools[0], 'Gemini')
    assert.deepEqual([...view.rows[0].tools].sort(), ['Antigravity', 'Gemini', 'Google Flow'])

    // One renewal to decide, not three.
    assert.deepEqual((await queueOf(store, h.subId)).map(r => [r.kind, r.renewal_on, r.primary_tool]), [
      ['t_minus_7', '2027-12-28', 'Gemini'],
      ['t_minus_1', '2027-12-28', 'Gemini'],
    ])
    // And one month of it costs one month of it.
    const [{ cost }] = await store.sql(
      `select sum(tokenburn_subscription_cost_in_window(id, date '2027-12-01', date '2027-12-31')) as cost
         from subscriptions where user_id = $1`, [h.uid])
    assert.equal(Number(cost), h.p.price, 'True Cost for December')
  })

  // ---- credits --------------------------------------------------------------------
  // The Credits drawer's Add button (app.js, "add credits" band), call for call:
  // validate the entry, take the row's first pool, else a retired purchasable
  // pool, else create one, then insert the grant creditGrantInsertPayload builds.
  async function addCredits(uid, toolName, entry) {
    const view = await loaded(uid)
    const s = rowFor(view, toolName)
    const server = view.subIndex.byId.get(s.subId) ?? null
    const pools = poolsOf(view, s)
    const checked = validateCreditEntry({ cost: entry.cost, value: entry.value, date: entry.date })
    assert.equal(checked.valid, true, JSON.stringify(checked.errors))
    let bucket = poolForPurchase(pools)
    let created = false
    if (!bucket) {
      const toolIds = toolIdsForClientSub(s, view.subIndex)
      assert.ok(toolIds.length, 'this row has no tool to attach a credit pool to')
      const prior = await store.get('limit_buckets', `select=id,unit&tool_id=in.(${toolIds.join(',')})&purchasable=eq.true&limit=1`)
      if (prior.length) bucket = { bucket_id: prior[0].id, unit: prior[0].unit }
    }
    if (!bucket) {
      const toolIds = toolIdsForClientSub(s, view.subIndex)
      const unit = checked.value.creditValue == null ? 'usd' : 'credits'
      const [made] = await store.insert('limit_buckets', {
        tool_id: toolIds[0],
        label: unit === 'usd' ? 'usage credits' : 'purchased credits',
        kind: 'prepaid_balance',
        reset_kind: 'none',
        intent: 'conserve',
        feed_style: 'snapshot',
        unit,
        rollover: true,
        purchasable: true,
      })
      bucket = { bucket_id: made.id, unit }
      created = true
    }
    const payload = creditGrantInsertPayload({
      bucketId: bucket.bucket_id,
      subscriptionId: server?.id ?? null,
      cost: checked.value.cost,
      creditValue: checked.value.creditValue,
      unit: bucket.unit,
      date: checked.value.date,
    })
    const [grant] = await store.insert('credit_grants', payload)
    return { grant, bucket, created, shown: canPurchase(pools), pools }
  }
  const grantsOf = uid => store.sql(
    `select bucket_id, subscription_id, origin, granted_on, amount, unit, cost, notes
       from credit_grants where user_id = $1 order by created_at, granted_on, amount`, [uid])

  test('a credit purchase is a dated grant on the plan\'s purchasable pool, and leaves the charge alone', async () => {
    at('2027-12-05')
    const h = await add('heygen', 'creator', { lastBilled: '2027-11-20' })
    const [pool] = await store.sql(`select id, unit, purchasable from limit_buckets where tool_id = $1`, [h.toolId])
    assert.equal(pool.purchasable, true, 'HeyGen brings a pool credits can be bought into')

    // Credits bought at a discount: more value than cash.
    const bought = await addCredits(h.uid, 'HeyGen', { cost: '40', value: '1000', date: '2027-12-03' })
    assert.equal(bought.shown, true)
    assert.equal(bought.created, false)
    // Cost alone, the value not written down.
    at('2027-12-05', '13:00:00')
    await addCredits(h.uid, 'HeyGen', { cost: '12.50', value: '', date: '2027-12-04' })

    assert.deepEqual((await grantsOf(h.uid)).map(g => ({ ...g, amount: Number(g.amount), cost: Number(g.cost) })), [
      { bucket_id: pool.id, subscription_id: h.subId, origin: 'purchase', granted_on: '2027-12-03',
        amount: 1000, unit: 'credits', cost: 40, notes: 'discounted credit purchase' },
      { bucket_id: pool.id, subscription_id: h.subId, origin: 'purchase', granted_on: '2027-12-04',
        amount: 12.5, unit: 'usd', cost: 12.5, notes: 'credit value not recorded' },
    ])
    const sub = await subOf(store, h.subId)
    assert.equal(Number(sub.price), h.p.price, 'a top-up changed the plan price')
    assert.equal((await periodsOf(store, h.subId)).length, 1, 'a top-up wrote plan history')
  })

  test('a plan refill typed in as a higher balance is a plan grant with no cost', async () => {
    at('2027-12-06', '09:00:00')
    const h = await add('heygen', 'creator', { lastBilled: '2027-11-20' })
    // app.js saveManualBalance: a typed balance is one manual reading. A rise
    // over the last balance is offered back as a grant, and commitRise writes
    // it once the reason is given.
    const typeBalance = async remaining => {
      const [bucket] = poolsOf(await loaded(h.uid), { tools: ['HeyGen'] })
      await store.insert('readings', {
        bucket_id: bucket.bucket_id,
        measured_at: new Date(Date.now()).toISOString(),
        remaining_amount: remaining,
        via: 'manual',
        confidence: 'manual',
        raw: { source: 'value_manual_balance', tool: bucket.tool, label: bucket.label, reset_at: null, rollover: !!bucket.rollover },
      })
      const prior = bucket.remaining == null ? null : Number(bucket.remaining)
      const rise = prior == null ? 0 : +(remaining - prior).toFixed(4)
      return rise > 0 ? { bucket, amount: rise, unit: bucket.unit } : null
    }
    assert.equal(await typeBalance(150), null, 'a first balance is not a rise')
    at('2027-12-06', '10:00:00')
    const pend = await typeBalance(750)
    assert.deepEqual([pend?.amount, pend?.unit], [600, 'credits'])
    const refill = {
      bucket_id: pend.bucket.bucket_id,
      origin: 'plan_grant',
      granted_on: new Date(Date.now()).toISOString().slice(0, 10),
      amount: pend.amount,
      unit: pend.unit,
      cost: null,
      notes: 'cycle refill, recorded from a typed balance',
    }
    await store.insert('credit_grants', refill)

    const [pool] = poolsOf(await loaded(h.uid), { tools: ['HeyGen'] })
    assert.equal(Number(pool.remaining), 750, 'the dial shows the balance typed')
    assert.deepEqual((await grantsOf(h.uid)).map(g => [g.origin, g.granted_on, Number(g.amount), g.unit, g.cost]), [
      ['plan_grant', '2027-12-06', 600, 'credits', null],
    ])
    // The plan price already paid for a refill. A cost here would count it twice.
    await assert.rejects(store.insert('credit_grants', { ...refill, cost: h.p.price }), /credit_grants_plan_grant_free/)
  })

  test('a first top-up on a tool with no pool creates the pool it lands in, once', async () => {
    at('2027-12-07')
    const h = await add('gemini-app', 'pro', { lastBilled: '2027-11-28' })
    assert.deepEqual(poolsOf(await loaded(h.uid), { tools: ['Gemini'] }), [], 'Gemini is metered by windows only')

    const first = await addCredits(h.uid, 'Gemini', { cost: '25', value: '2500', date: '2027-12-02' })
    assert.equal(first.shown, true, 'the drawer hid Add credits on a tool with no pool')
    assert.equal(first.created, true)
    const [pool] = await store.sql(
      `select tool_id, label, kind, reset_kind, intent, feed_style, unit, rollover, purchasable, is_active, user_id
         from limit_buckets where id = $1`, [first.bucket.bucket_id])
    assert.deepEqual(pool, {
      tool_id: h.toolId, label: 'purchased credits', kind: 'prepaid_balance', reset_kind: 'none', intent: 'conserve',
      feed_style: 'snapshot', unit: 'credits', rollover: true, purchasable: true, is_active: true, user_id: h.uid,
    })

    // The second top-up finds that pool and does not make another.
    at('2027-12-07', '13:00:00')
    const second = await addCredits(h.uid, 'Gemini', { cost: '10', value: '1000', date: '2027-12-04' })
    assert.equal(second.created, false)
    assert.equal(second.bucket.bucket_id, first.bucket.bucket_id)
    assert.deepEqual((await grantsOf(h.uid)).map(g => [g.bucket_id, g.subscription_id, g.origin, g.granted_on, Number(g.amount), g.unit, Number(g.cost)]), [
      [first.bucket.bucket_id, h.subId, 'purchase', '2027-12-02', 2500, 'credits', 25],
      [first.bucket.bucket_id, h.subId, 'purchase', '2027-12-04', 1000, 'credits', 10],
    ])
    const [{ n }] = await store.sql(`select count(*)::int n from limit_buckets where tool_id = $1 and purchasable`, [h.toolId])
    assert.equal(n, 1)

    // A bought balance has no cycle to forfeit at: it must not read as at risk.
    const view = await loaded(h.uid)
    const made = view.balanceBuckets.find(b => b.bucket_id === first.bucket.bucket_id)
    assert.deepEqual([made.rollover, made.rollover_periods, made.reset_at], [true, null, null])
  })

  test('a top-up on ChatGPT lands in its purchasable pool', async () => {
    at('2027-12-08')
    const h = await add('chatgpt', 'plus', { lastBilled: '2027-11-28' })
    const view = await loaded(h.uid)
    const pools = poolsOf(view, rowFor(view, 'ChatGPT'))
    const buyable = pools.filter(b => b.purchasable)
    assert.equal(buyable.length, 1, 'ChatGPT brings exactly one pool credits can be bought into')
    assert.equal(canPurchase(pools), true)
    // bucket_status has no order of its own, so the drawer may be handed these
    // pools in any order. Whichever comes first, the purchase belongs in the
    // one pool that is for purchases, not in a balance the helper measures.
    for (const first of pools) {
      const listed = [first, ...pools.filter(b => b !== first)]
      assert.equal(poolForPurchase(listed).label, buyable[0].label,
        `listed ${listed.map(b => b.label).join(', ')}: the purchase would be recorded against "${poolForPurchase(listed).label}"`)
    }
  })

  test('a top-up can be recorded on Claude Code', {
    todo: 'OWNER\'S CALL (migration 55 retired the Claude Code wallet on purpose): canPurchase is false once a row has any pool and none is purchasable; migration 61 gave Claude Code two such pools, so its Add credits band is hidden and the retired purchase log is unreachable',
  }, async () => {
    at('2027-12-08')
    const h = await add('claude-code', 'max20', { lastBilled: '2027-11-28' })
    const view = await loaded(h.uid)
    const pools = poolsOf(view, rowFor(view, 'Claude Code'))
    // The drawer creates a pool for a first top-up on a tool that has none,
    // so that "the first purchase could never be recorded at all" stays fixed.
    // Claude Code has no purchasable pool either, but it is not offered one.
    assert.ok(canPurchase(pools),
      `Add credits is hidden: the row's pools are ${pools.map(b => `${b.label} (purchasable ${b.purchasable})`).join(', ')}`)
  })

  // ---- rollover -------------------------------------------------------------------
  const flowPool = async h => {
    const view = await loaded(h.uid)
    const [risk] = creditsAtRisk(view.rollups).filter(c => c.tool === 'Google Flow')
    return { pool: view.balanceBuckets.find(b => b.tool === 'Google Flow'), risk }
  }

  test('bucket_status carries the rollover rule, and the dashboard reads it', async () => {
    at('2027-12-09')
    const h = await add('google-flow', 'pro', { lastBilled: '2027-11-28' })
    const { pool } = await flowPool(h)
    assert.ok(pool.reset_at, 'the Flow pool resets on a date')
    // Migration 22's scale: 0 forfeits at the cycle end, 1 survives one more
    // cycle, null never expires. Only 0 is credit at risk at the next reset.
    for (const [rule, neverExpires] of [[0, false], [1, true], [null, true]]) {
      await store.sql(`update limit_buckets set rollover_periods = $1 where id = $2`, [rule, pool.bucket_id])
      const now = await flowPool(h)
      assert.equal(now.pool.rollover_periods, rule, 'bucket_status.rollover_periods')
      assert.equal(now.risk.neverExpires, neverExpires, `rollover_periods ${rule}`)
    }
  })

  test('a pool that forfeits each cycle reads as at risk on a fresh store', async () => {
    // catalog.js on Google: "Flow credits refresh at the start of the billing
    // cycle and do NOT roll over". Migration 22 files that as rule 0.
    at('2027-12-09')
    const h = await add('google-flow', 'pro', { lastBilled: '2027-11-28' })
    const { pool, risk } = await flowPool(h)
    assert.equal(pool.rollover, false, 'the flag says the pool expires')
    assert.equal(pool.rollover_periods, 0, 'the rule bucket_status exposes')
    assert.equal(risk.neverExpires, false, 'the dashboard reads the pool as never expiring')
  })

  test('switching a pool to Expires in Settings puts it at risk', async () => {
    at('2027-12-09')
    const h = await add('google-flow', 'pro', { lastBilled: '2027-11-28' })
    const { pool } = await flowPool(h)
    // The rollover button (app.js, "Carries over" / "Expires") writes the flag.
    await store.patch('limit_buckets', { rollover: true }, `id=eq.${pool.bucket_id}`)
    assert.equal((await flowPool(h)).risk.neverExpires, true, 'Carries over')
    await store.patch('limit_buckets', { rollover: false }, `id=eq.${pool.bucket_id}`)
    const after = await flowPool(h)
    assert.equal(after.pool.rollover, false)
    assert.equal(after.risk.neverExpires, false, 'the button says Expires and the dashboard still reads never expires')
  })

  test('a monthly credit pool resets with the billing cycle it was added on', {
    todo: 'OWNER\'S CALL: instantiate_tool anchors every fixed-reset pool at the day the card was added, so the dial claims a reset date a month after onboarding whatever last-billed date the form was given',
  }, async () => {
    // The form was told the plan last billed on 28 November. The pool's reset
    // is the next billing date, not a month after the day the card was added.
    at('2027-12-09')
    const h = await add('google-flow', 'pro', { lastBilled: '2027-11-28' })
    const { pool } = await flowPool(h)
    assert.equal(dayOf(pool.reset_at), '2027-12-28')
  })

  // ---- ChatGPT reset credits ----------------------------------------------------
  test('ChatGPT reset credits: the count and the earliest expiry round-trip through bucket_status', async () => {
    at('2027-12-10')
    const h = await add('chatgpt', 'plus', { lastBilled: '2027-11-28' })
    const now = Date.now()
    const soon = Math.floor(now / 1000) + 6 * 3600
    const later = Math.floor(now / 1000) + 5 * 86400
    // The helper's own reader turns the account answer into the reading, and
    // its own row builder turns that into the insert.
    const reading = computeAppServerReadings({
      rateLimits: {},
      rateLimitResetCredits: {
        availableCount: 3,
        credits: [
          { id: 'r1', resetType: 'codexRateLimits', status: 'available', expiresAt: later, title: 'Full reset' },
          { id: 'r2', resetType: 'codexRateLimits', status: 'available', expiresAt: soon, title: 'Full reset' },
          { id: 'r3', resetType: 'codexRateLimits', status: 'available', expiresAt: Math.floor(now / 1000) - 60, title: 'Full reset' },
        ],
      },
    }, { now }).find(r => r.bucketLabel === 'reset credits')
    assert.deepEqual([reading.remaining_amount, reading.resets_at], [2, new Date(soon * 1000).toISOString()])

    const [bucket] = await store.sql(`select id from limit_buckets where tool_id = $1 and label = 'reset credits'`, [h.toolId])
    assert.ok(bucket, 'ChatGPT brings a reset credits pool')
    await store.as(h.uid)
    await store.insert('readings', buildRow(reading, bucket.id))

    const read = async () => (await store.get('bucket_status', `select=*&bucket_id=eq.${bucket.id}`))[0]
    let row = await read()
    assert.equal(Number(row.remaining), 2, 'the count')
    assert.equal(Date.parse(row.reset_at), soon * 1000, 'the earliest expiry')
    assert.deepEqual([row.unit, row.kind, row.via, row.confidence, row.reading_expired, row.alert_level !== 'no_data'],
      ['credits', 'prepaid_balance', 'api_endpoint', 'measured', false, true])
    assert.equal(isResetCreditsBucket(row), true)
    const view = await loaded(h.uid)
    const chatgpt = view.rollups.find(r => r.tool === 'ChatGPT')
    assert.equal(chatgpt.resetCredits?.bucket_id, bucket.id, 'the dial does not find its reset credits')
    assert.equal(Number(chatgpt.resetCredits.remaining), 2)

    // Once the earliest one has expired the count is no longer known to be
    // true. It stops being shown as live, and is kept as the last reading.
    at('2027-12-10', '18:00:01')
    row = await read()
    assert.deepEqual([row.reading_expired, row.remaining, Number(row.last_remaining)], [true, null, 2])
  })

  // ---- leap years, last so the clock only ever moves forward ----------------------
  test('a leap February: the 31st renews on the 29th, and a plan billed on the 29th comes back to it', async () => {
    await renewsOn('2028-02-10', [
      ['2028-01-31', 'monthly', '2028-02-29'],
      ['2028-01-30', 'monthly', '2028-02-29'],
      ['2028-01-29', 'monthly', '2028-02-29'],
    ])
    await renewsOn('2028-03-05', [
      ['2028-02-29', 'monthly', '2028-03-29'],
      ['2028-02-29', 'annual', '2029-02-28'],
    ])
    // The yearly plan again, three unanswered years on: measured from the
    // anchor, the next leap year lands back on the 29th.
    const h = await add('cursor', 'pro', { period: 'annual', lastBilled: '2028-02-29' })
    await openDashboard(store, h.uid)
    at('2031-03-01')
    await openDashboard(store, h.uid)
    const sub = await subOf(store, h.subId)
    assert.equal(sub.billing_anchor, '2028-02-29')
    assert.equal(shownRenewal(sub.billing_anchor, sub.cadence, '2031-03-01'), '2032-02-29')
    assert.deepEqual(pendingOf(await queueOf(store, h.subId)).map(r => [r.renewal_on, r.next_renewal_on, r.due_at]), [
      ['2029-02-28', '2032-02-29', midnight('2029-02-21')],
      ['2029-02-28', '2032-02-29', midnight('2029-02-27')],
      ['2032-02-29', '2032-02-29', midnight('2032-02-22')],
      ['2032-02-29', '2032-02-29', midnight('2032-02-28')],
    ])
  })
})
