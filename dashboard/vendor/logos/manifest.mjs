// Brand logo manifest — maps tool names to vendored SVG glyphs in this dir.
// Source: Simple Icons (https://simpleicons.org, CC0-1.0) glyph paths, fetched
// 2026-07-03 via `node dashboard/vendor/logos/update.mjs` (pinned versions
// live there); *-color.svg variants bake the official brand colors so <img>
// renders them without CSS inheritance (owner's call: full-color marks are
// the row identifier — no tool-name text needed).
// The dashboard/tray NEVER fetch these from the web at runtime — the .svg
// files are committed. Notes: ChatGPT and Codex CLI share the OpenAI mark
// (white); gemini-color carries the official gradient; Google Flow uses the
// four-color Google 'G' (no distinct Flow/Labs mark exists). Callers getting
// null fall back to the brand-tinted monogram.

export const LOGOS = {
  'Claude Code': 'claude-color.svg',
  'Claude Enterprise': 'claude-enterprise-color.svg',
  'Codex': 'openai-color.svg',
  'ChatGPT': 'openai-color.svg',
  'Gemini': 'gemini-color.svg',
  'Antigravity': 'antigravity-color.svg',
  'Google Flow': 'flow-new-color.png',
  'Codex CLI': 'openai-color.svg',   // pre-migration-12 name
  'Gemini App': 'gemini-color.svg',  // pre-migration-12 name
  'DeepSeek API': 'deepseek-color.svg',
  'GitHub Copilot': 'copilot-white.svg',   // -color.svg is fill=#000000, invisible on #09090b
  'HeyGen': 'heygen-color.svg',
  'Mistral': 'mistral-color.svg',
  'Runway': 'runway-color.png',
  'Grok / xAI API': 'grok-new-color.png',
  'Kling (via fal.ai)': 'kling-new-color.png',
  'Agent Opus': 'opus-new-color.png',
  'Cursor': 'cursor-white.svg',            // -color.svg is fill=#000000
  'Perplexity API': 'perplexity-color.svg',
  'Midjourney': 'midjourney-new-color.png',
  'Suno': 'suno-color.svg',
  'ElevenLabs': 'elevenlabs-color.svg',
  'Supabase': 'supabase-color.svg',
  'Cloudflare': 'cloudflare-color.svg',
  'Replit': 'replit-color.svg',
  'Windsurf': 'windsurf-color.svg',
  'v0': 'v0-color.svg',
  // Fetched from each vendor's own site — none is in Simple Icons.
  'Descript': 'descript-color.svg',
  'Luma Dream Machine': 'luma-color.png',
  'OpusClip': 'opusclip-color.png',
  'Recraft': 'recraft-color.png',
};

// Monochrome currentColor variants — for template-style contexts (e.g. a
// future light-menu-bar mode) where baked colors don't work.
export const MONO_LOGOS = {
  'Claude Code': 'claude.svg',
  'Claude Enterprise': 'claude.svg',
  'Codex': 'openai.svg',
  'ChatGPT': 'openai.svg',
  'Gemini': 'gemini.svg',
  'Antigravity': 'antigravity.svg',
  'Google Flow': 'flow-new.png',
  'Codex CLI': 'openai.svg',   // pre-migration-12 name
  'Gemini App': 'gemini.svg',  // pre-migration-12 name
  'DeepSeek API': 'deepseek.svg',
  'GitHub Copilot': 'copilot.svg',
  'HeyGen': 'heygen.svg',
  'Mistral': 'mistral.svg',
  'Runway': 'runway.png',
  'Grok / xAI API': 'grok-new-mono.png',
  'Kling (via fal.ai)': 'kling-new-mono.png',
  'Agent Opus': 'opus.png',
  'Cursor': 'cursor.svg',
  'Perplexity API': 'perplexity.svg',
  'Midjourney': 'midjourney-new-mono.png',
  'Suno': 'suno.svg',
  'ElevenLabs': 'elevenlabs.svg',
  'Supabase': 'supabase.svg',
  'Cloudflare': 'cloudflare.svg',
  'Replit': 'replit.svg',
  'Windsurf': 'windsurf.svg',
  'v0': 'v0.svg',
  'Descript': 'descript.svg',
  'Luma Dream Machine': 'luma.png',
  'OpusClip': 'opusclip.png',
  'Recraft': 'recraft.png',
};

// White-baked variants (fill="#FFFFFF") for the MENU-BAR STRIP only — the
// owner wants every mark "bright white, like all the other tools" up there.
// Generated from the committed currentColor glyph paths (claude.svg,
// gemini.svg, flow.svg, openai.svg) with the fill baked in so <img>/canvas
// render white without CSS inheritance. The POPOVER keeps LOGOS (colored).
export const STRIP_LOGOS = {
  'Claude Code': 'claude-white.svg',
  'Codex': 'openai-white.svg',
  'ChatGPT': 'openai-white.svg',
  'Gemini': 'gemini-white.svg',
  'Antigravity': 'antigravity-white.svg',
  'Google Flow': 'flow-new-white.png',
  'Codex CLI': 'openai-white.svg',   // pre-migration-12 name
  'Gemini App': 'gemini-white.svg',  // pre-migration-12 name
  'DeepSeek API': 'deepseek-white.svg',
  'GitHub Copilot': 'copilot-white.svg',
  'HeyGen': 'heygen-white.svg',
  'Mistral': 'mistral-white.svg',
  'Runway': 'runway-white.png',
  'Grok / xAI API': 'grok-new-white.png',
  'Kling (via fal.ai)': 'kling-new-white.png',
  'Agent Opus': 'opus-white.png',
  'Cursor': 'cursor-white.svg',
  'Perplexity API': 'perplexity-white.svg',
  'Midjourney': 'midjourney-new-white.png',
  'Suno': 'suno-white.svg',
  'ElevenLabs': 'elevenlabs-white.svg',
  'Supabase': 'supabase-white.svg',
  'Cloudflare': 'cloudflare-white.svg',
  'Replit': 'replit-white.svg',
  'Windsurf': 'windsurf-white.svg',
  'v0': 'v0-white.svg',
  'Descript': 'descript-white.svg',
  'Luma Dream Machine': 'luma-white.png',
  'OpusClip': 'opusclip-white.png',
  'Recraft': 'recraft-white.png',
};

export function logoFor(toolName) {
  if (toolName === 'Codex' || toolName === 'Codex CLI') toolName = 'ChatGPT';
  return LOGOS[toolName] ?? null;
}

export function stripLogoFor(toolName) {
  if (toolName === 'Codex' || toolName === 'Codex CLI') toolName = 'ChatGPT';
  return STRIP_LOGOS[toolName] ?? null;
}
