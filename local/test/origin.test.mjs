// Tests for local/src/origin.mjs: which browser contexts may reach the store.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { originAllowed, hostAllowed } from '../src/origin.mjs'

test('the dashboard, the app shell, the extension and non-browser callers pass', () => {
  for (const o of [undefined, '', 'http://127.0.0.1:6601', 'http://localhost:6601', 'tauri://localhost',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop'])
    assert.equal(originAllowed(o, 6601), true, String(o))
})

test('any other page is refused, including a sandboxed one and another loopback port', () => {
  for (const o of ['https://evil.example', 'null', 'http://127.0.0.1:8080', 'http://localhost', 'file://',
    'chrome-extension://short', 'https://127.0.0.1:6601'])
    assert.equal(originAllowed(o, 6601), false, o)
})

test('a rebound hostname is refused by Host', () => {
  assert.equal(hostAllowed('127.0.0.1:6601', 6601), true)
  assert.equal(hostAllowed('localhost:6601', 6601), true)
  for (const h of ['evil.example:6601', '127.0.0.1:6602', 'evil.example', undefined])
    assert.equal(hostAllowed(h, 6601), false, String(h))
})
