// release/verify/extension-check.mjs: the extension half of the Mac run. It
// stands a scratch store on the port the extension writes to, waits while the
// person visits pages in Chrome, then reports which extension-fed dials lit and
// what Capture this page saved, with no value. Here the extension is played by
// the same REST calls it makes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { resolve, join } from 'node:path'

const SCRIPT = resolve('release/verify/extension-check.mjs')
const port = () => 6000 + Math.floor(Math.random() * 400)

function start(p) {
  const c = spawn(process.execPath, [SCRIPT], {
    env: { ...process.env, TOKENBURN_EVIDENCE_PORT: String(p) },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const io = { out: '', err: '', code: null }
  c.stdout.on('data', (d) => { io.out += d })
  c.stderr.on('data', (d) => { io.err += d })
  io.closed = new Promise((r) => c.on('close', (code) => { io.code = code; r() }))
  io.child = c
  return io
}

const until = async (fn, ms = 120000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('timed out')
}

test('refuses while something already answers on the port, and writes nothing', async () => {
  const p = port()
  const busy = http.createServer((_q, s) => { s.end('{}') }).listen(p, '127.0.0.1')
  try {
    const io = start(p)
    await io.closed
    assert.equal(io.code, 2)
    assert.match(io.err, /Quit Tokenburn/)
    assert.equal(io.out, '')
  } finally { busy.close() }
})

test('reports the dials the extension lit and the pages it saved, then removes the store', { timeout: 300000 }, async () => {
  const p = port()
  const url = `http://127.0.0.1:${p}`
  const io = start(p)
  await until(() => /press Enter/.test(io.err))
  assert.match(io.err, /gemini\.google\.com\/usage/)
  assert.match(io.err, /Capture this page/)

  // Play the extension: one Gemini reading, one captured page with its numbers.
  const get = async (path) => (await fetch(url + path)).json()
  const post = async (path, body) => {
    const r = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'return=representation' }, body: JSON.stringify(body) })
    assert.ok(r.ok, `${path} ${r.status} ${await r.clone().text()}`)
    return r.json()
  }
  const slugs = await get('/rest/v1/bucket_slugs?select=bucket_id,label,slug')
  const gemini = slugs.find((b) => b.slug === 'gemini-app')
  await post('/rest/v1/readings', [{ bucket_id: gemini.bucket_id, used_percent: 41.5, measured_at: new Date().toISOString(), via: 'browser_extension', confidence: 'scraped' }])
  const tools = await get('/rest/v1/tools?select=id,name')
  const grok = tools.find((t) => /grok/i.test(t.name))
  await post('/rest/v1/rpc/save_page_recipe', { p_tool_id: grok.id, p_url: 'https://grok.com/dashboard/usage?x=1', p_refresh_minutes: null })
  await post('/rest/v1/rpc/record_observations', { p_source: 'page: grok.com', p_tool_id: grok.id, p_rows: [{ path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 9876 } }] })
  const [recipe] = await get('/rest/v1/page_recipes?select=id')
  await post('/rest/v1/rpc/mark_page_recipe_run', { p_id: recipe.id, p_status: 'ok' })

  io.child.stdin.end('\n')
  await io.closed
  assert.equal(io.code, 0, io.err)
  const out = io.out
  assert.match(out, /^ {2}lit {3}Gemini[^\n]*: via browser_extension, scraped, measured 0 min ago/m)
  assert.match(out, /^ {2}wait {2}Google Flow[^\n]*fed by the browser extension, no reading yet/m)
  assert.match(out, /captured pages: 1/)
  assert.match(out, /^ {2}Grok[^\n]*grok\.com, manual refresh, last read ok$/m)
  assert.match(out, /^ {2}[^\n]*page: grok\.com: 1 found, 0 tracked, 0 ignored$/m)
  assert.ok(!/41\.5|9876|%/.test(out), 'no value')
  assert.ok(!/dashboard\/usage/.test(out), 'the page address is reduced to its site')
  assert.match(io.err, /options page and press Connect/i, 'says how to point the extension back at the app')
  const after = await fetch(url + '/healthz').then(() => true, () => false)
  assert.equal(after, false, 'the scratch store is stopped')
})
