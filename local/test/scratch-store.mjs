// Scratch stores for tests that start a real server.
//
// The random port range these tests pick from includes 6601, the port an
// installed Tokenburn listens on. A test whose own server could not bind there
// would then have waited on /healthz, got an answer from the installed store,
// and run its inserts and updates against someone's real data. So a test never
// picks 6601, and it only proceeds once the store answering is the one it
// started: the one keeping its data in the test's own directory.
export const INSTALLED_PORT = 6601

export function scratchPort() {
  let port
  do { port = 6500 + Math.floor(Math.random() * 400) } while (port === INSTALLED_PORT)
  return port
}

// Resolves with the scratch store's /healthz once it answers, and rejects if
// the store answering on url keeps its data anywhere but dir.
export async function waitForOwnStore(url, dir, ms = 90000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    let health = null
    try {
      const r = await fetch(`${url}/healthz`)
      if (r.ok) health = await r.json()
    } catch {}
    if (health) {
      if (health.dataDir !== dir) {
        throw new Error(`refusing to test against ${url}: it keeps its data in ${health.dataDir}, not in this test's ${dir}`)
      }
      return health
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`the scratch store on ${url} never answered`)
}
