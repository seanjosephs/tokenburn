// Stand-in for helper/src/index.mjs, for local/test/helper-endpoints.test.mjs.
// The store runs it through TOKENBURN_HELPER_ENTRY. It prints exactly what it
// was started with, so a test can see that nothing a caller sent got here.
//   TOKENBURN_STANDIN_HELPER_CONTROL  path to a JSON file read on each start:
//     { "sleepMs": 0, "pidFile": null }  wait before answering; write the pid
import { readFileSync, writeFileSync } from 'node:fs'

let control = {}
try { control = JSON.parse(readFileSync(process.env.TOKENBURN_STANDIN_HELPER_CONTROL, 'utf8')) } catch {}
if (control.pidFile) writeFileSync(control.pidFile, String(process.pid))
if (control.sleepMs) await new Promise((r) => setTimeout(r, control.sleepMs))
console.log(JSON.stringify({ argv: process.argv.slice(2), storeUrl: process.env.TOKENBURN_STORE_URL ?? null }))
