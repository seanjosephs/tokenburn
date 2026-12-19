// Guardrail: no prose em dashes in user-facing UI strings or catalog metadata.
// Standalone missing-value sentinels ("—") remain allowed; prose " — " is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.js';

const EM_DASH = '\u2014';
const PROSE_EM_DASH = ` ${EM_DASH} `;

function walk(dir, exts) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

function stripComments(source, isHtml) {
  if (isHtml) return source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/([^:])\/\/.*$/, '$1'))
    .join('\n');
}

test('catalog plan labels, names, and quotas contain no em dashes', () => {
  const hits = [];
  for (const [provider, entry] of Object.entries(CATALOG)) {
    for (const plan of entry.plans) {
      for (const field of ['label', 'name', 'quota']) {
        const val = plan[field];
        if (typeof val === 'string' && val.includes(EM_DASH)) {
          hits.push(`${provider}.${plan.id}.${field}: ${val}`);
        }
      }
    }
  }
  assert.deepEqual(hits, []);
});

test('dashboard and extension user-facing source contains no prose em dashes', () => {
  const files = [
    ...walk('dashboard/src', ['.js', '.mjs']),
    'dashboard/index.html',
    ...walk('extension/src', ['.js', '.html']),
  ];
  const hits = [];
  for (const file of files) {
    const text = stripComments(readFileSync(file, 'utf8'), file.endsWith('.html'));
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(PROSE_EM_DASH)) {
        hits.push(`${file}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
