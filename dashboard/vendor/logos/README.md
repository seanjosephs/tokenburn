# Vendored brand logos

Committed SVG and PNG brand marks used across the dashboard, Ultra dials, Settings rows, and macOS menu-bar strip (`dashboard/vendor/logos/manifest.mjs`). Never fetched from the internet at runtime.

## Three maps in `manifest.mjs`

| Export | Purpose |
|---|---|
| `LOGOS` | Full-color brand marks used on Ultra, Settings, the popover, and the macOS menu-bar strip (`strip.js`). |
| `MONO_LOGOS` | `currentColor` SVG or monochrome PNG variants kept for template-style contexts. |
| `STRIP_LOGOS` | White-baked (`fill="#FFFFFF"`) variants kept for monochrome/light-bar compatibility. |

## Rules enforced by `dashboard/test/logos.test.mjs`

- Every filename referenced in `LOGOS`, `MONO_LOGOS`, or `STRIP_LOGOS` must exist in this directory.
- SVGs must start with `<svg`, keep `viewBox=`, and contain no `<script`.
- Every PNG must have an alpha channel and fully transparent corners `[0, 0, 0, 0]` (bare marks with no baked-in opaque box).

## Notes

- `claude-enterprise-color.svg` places the white Claude starburst inside an orange rounded badge (`#D97757`) so Claude Enterprise reads distinctly from Claude Code everywhere (and `strip.js` adds a small `E` tag beside it in the macOS menu bar).
- Simple Icons marks are CC0-1.0, fetched via `node dashboard/vendor/logos/update.mjs`. Marks unavailable in Simple Icons (e.g. `flow-new-color.png`, `grok-new-color.png`, `luma-color.png`, `recraft-color.png`, `descript-color.svg`, `opusclip-color.png`, `antigravity-color.svg`) come from each vendor's own brand assets.
- The Chrome extension popup keeps its own copied subset in `extension/src/popup/icons/` (checked by `extension/test/dials.test.mjs`).
