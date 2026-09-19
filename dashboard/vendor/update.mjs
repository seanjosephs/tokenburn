#!/usr/bin/env node
// Vendors every runtime dependency into dashboard/vendor/ so the dashboard
// works OFFLINE and never calls a CDN at load (privacy + Tauri bundling).
// This script is the ONLY thing that ever talks to a CDN. Run it manually to
// refresh pins: `node dashboard/vendor/update.mjs`. Commit the output.
//
// Zero deps. Strategy: esm.sh `?bundle` entries return a tiny re-export
// wrapper pointing at the real `.bundle.mjs`; we follow that, then BFS the
// bundle's absolute `/…` imports (node polyfills etc.), mirror them under
// vendor/esm/, and rewrite absolute imports to relative. Bare specifiers
// (e.g. `react`) are left for the page's import map to resolve.

import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ESM = 'https://esm.sh';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17 Safari/605.1.15';

// bare specifier -> esm.sh entry (with ?bundle). Pins are exact on purpose.
const ENTRIES = {
  'react': `${ESM}/react@18.3.1?bundle&target=es2022`,
  'react-dom/client': `${ESM}/react-dom@18.3.1/client?bundle&target=es2022&external=react`,
  'htm': `${ESM}/htm@3.1.1?bundle&target=es2022`,
  '@supabase/supabase-js': `${ESM}/@supabase/supabase-js@2.110.0?bundle&target=es2022`,
};

const FONTS_CSS =
  'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap';
const TAILWIND = 'https://cdn.tailwindcss.com';

async function get(url, headers = {}) {
  const r = await fetch(url, { headers, redirect: 'follow' });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
}
async function text(url, headers) { return (await get(url, headers)).text(); }

// esm.sh absolute import/re-export paths inside a module body: "/foo/bar.mjs"
const ABS = /(from|import)\s*["'](\/[^"']+)["']/g;
const absPaths = (src) => [...src.matchAll(ABS)].map((m) => m[2]);
const stripSourcemap = (s) => s.replace(/\n?\/\/# sourceMappingURL=.*$/m, '') + '\n';

// A `?bundle` entry is a 2-line wrapper: `export * from "/…bundle.mjs"`.
// Return the real absolute path it points at (or null if the entry IS a module).
function wrapperTarget(src) {
  const m = src.match(/export\s*\*\s*from\s*["'](\/[^"']+)["']/);
  return m ? m[1] : null;
}

async function main() {
  const esmDir = join(HERE, 'esm');
  await rm(esmDir, { recursive: true, force: true });

  const importmap = {};
  const seen = new Set();      // absolute paths already fetched
  const queue = [];            // absolute paths still to fetch

  // Resolve each entry to its real bundle path, seed the queue.
  for (const [spec, entry] of Object.entries(ENTRIES)) {
    const body = await text(entry);
    const real = wrapperTarget(body) ?? new URL(entry).pathname; // fallback: entry is the module
    importmap[spec] = `./vendor/esm${real}`;
    if (!seen.has(real)) { seen.add(real); queue.push(real); }
  }

  // BFS the absolute-import closure, mirror + rewrite to relative.
  let count = 0;
  while (queue.length) {
    const abs = queue.shift();
    const src = stripSourcemap(await text(ESM + abs));
    const deps = absPaths(src);
    for (const d of deps) if (!seen.has(d)) { seen.add(d); queue.push(d); }
    // rewrite each absolute import to a path relative to THIS module
    let out = src;
    for (const d of new Set(deps)) {
      const rel = posix.relative(posix.dirname(abs), d);
      const relSpec = rel.startsWith('.') ? rel : './' + rel;
      out = out.replaceAll(`"${d}"`, `"${relSpec}"`).replaceAll(`'${d}'`, `'${relSpec}'`);
    }
    const dest = join(esmDir, abs);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, out);
    count++;
  }
  console.log(`esm: ${count} modules vendored under vendor/esm/`);

  // Tailwind Play runtime — one self-contained file, self-hosts as-is.
  const tw = await text(TAILWIND);
  await writeFile(join(HERE, 'tailwind-play.js'), stripSourcemap(tw));
  console.log(`tailwind: ${(tw.length / 1024 | 0)}KB -> vendor/tailwind-play.js`);

  // Google Fonts: fetch CSS with a browser UA to get woff2, localize each url().
  const fontsDir = join(HERE, 'fonts');
  await rm(fontsDir, { recursive: true, force: true });
  await mkdir(fontsDir, { recursive: true });
  let css = await text(FONTS_CSS, { 'User-Agent': UA });
  const urls = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/g)].map((m) => m[1]);
  let fi = 0;
  for (const u of [...new Set(urls)]) {
    const name = `f${fi++}-${u.split('/').pop()}`;
    const buf = Buffer.from(await (await get(u)).arrayBuffer());
    await writeFile(join(fontsDir, name), buf);
    css = css.replaceAll(u, `./fonts/${name}`);
  }
  await writeFile(join(HERE, 'fonts.css'), css);
  console.log(`fonts: ${fi} woff2 -> vendor/fonts/, css -> vendor/fonts.css`);

  // Emit the import map for index.html (paste into the <script type="importmap">).
  await writeFile(join(HERE, 'importmap.json'), JSON.stringify({ imports: importmap }, null, 2) + '\n');
  console.log('importmap -> vendor/importmap.json:\n' + JSON.stringify(importmap, null, 2));
}

main().catch((e) => { console.error('vendor update failed:', e.message); process.exit(1); });
