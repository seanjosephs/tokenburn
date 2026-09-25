// The dashboard's client against the real server: a scratch store on its own
// port, driven only through dashboard/src/store-client.mjs. Every call shape the
// dashboard and popover make is exercised here at least once, so a query the
// server cannot parse fails in this suite rather than as a blank card.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../../dashboard/src/store-client.mjs'
import { scratchPort, waitForOwnStore } from './scratch-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER = resolve(HERE, '..', 'src', 'server.mjs')

let child, dir, store, url

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tokenburn-client-'))
  const port = scratchPort()
  url = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir },
    stdio: 'ignore',
  })
  await waitForOwnStore(url, dir)
  store = createStore(url)
})

after(() => {
  child?.kill('SIGKILL')
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('rpc returns a scalar the way the dashboard reads it', async () => {
  const r = await store.rpc('instantiate_tool', { p_slug: 'gemini-app', p_plan: 'Google AI Pro' })
  assert.equal(r.error, null)
  assert.match(r.data, /^[0-9a-f-]{36}$/)
})

test('select with columns, eq, in and limit', async () => {
  const tools = await store.from('tools').select('id,name,provider,plan,is_active')
  assert.equal(tools.error, null)
  const gemini = tools.data.find(t => t.name === 'Gemini')
  assert.ok(gemini, 'the instantiated tool is readable')
  const one = await store.from('tools').select('id,name').eq('id', gemini.id)
  assert.deepEqual(one.data, [{ id: gemini.id, name: 'Gemini' }])
  const b = await store.from('limit_buckets').select('id,label').in('tool_id', [gemini.id]).limit(1)
  assert.equal(b.error, null)
  assert.equal(b.data.length, 1)
})

test('insert, insert returning a single row, update, then the view shows it', async () => {
  const [bucket] = (await store.from('bucket_status').select('*')).data
  assert.ok(bucket?.bucket_id)

  const plain = await store.from('readings').insert({
    bucket_id: bucket.bucket_id, measured_at: new Date().toISOString(),
    used_percent: 60, via: 'manual', confidence: 'manual',
  })
  assert.deepEqual(plain, { data: null, error: null })

  const made = await store.from('readings').insert({
    bucket_id: bucket.bucket_id, measured_at: new Date().toISOString(),
    used_percent: 70, via: 'manual', confidence: 'manual',
  }).select('id').single()
  assert.equal(made.error, null)
  assert.ok(made.data.id, 'the written row comes back as one object')

  const upd = await store.from('limit_buckets').update({ label: bucket.label }).eq('id', bucket.bucket_id)
  assert.deepEqual(upd, { data: null, error: null })

  const after = (await store.from('bucket_status').select('*')).data.find(b => b.bucket_id === bucket.bucket_id)
  assert.equal(Number(after.used_percent), 70, 'the latest reading drives the dial')
})

test('gte and order descending parse', async () => {
  const a = await store.from('activity').select('*').gte('day', '2026-01-01')
  assert.equal(a.error, null)
  assert.ok(Array.isArray(a.data))
  const p = await store.from('subscription_periods').select('*').order('started_on', { ascending: false })
  assert.equal(p.error, null)
})

test("the popover's banner select and a void rpc", async () => {
  const gen = await store.rpc('generate_renewal_reviews')
  assert.equal(gen.error, null)
  const q = await store.from('renewal_queue').select('*')
    .eq('status', 'pending').eq('is_due', true).is('notified_at', null)
    .order('due_at', { ascending: true })
  assert.equal(q.error, null)
  assert.ok(Array.isArray(q.data))
})

test('a relation the store does not have is an error value, not a throw', async () => {
  const r = await store.from('no_such_view').select('*')
  assert.equal(r.data, null)
  assert.equal(r.error.status, 404)
  assert.match(r.error.message, /unknown relation: no_such_view/)
})

test('the pages load no config file and no hosted client', async () => {
  // The store used to generate /local-config.js per request. A checkout may still
  // hold a gitignored copy the static route would serve, so the claim that
  // matters is that neither page asks for it.
  for (const page of ['/', '/compact.html']) {
    const html = await (await fetch(`${url}${page}`)).text()
    assert.doesNotMatch(html, /local-config\.js|supabase/i, page)
  }
})
