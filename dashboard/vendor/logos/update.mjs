#!/usr/bin/env node
// Vendors monochrome brand glyphs from Simple Icons (CC0) into
// dashboard/vendor/logos/. This script is the ONLY thing that ever talks to
// the web for logos — the dashboard/tray load the committed .svg files and
// make ZERO runtime fetches. Refresh: `node dashboard/vendor/logos/update.mjs`
// then commit the output. Pin is exact on purpose.
//
// Normalization: fill="currentColor" on the <svg> root, hardcoded fills
// stripped from paths, viewBox kept, <title>/comments/scripts removed.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// key -> [simple-icons slug, exact npm version pin]. Pins are per-mark
// because OpenAI's icon was removed from simple-icons in v16 (brand
// takedown); 15.14.0 is the last release that ships it.
// flow.svg is the Google 'G' (Simple Icons has no Google Labs / Flow mark);
// openai.svg serves both Codex CLI and ChatGPT.
const MARKS = {
  claude: ['claude', '16.24.1'],       // Anthropic's Claude spark
  openai: ['openai', '15.14.0'],       // OpenAI knot (Codex CLI + ChatGPT)
  gemini: ['googlegemini', '16.24.1'],
  flow: ['google', '16.24.1'],         // honest substitute: Google 'G'
  // TT-052. A third value means "also emit -color.svg and -white.svg from this
  // glyph". The older four above keep their hand-made variants untouched.
  // Where a brand's own hex is black or near-black it is rendered white
  // instead: the dashboard ground is #09090b, and an honest mark nobody can
  // see is worse than a tinted one.
  elevenlabs: ['elevenlabs', '16.28.0', '#FFFFFF'],   // brand black -> white
  supabase:   ['supabase',   '16.28.0', '#3FCF8E'],
  cloudflare: ['cloudflare', '16.28.0', '#F38020'],
  replit:     ['replit',     '16.28.0', '#F26207'],
  windsurf:   ['windsurf',   '16.28.0', '#FFFFFF'],   // brand #0B100F -> white
  v0:         ['v0',         '16.28.0', '#FFFFFF'],   // brand black -> white
  suno:       ['suno',       '16.28.0', '#FFFFFF'],   // brand black -> white
};

// Bake a literal fill in place of currentColor, for <img>/canvas contexts that
// inherit nothing.
const paint = (svg, hex) => svg.replace('<svg fill="currentColor"', `<svg fill="${hex}"`);

function normalize(svg) {
  if (!svg.trimStart().startsWith('<svg')) throw new Error('not an SVG');
  return svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/\s(?:fill|role)="[^"]*"/g, '')
    .replace(/^<svg/, '<svg fill="currentColor"')
    .trim() + '\n';
}

await mkdir(HERE, { recursive: true });
for (const [key, [slug, version, color]] of Object.entries(MARKS)) {
  const r = await fetch(`https://cdn.jsdelivr.net/npm/simple-icons@${version}/icons/${slug}.svg`);
  if (!r.ok) throw new Error(`${r.status} ${slug}`);
  const out = normalize(await r.text());
  await writeFile(join(HERE, `${key}.svg`), out);
  let also = '';
  if (color) {
    await writeFile(join(HERE, `${key}-color.svg`), paint(out, color));
    await writeFile(join(HERE, `${key}-white.svg`), paint(out, '#FFFFFF'));
    also = ` + -color(${color}) + -white`;
  }
  console.log(`wrote ${key}.svg (${out.length} bytes, slug=${slug})${also}`);
}
