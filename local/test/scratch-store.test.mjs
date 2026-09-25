// Tests for local/test/scratch-store.mjs: a test that starts a server never
// ends up talking to an installed store instead.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { scratchPort, waitForOwnStore, INSTALLED_PORT } from './scratch-store.mjs'

// A /healthz that reports the given data directory, on a port the OS picks.
async function fakeStore(dataDir) {
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, dataDir }))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  return { srv, url: `http://127.0.0.1:${srv.address().port}` }
}

test('scratchPort draws again rather than hand out the installed store port', () => {
  const real = Math.random
  const draws = [(INSTALLED_PORT - 6500 + 0.5) / 400, 0.5]
  try {
    Math.random = () => draws.shift() ?? 0.5
    const port = scratchPort()
    assert.notEqual(port, INSTALLED_PORT)
    assert.equal(port, 6700)
  } finally { Math.random = real }
})

test('waitForOwnStore refuses a store keeping its data somewhere else', async () => {
  const { srv, url } = await fakeStore('/Users/someone/Library/Application Support/Tokenburn/pgdata')
  try {
    await assert.rejects(waitForOwnStore(url, '/tmp/tokenburn-client-abc', 3000), /refusing to test against/)
  } finally { srv.close() }
})

test('waitForOwnStore accepts the store the test started', async () => {
  const { srv, url } = await fakeStore('/tmp/tokenburn-client-abc')
  try {
    const health = await waitForOwnStore(url, '/tmp/tokenburn-client-abc', 3000)
    assert.equal(health.ok, true)
  } finally { srv.close() }
})
