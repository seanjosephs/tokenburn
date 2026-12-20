// Guardrail: no prose em dashes in user-facing UI strings or catalog metadata.
// Standalone missing-value sentinels ("—") remain allowed; prose " — " is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.js';

const EM_DASH = '\u2014';
const PROSE_EM_DASH = ` ${EM_DASH} `;

function walk(dir, exts) {
  if (!existsSync(dir)) return [];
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

function loadExcludes() {
  return readFileSync('release/EXCLUDE.txt', 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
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
    'dashboard/compact.html',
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

test('public markdown documentation contains no prose em dashes', () => {
  const excludes = loadExcludes();
  const candidates = [
    'README.md',
    'db/README.md',
    'local/README.md',
    'helper/README.md',
    'extension/README.md',
    'dashboard/README.md',
    'dashboard/vendor/logos/README.md',
    'desktop/README.md',
    ...walk('docs', ['.md']),
    ...walk('prompts', ['.md']),
    ...walk('release', ['.md']),
  ].filter((file) => existsSync(file) && !excludes.some((ex) => file === ex || file.startsWith(ex)));

  const hits = [];
  for (const file of candidates) {
    let text = readFileSync(file, 'utf8');
    // Preserve line numbers while stripping fenced code blocks and inline code spans.
    text = text.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ''));
    text = text.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      // Strip standalone empty table cells ("| — |") so missing-value sentinels remain allowed.
      let line = lines[i].replace(/\|\s*\u2014\s*(?=\|)/g, '| ');
      if (file === 'release/EVIDENCE.md') {
        // Historical quoted tool output in EVIDENCE.md is verbatim evidence.
        line = line.replace(/"[^"]*"/g, '');
      }
      if (line.includes(PROSE_EM_DASH)) {
        hits.push(`${file}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
