// Tests for local/src/helper-job.mjs: a scheduled helper counts as installed
// only while the node and the script its LaunchAgent names still exist.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { helperJobStatus, helperPlistPath, programArguments } from '../src/helper-job.mjs'

// The plist exactly as helper/schedule/install.sh writes it.
const plistXml = (node, script) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.tokentool.helper</string>
  <key>ProgramArguments</key><array><string>${node}</string><string>${script}</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
</dict></plist>
`

function fakeHome() {
  const home = mkdtempSync(join(tmpdir(), 'tb-hj-'))
  mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true })
  const node = join(home, 'node-bin', 'node')
  const script = join(home, 'Tokenburn.app', 'helper', 'src', 'index.mjs')
  mkdirSync(join(home, 'node-bin'), { recursive: true })
  mkdirSync(join(home, 'Tokenburn.app', 'helper', 'src'), { recursive: true })
  writeFileSync(node, '')
  writeFileSync(script, '')
  return { home, node, script }
}

test('no plist: not installed, and nothing to report', () => {
  const { home } = fakeHome()
  assert.deepEqual(helperJobStatus({ home }), { installed: false, problem: null })
})

test('a plist whose node and script exist is installed', () => {
  const { home, node, script } = fakeHome()
  writeFileSync(helperPlistPath(home), plistXml(node, script))
  assert.deepEqual(helperJobStatus({ home }), { installed: true, problem: null })
})

test('a plist whose node is gone is not installed, and says which node', () => {
  const { home, node, script } = fakeHome()
  writeFileSync(helperPlistPath(home), plistXml(node, script))
  rmSync(node)
  assert.deepEqual(helperJobStatus({ home }), { installed: false, problem: { kind: 'node-missing', path: node } })
})

test('a plist whose script is gone (the app moved) is not installed', () => {
  const { home, node, script } = fakeHome()
  writeFileSync(helperPlistPath(home), plistXml(node, script))
  rmSync(join(home, 'Tokenburn.app'), { recursive: true })
  assert.deepEqual(helperJobStatus({ home }), { installed: false, problem: { kind: 'script-missing', path: script } })
})

test('a plist it cannot read the arguments of still counts as installed', () => {
  const { home } = fakeHome()
  writeFileSync(helperPlistPath(home), 'bplist00 not xml')
  assert.deepEqual(helperJobStatus({ home }), { installed: true, problem: null })
})

test('programArguments reads paths with spaces and XML escapes', () => {
  const xml = plistXml('/Users/some one/.nvm/versions/node/v24.21.0/bin/node', '/Apps &amp; Tools/Tokenburn.app/x.mjs')
  assert.deepEqual(programArguments(xml),
    ['/Users/some one/.nvm/versions/node/v24.21.0/bin/node', '/Apps & Tools/Tokenburn.app/x.mjs'])
  assert.equal(programArguments('<plist></plist>'), null)
})
