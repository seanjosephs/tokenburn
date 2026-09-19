# vendor/logos

Monochrome brand glyphs (fill="currentColor") for the tray strip and dashboard, mapped by `manifest.mjs`.
Source: [Simple Icons](https://simpleicons.org), license CC0-1.0 (brand marks remain trademarks of their owners).
Refresh: `node dashboard/vendor/logos/update.mjs`, then commit the output — pins are per-mark (OpenAI's icon only exists up to simple-icons 15.14.0).
Rule: these files are fetched ONCE by update.mjs and committed; nothing here is ever fetched from the web at runtime.
Substitutions: `flow.svg` is the Google 'G' (no distinct Google Flow/Labs mark exists); ChatGPT and Codex CLI share `openai.svg`.
Variants: `*-color.svg` bake official brand colors (popover, via `LOGOS`); `*-white.svg` bake `fill="#FFFFFF"` for the menu-bar strip (via `STRIP_LOGOS`) — generated from the committed currentColor glyphs (`google-white.svg` comes from `flow.svg`), no re-fetch needed.
