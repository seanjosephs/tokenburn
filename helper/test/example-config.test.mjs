// The example config is the only place a user learns which sections exist. It
// drifted once: three readers shipped with no section here, and two API keys
// were listed that nothing reads. These tests tie it to the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(join(HERE, '..', 'local-config.example.json'), 'utf8'));
const index = readFileSync(join(HERE, '..', 'src', 'index.mjs'), 'utf8');
const pollers = readFileSync(join(HERE, '..', 'src', 'readers', 'api-pollers.mjs'), 'utf8');

test('every API key the example offers is one a poller reads', () => {
  for (const key of Object.keys(example.apiKeys).filter((k) => k !== '_doc')) {
    assert.match(pollers, new RegExp(`keys\\.${key}\\b`), `apiKeys.${key} is offered but no poller reads it`);
  }
});

test('every API key a poller reads is offered in the example', () => {
  const read = new Set([...pollers.matchAll(/\bkeys\.([a-z]+)\b/g)].map((m) => m[1]));
  for (const key of read) assert.ok(key in example.apiKeys, `a poller reads apiKeys.${key}; the example does not offer it`);
});

// The sections the helper reads: everything it takes off the loaded config
// (cfg.X), everything a reader in the `readers` list is handed (c.X inside that
// list only, since `c` names other things elsewhere in the file), and apiKeys,
// which the pollers read off the whole config.
function sectionsRead() {
  const readers = index.slice(index.indexOf('const readers = ['), index.indexOf('async function collect'));
  const names = new Set([
    ...[...index.matchAll(/\bcfg\.([a-zA-Z]+)\b/g)].map((m) => m[1]),
    ...[...readers.matchAll(/\bc\.([a-zA-Z]+)\b/g)].map((m) => m[1]),
  ]);
  if (/config\.apiKeys\b/.test(pollers)) names.add('apiKeys');
  // url is the loopback store address and is deliberately not offered: the
  // default is the only store there is.
  names.delete('url');
  return names;
}

test('every reader section the helper reads is in the example', () => {
  const read = sectionsRead();
  assert.ok(read.size >= 8, `expected to find the reader sections, found ${[...read].join(', ')}`);
  for (const section of read) {
    assert.ok(section in example, `the helper reads config.${section}; the example has no such section`);
  }
});

test('every section in the example is one the helper reads', () => {
  const read = sectionsRead();
  for (const section of Object.keys(example).filter((k) => k !== '_doc')) {
    assert.ok(read.has(section), `the example offers ${section}; the helper never reads it`);
  }
});

test('the example holds no key material', () => {
  const walk = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (k === '_doc' ? [] : walk(x))) : [v]);
  for (const v of walk(example.apiKeys)) assert.equal(v, '', 'an API key slot in the example must be empty');
});
