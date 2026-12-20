// node --test dashboard/test/logos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGOS, MONO_LOGOS, STRIP_LOGOS, logoFor, stripLogoFor } from '../vendor/logos/manifest.mjs';

const LOGO_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'logos');
const STACK = ['Claude Code', 'Codex', 'ChatGPT', 'Gemini', 'Google Flow'];

test('manifest maps all five current stack tools', () => {
  for (const tool of STACK) {
    assert.equal(typeof LOGOS[tool], 'string', `missing manifest entry: ${tool}`);
    assert.match(LOGOS[tool], /\.(svg|png)$/, `${tool} must map to an .svg or .png`);
  }
});

test('logoFor returns mapped file for known tools, null otherwise', () => {
  for (const tool of STACK) assert.equal(logoFor(tool), LOGOS[tool]);
  assert.equal(logoFor('Midjourney'), 'midjourney-new-color.png');
  assert.equal(logoFor(undefined), null);
});

test('every referenced file exists (colored default + mono + white strip variants)', () => {
  for (const file of new Set([
    ...Object.values(LOGOS), ...Object.values(MONO_LOGOS), ...Object.values(STRIP_LOGOS),
  ])) {
    assert.ok(existsSync(join(LOGO_DIR, file)), `missing file: ${file}`);
  }
});

test('STRIP_LOGOS maps all five stack tools to *-white.svg files', () => {
  for (const tool of STACK) {
    assert.equal(typeof STRIP_LOGOS[tool], 'string', `missing strip entry: ${tool}`);
    assert.match(STRIP_LOGOS[tool], /-white\.(svg|png)$/, `${tool} strip mark must be a white variant`);
  }
});

test('stripLogoFor returns mapped white file for known tools, null otherwise', () => {
  for (const tool of STACK) assert.equal(stripLogoFor(tool), STRIP_LOGOS[tool]);
  assert.equal(stripLogoFor('Midjourney'), 'midjourney-new-white.png');
  assert.equal(stripLogoFor('Suno'), 'suno-white.svg');
  assert.equal(stripLogoFor(undefined), null);
});

test('white strip variants are clean SVGs with baked #FFFFFF fills (no currentColor)', () => {
  for (const file of new Set(Object.values(STRIP_LOGOS))) {
    if (file.endsWith('.png')) continue;
    const body = readFileSync(join(LOGO_DIR, file), 'utf8');
    assert.ok(body.startsWith('<svg'), `${file} must start with <svg`);
    assert.ok(!body.includes('<script'), `${file} must not contain <script`);
    assert.match(body, /fill="#FFFFFF"/i, `${file} must bake a white fill`);
    assert.ok(!body.includes('currentColor'), `${file} must not rely on currentColor`);
    assert.ok(body.includes('viewBox='), `${file} must keep its viewBox`);
  }
});

test('colored + mono manifests untouched by the strip work (popover keeps colored marks)', () => {
  assert.deepEqual(LOGOS, {
    "Claude Code": "claude-color.svg",
    "Claude Enterprise": "claude-enterprise-color.svg",
    "Codex": "openai-color.svg",
    "ChatGPT": "openai-color.svg",
    "Gemini": "gemini-color.svg",
    "Antigravity": "antigravity-color.svg",
    "Google Flow": "flow-new-color.png",
    "Codex CLI": "openai-color.svg",
    "Gemini App": "gemini-color.svg",
    "DeepSeek API": "deepseek-color.svg",
    "GitHub Copilot": "copilot-white.svg",
    "HeyGen": "heygen-color.svg",
    "Mistral": "mistral-color.svg",
    "Runway": "runway-color.png",
    "Grok / xAI API": "grok-new-color.png",
    "Kling (via fal.ai)": "kling-new-color.png",
    "Agent Opus": "opus-new-color.png",
    "Cursor": "cursor-white.svg",
    "Perplexity API": "perplexity-color.svg",
    "Midjourney": "midjourney-new-color.png",
    "Suno": "suno-color.svg",
    "ElevenLabs": "elevenlabs-color.svg",
    "Supabase": "supabase-color.svg",
    "Cloudflare": "cloudflare-color.svg",
    "Replit": "replit-color.svg",
    "Windsurf": "windsurf-color.svg",
    "v0": "v0-color.svg",
    "Descript": "descript-color.svg",
    "Luma Dream Machine": "luma-color.png",
    "OpusClip": "opusclip-color.png",
    "Recraft": "recraft-color.png",
  });
  assert.deepEqual(MONO_LOGOS, {
    "Claude Code": "claude.svg",
    "Claude Enterprise": "claude.svg",
    "Codex": "openai.svg",
    "ChatGPT": "openai.svg",
    "Gemini": "gemini.svg",
    "Antigravity": "antigravity.svg",
    "Google Flow": "flow-new.png",
    "Codex CLI": "openai.svg",
    "Gemini App": "gemini.svg",
    "DeepSeek API": "deepseek.svg",
    "GitHub Copilot": "copilot.svg",
    "HeyGen": "heygen.svg",
    "Mistral": "mistral.svg",
    "Runway": "runway.png",
    "Grok / xAI API": "grok-new-mono.png",
    "Kling (via fal.ai)": "kling-new-mono.png",
    "Agent Opus": "opus.png",
    "Cursor": "cursor.svg",
    "Perplexity API": "perplexity.svg",
    "Midjourney": "midjourney-new-mono.png",
    "Suno": "suno.svg",
    "ElevenLabs": "elevenlabs.svg",
    "Supabase": "supabase.svg",
    "Cloudflare": "cloudflare.svg",
    "Replit": "replit.svg",
    "Windsurf": "windsurf.svg",
    "v0": "v0.svg",
    "Descript": "descript.svg",
    "Luma Dream Machine": "luma.png",
    "OpusClip": "opusclip.png",
    "Recraft": "recraft.png",
  });
});

