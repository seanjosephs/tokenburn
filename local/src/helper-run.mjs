// The store runs the helper for the dashboard: "Find my tools" (discover) and
// "read everything now" (run). server.mjs maps the result straight to a reply.
//
// The command line is one of the two fixed ones below. Nothing a caller sends
// is passed on: these functions take no arguments, the child gets no stdin, and
// there is no shell. The child is told this store's own address in
// TOKENBURN_STORE_URL, so a scratch store on another port is the one it writes
// to, whatever the helper's config file says.
//
// One child at a time, across both: a request made while one is running gets
// 409. A child still running at the time limit is killed and the answer is 504.
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

export const HELPER_ARGS = { discover: ['--discover', '--json'], run: [] }
export const HELPER_TIMEOUT_MS = 60_000
const LOG_LINES = 40
const KEEP_BYTES = 1_000_000

const lastLines = (text, n = LOG_LINES) =>
  text.split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-n).join('\n')

// Readings the run wrote: the mapped ones plus any tracked "also reported" ones.
function readingsWritten(text) {
  let n = 0
  for (const m of text.matchAll(/\bwrote (\d+) reading\(s\)|(\d+) tracked reading\(s\) written/g)) n += Number(m[1] ?? m[2])
  return n
}

export function createHelperRunner({
  entry, storeUrl,
  node = process.execPath, env = process.env, spawn = nodeSpawn, exists = existsSync,
  timeoutMs = HELPER_TIMEOUT_MS,
}) {
  let running = false

  // Resolves, never rejects: { code, stdout, all } | { timedOut } | { failed }.
  const exec = (args) => new Promise((resolve) => {
    const child = spawn(node, [entry, ...args], {
      env: { ...env, TOKENBURN_STORE_URL: storeUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let all = ''
    let timedOut = false
    const keep = (s) => (s.length > KEEP_BYTES ? s.slice(-KEEP_BYTES) : s)
    // Decoded per stream, so a character cut in two by a chunk boundary is whole.
    const out = new StringDecoder('utf8')
    const err = new StringDecoder('utf8')
    child.stdout?.on('data', (c) => { const s = out.write(c); stdout = keep(stdout + s); all = keep(all + s) })
    child.stderr?.on('data', (c) => { all = keep(all + err.write(c)) })
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    const done = (result) => { clearTimeout(timer); resolve(result) }
    child.on('error', () => done({ failed: true }))
    child.on('close', (code) => done(timedOut ? { timedOut: true } : { code, stdout, all }))
  })

  async function once(args, shape) {
    if (running) return { status: 409, body: { message: 'The helper is already running. Try again when it has finished.' } }
    if (!exists(entry)) return { status: 500, body: { message: 'This install has no helper to run.' } }
    running = true
    try {
      const r = await exec(args)
      if (r.failed) return { status: 500, body: { message: 'The helper could not be started.' } }
      if (r.timedOut) {
        return { status: 504, body: { message: `The helper did not finish within ${Math.round(timeoutMs / 1000)} seconds and was stopped.` } }
      }
      return shape(r)
    } finally { running = false }
  }

  return {
    // -> the helper's own JSON document (helper/src/discover.mjs).
    discover: () => once(HELPER_ARGS.discover, (r) => {
      let body = null
      if (r.code === 0) { try { body = JSON.parse(r.stdout) } catch { body = null } }
      if (body && typeof body === 'object') return { status: 200, body }
      return { status: 502, body: { message: 'The helper could not list what is on this machine.', code: r.code, log: lastLines(r.all) } }
    }),
    // -> { ok, code, wrote, log }: log is the last 40 lines the helper printed,
    // one string, each line still starting with its ISO time.
    run: () => once(HELPER_ARGS.run, (r) => ({
      status: 200,
      body: { ok: r.code === 0, code: r.code, wrote: readingsWritten(r.all), log: lastLines(r.all) },
    })),
  }
}
