// Tests for local/src/user-files.mjs: what a bundled store publishes outside the
// app, and what a checkout leaves where it is. [TT-090]
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishUserFiles } from '../src/user-files.mjs'

function fakeRoot(base, rel) {
  const root = join(base, rel)
  mkdirSync(join(root, 'extension', 'src'), { recursive: true })
  mkdirSync(join(root, 'helper'), { recursive: true })
  writeFileSync(join(root, 'extension', 'manifest.json'), '{"name":"v2"}')
  writeFileSync(join(root, 'extension', 'src', 'a.js'), '//')
  writeFileSync(join(root, 'helper', 'local-config.example.json'), '{}')
  return root
}

test('a checkout publishes nothing and points at its own folders', () => {
  const base = mkdtempSync(join(tmpdir(), 'tb-uf-'))
  const root = fakeRoot(base, 'repo')
  const support = join(base, 'support')
  const out = publishUserFiles(root, { env: { TOKENBURN_SUPPORT_DIR: support } })
  assert.equal(out.extensionDir, join(root, 'extension'))
  assert.equal(out.helperConfigPath, join(root, 'helper', 'local-config.json'))
  assert.ok(!existsSync(support), 'nothing is written outside a checkout')
})

test('a bundled store copies the extension and the config example out, replacing an older copy', () => {
  const base = mkdtempSync(join(tmpdir(), 'tb-uf-'))
  const root = fakeRoot(base, 'Tokenburn.app/Contents/Resources/resources')
  const support = join(base, 'support')
  mkdirSync(join(support, 'extension'), { recursive: true })
  writeFileSync(join(support, 'extension', 'manifest.json'), '{"name":"v1"}')
  writeFileSync(join(support, 'extension', 'gone.js'), '//')
  writeFileSync(join(support, 'local-config.json'), '{"apiKeys":{"x":"keep"}}')

  const out = publishUserFiles(root, { env: { TOKENBURN_SUPPORT_DIR: support } })
  assert.equal(out.extensionDir, join(support, 'extension'))
  assert.equal(readFileSync(join(support, 'extension', 'manifest.json'), 'utf8'), '{"name":"v2"}')
  assert.ok(existsSync(join(support, 'extension', 'src', 'a.js')))
  assert.ok(!existsSync(join(support, 'extension', 'gone.js')), 'a file the new version dropped does not linger')
  assert.equal(out.helperConfigPath, join(support, 'local-config.json'))
  assert.equal(out.helperConfigExample, join(support, 'local-config.example.json'))
  assert.equal(readFileSync(join(support, 'local-config.json'), 'utf8'), '{"apiKeys":{"x":"keep"}}', 'the real config is never touched')
})

test('a bundle with no extension inside reports none rather than a path that is not there', () => {
  const base = mkdtempSync(join(tmpdir(), 'tb-uf-'))
  const root = join(base, 'Tokenburn.app/Contents/Resources/resources')
  mkdirSync(join(root, 'helper'), { recursive: true })
  const out = publishUserFiles(root, { env: { TOKENBURN_SUPPORT_DIR: join(base, 'support') } })
  assert.equal(out.extensionDir, null)
  assert.equal(out.helperConfigExample, null)
})