test('default (colored) logos are clean SVGs with baked brand fills', () => {
  for (const file of new Set(Object.values(LOGOS))) {
    if (file.endsWith('.png')) continue;
    const body = readFileSync(join(LOGO_DIR, file), 'utf8');
    assert.ok(body.startsWith('<svg'), `${file} must start with <svg`);
    assert.ok(!body.includes('<script'), `${file} must not contain <script`);
    assert.match(body, /fill="(#[0-9A-Fa-f]{3,8}|url\(#)/, `${file} must bake real colors (not currentColor)`);
    assert.ok(body.includes('viewBox='), `${file} must keep its viewBox`);
  }
});

test('mono variants stay currentColor (template/tray use)', () => {
  for (const file of new Set(Object.values(MONO_LOGOS))) {
    if (file.endsWith('.png')) continue;
    const body = readFileSync(join(LOGO_DIR, file), 'utf8');
    assert.ok(body.includes('fill="currentColor"'), `${file} must use currentColor`);
    assert.ok(!body.includes('<script'), `${file} must not contain <script`);
  }
});

// TT-052. Every mapped PNG must be a MARK, not a mark on a plate — the owner's
// rule is "just the logo, no box around it". Eight opaque plates shipped
// unchallenged because the SVG content gates above `continue` on .png, so this
// checks the pixels instead: all four corners must be fully transparent.
//
// Minimal decoder rather than a dependency — enough for the 8-bit,
// non-interlaced, truecolour/greyscale-with-alpha files the manifest maps.
function cornerAlpha(file) {
  const buf = readFileSync(join(LOGO_DIR, file));
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  const depth = buf[24], colorType = buf[25], interlace = buf[28];
  assert.equal(depth, 8, `${file}: expected 8-bit`);
  assert.equal(interlace, 0, `${file}: expected non-interlaced`);
  assert.ok(colorType === 6 || colorType === 4, `${file}: no alpha channel (colorType ${colorType}) — it cannot be anything but a plate`);
  const channels = colorType === 6 ? 4 : 2;

  const idat = [];
  for (let off = 8; off + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
    if (type === 'IEND') break;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  // Undo the five PNG scanline filters; alpha is the last byte of each pixel.
  for (let y = 0, pos = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const cur = raw[pos + x];
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let val;
      if (filter === 0) val = cur;
      else if (filter === 1) val = cur + a;
      else if (filter === 2) val = cur + b;
      else if (filter === 3) val = cur + ((a + b) >> 1);
      else {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        val = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[y * stride + x] = val & 0xff;
    }
    pos += stride;
  }
  const at = (x, y) => out[y * stride + x * channels + (channels - 1)];
  return [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
}

test('no mapped PNG carries a baked-in background plate', () => {
  const pngs = new Set();
  for (const map of [LOGOS, MONO_LOGOS, STRIP_LOGOS])
    for (const file of Object.values(map)) if (file.endsWith('.png')) pngs.add(file);
  assert.ok(pngs.size > 0, 'expected the manifest to map at least one PNG');
  for (const file of [...pngs].sort())
    assert.deepEqual(cornerAlpha(file), [0, 0, 0, 0], `${file}: opaque corner — a plate, not a mark`);
});
