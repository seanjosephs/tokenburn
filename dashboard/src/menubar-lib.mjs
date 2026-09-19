// menubar-lib.mjs — what the menu-bar strip shows, and the settings behind it.
// Pure (settings passed in, not read from storage) so it's node --test safe.
//
// Owner: the strip should show the 5-HOUR window %, not the weekly/bottleneck —
// and which window each tool shows should be a setting. Default is the 5-hour
// window; per tool you can pick weekly or "most constrained" (the old behavior).

import { headroom, paceState, headroomVerdict, STATE_META, COLORS } from "./derive.js";

export const SETTINGS_KEY = "tokentool.settings";

// window choices for the strip, in UI order
export const STRIP_WINDOWS = [
  { key: "five", label: "5-hour" },
  { key: "week", label: "weekly" },
  { key: "effective", label: "most constrained" },
];

function legacyToolKeys(tool) {
  return tool === "ChatGPT" ? ["ChatGPT", "Codex", "Codex CLI"] : [tool];
}

// Which window drives a tool's strip readout (default 5-hour).
export function windowPrefFor(tool, settings) {
  for (const key of legacyToolKeys(tool)) {
    const pref = settings?.stripWindow?.[key];
    if (pref) return pref;
  }
  return settings?.stripWindowDefault || "five";
}

// Is this tool hidden? Hidden = off the menu-bar strip AND off the popover's
// row list (owner: unchecking "show" should actually remove it). The settings
// panel still lists every tool so hiding is reversible. Key name is frozen
// (persisted localStorage shape).
export function stripHidden(tool, settings) {
  return legacyToolKeys(tool).some((key) => !!settings?.stripHidden?.[key]);
}

// The strip state for one window: the SAME pace ladder the drop-down and desktop
// use (paceState, or the honest no-clock fallback when elapsed time is absent).
// Returns a canonical STATE_META key.
function stripStateKey(bucket, hr) {
  return (bucket ? paceState(bucket)?.state : null)
    || (hr != null ? headroomVerdict(hr) : "stale");
}

// The %, state, color, and glyph the strip should paint for one fresh rollup,
// honoring the per-tool window setting. Falls back to the tool's effective
// (bottleneck) headroom when the chosen window is absent OR currently has no
// data (e.g. an idle 5-hour window between sessions — the weekly number is
// real; a dead "—" next to the clock is not). state/color/glyph come from the
// unified STATE_META ladder so the strip agrees with the drop-down and desktop.
export function stripMetric(rollup, settings) {
  const win = windowPrefFor(rollup.tool, settings);
  const bucket = win === "five" ? rollup.five : win === "week" ? rollup.week : null;
  if (win !== "effective" && bucket) {
    const hr = headroom(bucket);
    if (hr != null) {
      const key = stripStateKey(bucket, hr);
      const meta = STATE_META[key] || STATE_META.stale;
      return { pct: Math.round(hr), state: key, color: meta.color, glyph: meta.glyph, window: win };
    }
  }
  // effective / no such window: the tool's own bottleneck headroom on the ladder
  const pct = rollup.effective == null ? null : Math.round(rollup.effective);
  const key = pct == null ? "stale" : headroomVerdict(pct);
  const meta = STATE_META[key] || STATE_META.stale;
  return { pct, state: key, color: meta.color, glyph: meta.glyph, window: "effective" };
}
