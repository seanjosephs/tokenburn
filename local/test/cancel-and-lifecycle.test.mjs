// Tests for migration 60: cancel/reactivate lifecycle consistency,
// shared-subscription onboarding, Antigravity catalog preset, and template sync.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/db.mjs'

describe('migration 60: cancel & reactivate lifecycle', () => {
  test('cancel_subscription dismisses pending reviews, clears pending schedules, and deactivates exclusive tools/buckets/placement', async () => {
    const { db } = await openDb({ fresh: true })
    const { rows: [ob] } = await db.query(
      `select * from onboard_subscription('agent-opus', 'Opus Pro', 'monthly'::billing_cadence, 29, 'pro', date '2026-08-10', current_date - 20, 'provider_direct'::billing_channel)`
    )
    const { tool_id: toolId, subscription_id: subId } = ob

    // Raise pending reviews, schedule a pending plan change, and place tool on Ultra.
    await db.query(`select generate_renewal_reviews()`)
    await db.query(
      `update subscriptions set pending_plan_id = 'max', pending_price = 129, pending_effective_on = current_date + 10, pending_label = 'Opus Max', pending_cadence = 'monthly' where id = $1`,
      [subId]
    )
    await db.query(`select set_ultra_placement($1::jsonb)`, [
      JSON.stringify([{ tool_id: toolId, surface: 'rail', position: 0 }]),
    ])

    const beforeReviews = (await db.query(`select status from renewal_reviews where subscription_id = $1`, [subId])).rows
    assert.equal(beforeReviews.length, 2)
    assert.ok(beforeReviews.every(r => r.status === 'pending'))

    // Cancel subscription.
    await db.query(`select * from cancel_subscription($1)`, [subId])

    const { rows: [sub] } = await db.query(`select * from subscriptions where id = $1`, [subId])
    assert.equal(sub.status, 'canceled')
    assert.equal(sub.pending_plan_id, null)
    assert.equal(sub.pending_price, null)
    assert.equal(sub.pending_effective_on, null)

    const afterReviews = (await db.query(`select status from renewal_reviews where subscription_id = $1`, [subId])).rows
    assert.ok(afterReviews.every(r => r.status === 'dismissed'), 'pending reviews dismissed on cancel')

    const { rows: [tool] } = await db.query(`select is_active from tools where id = $1`, [toolId])
    assert.equal(tool.is_active, false, 'exclusive tool deactivated')

    const buckets = (await db.query(`select is_active from limit_buckets where tool_id = $1`, [toolId])).rows
    assert.ok(buckets.every(b => b.is_active === false), 'exclusive tool buckets deactivated')

    const placed = (await db.query(`select * from ultra_placement where tool_id = $1`, [toolId])).rows
    assert.equal(placed.length, 0, 'canceled tool removed from ultra_placement')

    const queue = (await db.query(`select next_renewal_on from renewal_queue where subscription_id = $1`, [subId])).rows
    assert.ok(queue.every(r => r.next_renewal_on === null), 'canceled subscription reports null next_renewal_on')
  })

  test('same-day cancel -> reactivate reopens the period and restores tools/non-retired buckets', async () => {
    const { db } = await openDb({ fresh: true })
    const { rows: [ob] } = await db.query(
      `select * from onboard_subscription('chatgpt', 'ChatGPT Pro', 'monthly'::billing_cadence, 200, 'pro20', date '2026-08-10', current_date - 5, 'provider_direct'::billing_channel)`
    )
    const { tool_id: toolId, subscription_id: subId } = ob

    // Insert a retired bucket alongside active ones to verify reactivate does NOT resurrect retired buckets.
    await db.query(
      `insert into limit_buckets (tool_id, label, kind, reset_kind, reset_interval, intent, feed_style, unit, is_active)
       values ($1, '3-hour window', 'renewing_allotment', 'rolling', interval '3 hours', 'maximize', 'snapshot', 'messages', false)`,
      [toolId]
    )

    await db.query(`select * from cancel_subscription($1)`, [subId])
    await db.query(`select * from reactivate_subscription($1)`, [subId])

    const { rows: [sub] } = await db.query(`select status, canceled_at from subscriptions where id = $1`, [subId])
    assert.equal(sub.status, 'active')
    assert.equal(sub.canceled_at, null)

    const periods = (await db.query(`select started_on, ended_on from subscription_periods where subscription_id = $1`, [subId])).rows
    assert.equal(periods.length, 1, 'same-day cancel+reactivate reopens the single period')
    assert.equal(periods[0].ended_on, null)

    const { rows: [tool] } = await db.query(`select is_active from tools where id = $1`, [toolId])
    assert.equal(tool.is_active, true)

    const buckets = (await db.query(`select label, is_active from limit_buckets where tool_id = $1 order by label`, [toolId])).rows
    const byLabel = Object.fromEntries(buckets.map(b => [b.label, b.is_active]))
    assert.equal(byLabel['weekly cap'], true)
    assert.equal(byLabel['usage credits'], true)
    assert.equal(byLabel['3-hour window'], false, 'retired bucket stays inactive')
  })

  test('retire_tool and reactivate_tool toggle a single tool without canceling a shared subscription', async () => {
    const { db } = await openDb({ fresh: true })
    const { rows: [gem] } = await db.query(
      `select * from onboard_subscription('gemini-app', 'Google AI Pro', 'monthly'::billing_cadence, 19.99, 'pro', date '2026-08-10', current_date - 5, 'provider_direct'::billing_channel)`
    )
    const { rows: [agy] } = await db.query(
      `select * from onboard_tool_on_subscription('antigravity', $1)`,
      [gem.subscription_id]
    )

    assert.equal(agy.subscription_id, gem.subscription_id)
    const links = (await db.query(`select tool_id, is_primary from subscription_tools where subscription_id = $1`, [gem.subscription_id])).rows
    assert.equal(links.length, 2)

    await db.query(`select * from retire_tool($1)`, [gem.tool_id])
    const { rows: [gemAfter] } = await db.query(`select is_active from tools where id = $1`, [gem.tool_id])
    const { rows: [agyAfter] } = await db.query(`select is_active from tools where id = $1`, [agy.tool_id])
    const { rows: [subAfter] } = await db.query(`select status from subscriptions where id = $1`, [gem.subscription_id])
    assert.equal(gemAfter.is_active, false)
    assert.equal(agyAfter.is_active, true)
    assert.equal(subAfter.status, 'active')

    await db.query(`select * from reactivate_tool($1)`, [gem.tool_id])
    const { rows: [gemRestored] } = await db.query(`select is_active from tools where id = $1`, [gem.tool_id])
    assert.equal(gemRestored.is_active, true)
  })

  test('antigravity catalog preset and updated template metadata are seeded cleanly', async () => {
    const { db } = await openDb({ fresh: true })
    const { rows: [agy] } = await db.query(`select * from tool_catalog where slug = 'antigravity'`)
    assert.equal(agy.name, 'Antigravity')
    assert.equal(agy.provider, 'Google')

    const tpl = (await db.query(
      `select label, cadence_seconds, method::text as method from catalog_bucket_templates where catalog_id = $1 order by label`,
      [agy.id]
    )).rows
    assert.deepEqual(tpl.map(r => r.label), ['Gemini · 5-hour', 'Gemini · weekly', 'Partner models'])
    assert.ok(tpl.every(r => r.cadence_seconds === 300 && r.method === 'api_endpoint'))

    const { rows: [perp] } = await db.query(`select default_method::text as m from tool_catalog where slug = 'perplexity-api'`)
    assert.equal(perp.m, 'manual')
  })
})
