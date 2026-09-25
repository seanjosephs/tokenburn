// Whether the scheduled helper can actually run.
//
// The LaunchAgent that helper/schedule/install.sh writes names two absolute
// paths: the node it runs and the helper script inside the checkout or the app.
// When that node goes away (an nvm uninstall, a Homebrew cleanup) or the app is
// moved, the plist is still there and launchd keeps retrying it, exiting 78
// every time. "The plist exists" then said the helper was installed while
// nothing ran, and the setup guide kept its step ticked. Checking the paths the
// plist names tells those apart.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const HELPER_LABEL = 'com.tokentool.helper'

export const helperPlistPath = (home = homedir()) =>
  join(home, 'Library', 'LaunchAgents', `${HELPER_LABEL}.plist`)

const unescapeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&')

// The ProgramArguments strings of an XML plist, or null when there are none to
// read (a binary plist, or a hand-edited file). Null means the caller knows only
// that the file exists.
export function programArguments(xml) {
  const m = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(String(xml ?? ''))
  if (!m) return null
  return [...m[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((x) => unescapeXml(x[1]))
}

// { installed, problem }. problem is null, or { kind, path } for the first path
// the job names that is gone: 'node-missing' or 'script-missing'. A job with a
// problem is not installed in any sense that matters, so installed is false and
// the setup guide asks for the command again, which rewrites the job.
export function helperJobStatus({
  home = homedir(),
  exists = existsSync,
  read = (p) => readFileSync(p, 'utf8'),
} = {}) {
  const plist = helperPlistPath(home)
  if (!exists(plist)) return { installed: false, problem: null }
  let args = null
  try { args = programArguments(read(plist)) } catch { args = null }
  if (!args || args.length < 2) return { installed: true, problem: null }
  const [node, script] = args
  if (!exists(node)) return { installed: false, problem: { kind: 'node-missing', path: node } }
  if (!exists(script)) return { installed: false, problem: { kind: 'script-missing', path: script } }
  return { installed: true, problem: null }
}
