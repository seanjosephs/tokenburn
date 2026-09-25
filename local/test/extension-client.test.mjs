// The extension's client (extension/src/lib/store.js) against the real server:
// a scratch store on its own port. The extension no longer signs in, so this is
// the whole of its path into the store: read the bucket map, write readings,
// read the dials back. It also pins that the sign-in routes it used to need
// are gone, and that a browser preflight from an extension origin still passes
// for the headers the client actually sends.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bucketMap, insertReadings, bucketStatus } from '../../extension/src/lib/store.js'
import { scratchPort, waitForOwnStore } from './scratch-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER = resolve(HERE, '..', 'src', 'server.mjs')
const EXT_ORIGIN = 'chrome-extension://' + 'a'.repeat(32)

let child, dir, url, cfg

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tokenburn-ext-'))
  const port = scratchPort()
  url = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir },
    stdio: 'ignore',
  })
  await waitForOwnStore(url, dir)
  cfg = { url }
  const r = await fetch(`${url}/rest/v1/rpc/instantiate_tool`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_slug: 'gemini-app', p_plan: 'Google AI Pro' }),
  })
  assert.equal(r.status, 200, 'seeded a Gemini tool')
})

after(() => {
  child?.kill('SIGKILL')
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('bucket map, write, read back: no sign-in anywhere on the path', async () => {
  const map = await bucketMap(cfg)
  const [key, bucketId] = [...map].find(([k]) => k.startsWith('gemini-app::'))
  assert.ok(bucketId, `a routable Gemini bucket (${key})`)

  const inserted = await insertReadings(cfg, [{
    bucket_id: bucketId, used_percent: 42, via: 'browser_extension', confidence: 'scraped',
    measured_at: new Date().toISOString(),
  }])
  assert.equal(inserted.length, 1)

  const dial = (await bucketStatus(cfg)).find(b => b.bucket_id === bucketId)
  assert.equal(Number(dial.used_percent), 42)
})

test('the GoTrue stubs are gone', async () => {
  for (const path of ['/auth/v1/token?grant_type=password', '/auth/v1/user']) {
    const r = await fetch(`${url}${path}`, { method: path.includes('token') ? 'POST' : 'GET' })
    assert.notEqual(r.status, 200, path)
    const body = await r.text()
    assert.doesNotMatch(body, /local-no-auth|access_token/, path)
  }
})

test("an extension-origin preflight allows exactly what the client sends", async () => {
  const r = await fetch(`${url}/rest/v1/readings`, {
    method: 'OPTIONS',
    headers: { Origin: EXT_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,prefer' },
  })
  assert.equal(r.status, 204)
  assert.equal(r.headers.get('access-control-allow-origin'), EXT_ORIGIN)
  assert.equal(r.headers.get('access-control-allow-headers'), 'content-type,prefer')
})
