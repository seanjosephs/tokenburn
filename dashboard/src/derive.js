// derive.js — the decision logic for Tokenburn's dashboard.
// Pure functions (no imports) so they're unit-testable and framework-agnostic.
// Answers the design rule: not "how many left" but "use now / conserve / pay for".

// Semantic color system. Purple is pace pressure; orange is reserved for heat.
export const COLORS = {
  ready:    "#10b981", // green   — Healthy / On Pace
  conserve: "#C084FC", // purple  — Over Pace
  critical: "#ef4444", // red     — genuine failure (load errors, save failures)
  // Use-it-or-lose-it is heat, not breakage. Sampled from the logo
  // (brand/tokenburn-flame.png), so the hottest state on the dial is the
  // product's own orange. Kept separate from `critical` on purpose: that red
  // still means "something is broken", and an error message must not read as
  // a burn-rate reading.
  heat:     "#FC8000", // orange  — Use It Or Lose It
  ignite:   "#00E5FF", // cyan    — Behind Pace
  stale:    "#52525b", // gray    — Depleted / Stale (text/labels)
  // Rings only. #52525b on the #09090b canvas is ~2:1 contrast and at the
  // gauge's stale opacity it reads as nothing at all — which is exactly what
  // "Claude went stale and didn't show anything again" was. A stale dial must
  // still be READABLE: same muted intent, enough light to actually see.
  staleRing:"#8b8b96",
  usable:   "#E6C15A", // yellow  — legacy
  reset:    "#00E5FF", // blue    — reset / countdown
  wallet:   "#9AA0A6", // grey    — prepaid balance
  push:     "#00E5FF", // blue    — legacy
  ink:      "#e4e4e7",
};

// Approximate brand hues per tool — for the row tint + monogram (tune freely).
// TT-072 took this to 26/26 catalog coverage. It had 15 entries while the logo
// manifest carried all 26, which never showed because TT-052's logos always won
// — until TT-071's Add-anything card made the monogram fallback reachable for
// the first time. A catalog tool must never render in the generic grey while an
// unknown one does; the grey is now reserved for names Tokenburn genuinely does
// not ship knowledge about. The new hues are sampled from this repo's own
// vendored marks (dashboard/vendor/logos/*), not guessed: #FFFFFF is what the
// mark itself is drawn in, which is why so many of them repeat.
export const BRAND = {
  "Claude Code": "#D97757", "Claude Enterprise": "#D97757", "Codex": "#10A37F", "ChatGPT": "#10A37F",
  "Gemini": "#4285F4", "Antigravity": "#00E5FF", "Google Flow": "#4285F4", "HeyGen": "#8B7CF6",
  // pre-migration-12 display names — kept so an un-migrated DB still resolves
  "Codex CLI": "#10A37F", "Gemini App": "#4285F4",
  "Agent Opus": "#E5484D", "DeepSeek API": "#4D6BFE", "Runway": "#B4B4B4",
  "Kling (via fal.ai)": "#FF5C00", "Mistral": "#FA5111", "Grok / xAI API": "#9AA0A6",
  "Perplexity API": "#20B8CD", "Midjourney": "#FFFFFF",
  // TT-072: the rest of the catalog. Hex sampled from the committed glyph —
  // supabase-color.svg fill=#3FCF8E, cloudflare-color.svg #F38020,
  // replit-color.svg #F26207, descript-color.svg #F73B3B; the remainder ship a
  // white mark (copilot-white, cursor-white, elevenlabs, suno, windsurf, v0)
  // or a near-white PNG (luma, opusclip, recraft), because their official black
  // is invisible on the #09090b canvas.
  "GitHub Copilot": "#FFFFFF", "Cursor": "#FFFFFF", "ElevenLabs": "#FFFFFF",
  "Suno": "#FFFFFF", "Luma Dream Machine": "#FFFFFF", "Recraft": "#FFFFFF",
  "Descript": "#F73B3B", "OpusClip": "#FFFFFF", "Supabase": "#3FCF8E",
  "Cloudflare": "#F38020", "Replit": "#F26207", "Windsurf": "#FFFFFF",
  "v0": "#FFFFFF",
};
// hasOwnProperty, not a bare lookup: BRAND is now consulted for "is this a tool
// we ship knowledge about", and `BRAND["constructor"]` is a FUNCTION off
// Object.prototype — which a plain `||` happily returns as a colour. A custom
// tool the owner named after a prototype key must still get the generic grey.
export const brandOf = (name) =>
  (Object.prototype.hasOwnProperty.call(BRAND, name) && BRAND[name]) || "#8A8A84";

// "Does Tokenburn ship knowledge about this tool?" BRAND is the index, because
// after the block above it is exactly the catalog's 26 display names plus the
// pre-migration-12 aliases — one list to keep current instead of three.
// Everything else is a tool the OWNER named (TT-071's Add-anything card), which
// changes what we may honestly promise about feeding it. hasOwnProperty, not
// `in`: `"constructor" in BRAND` is true and would make a real custom tool look
// like a catalog one.
export const isCustomTool = (name) =>
  !Object.prototype.hasOwnProperty.call(BRAND, displayToolName(name || ""));

const TOOL_DISPLAY_ALIASES = {
  "codex": "ChatGPT",
  "codex cli": "ChatGPT",
  "claude": "Claude Code",
  "gemini": "Gemini",
  "antigravity": "Antigravity",
  "google flow": "Google Flow",
  "heygen": "HeyGen",
  "agent opus": "Agent Opus",
};
export const displayToolName = (name) => {
  const lower = name?.toLowerCase?.() || "";
  return TOOL_DISPLAY_ALIASES[lower] || name;
};

// Domains for fetching real brand logos (Clearbit, favicon fallback).
export const DOMAIN = {
  "Claude Code": "claude.ai", "Claude Enterprise": "claude.ai", "ChatGPT": "chatgpt.com",
  "Gemini": "gemini.google.com", "Antigravity": "antigravity.google", "Google Flow": "labs.google", "HeyGen": "heygen.com",
  "Agent Opus": "opus.pro", "DeepSeek API": "deepseek.com", "Runway": "runwayml.com",
  "Kling (via fal.ai)": "fal.ai", "Mistral": "mistral.ai", "Grok / xAI API": "x.ai",
  "Perplexity API": "perplexity.ai", "Midjourney": "midjourney.com",
};

export const ACTION = {
  ready:    "Heavy work okay",
  usable:   "Light / medium use",
  conserve: "Save for priority work",
  critical: "Avoid: near limit",
  wallet:   "Watch spend",
  limited:  "Tests only",
  stale:    "Check ingestion",
};

const STATUS_RANK = { critical:0, conserve:1, limited:2, wallet:3, usable:4, ready:5, stale:6 };

// Where to refresh a stale feed — shared by the popover rows and the main
// table's ACTION column (moved here from compact-lib so both import one truth).
export function hintFor(tool) {
  // Name the surface that actually feeds the dial — Sean visited the Gemini
  // CHAT on a "visit gemini.google.com" hint and nothing could deliver; only
  // the usage page shows numbers. Deep link first, bare domain as fallback.
  const u = VISIT_URL[tool];
  if (u) return `visit ${u.replace(/^https:\/\//, "").replace(/#.*$/, "")}`;
  const d = DOMAIN[tool];
  return d ? `visit ${d}` : "run the helper";
}

// Deep links that beat the bare domain for waking a stale dial (verified URLs).
// Gemini/Flow only show numbers on their usage pages, so the bare domain would
// wake nothing (Decision #4). Kept in sync BY HAND with
// extension/src/lib/scheduled-wake.js WAKE_TARGETS (both no-build).
//
// Claude Code has no entry here on purpose: since TT-073 (2026-09-19) it's fed
// by the helper's get_usage reader, not a browser visit, so the usage-panel
// deep link that used to live here doesn't refresh anything anymore (a
// stale dial's real fix is "run the helper" / check `claude` is installed and
// signed in). hintFor/visitUrlFor still fall back to DOMAIN's bare claude.ai —
// same as ChatGPT above, another helper-fed tool with no deep link here: not a
// mechanism, just somewhere a human can go look.
const VISIT_URL = {
  // The labeled "Google Flow credits · Refreshes on <date>" counter lives on
  // the Google One AI activity page — the Flow editor itself shows an unlabeled
  // number the scraper can't safely claim. The bare /ai/activity URL bounces to
  // a dead landing (g1_landing_page=0); this full deep link (from Sean, the one
  // Flow itself links to) lands on the credits view.
  "Google Flow": "https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0",
  "Gemini": "https://gemini.google.com/usage",
  "Gemini App": "https://gemini.google.com/usage",
  "HeyGen": "https://app.heygen.com/home?from=settings_sidebar&nav=Usage%20%26%20History",
  // Agent Opus docs send users to the subscription page for current credit
  // balance and usage history. The dashboard is the stable logged-in entry.
  "Agent Opus": "https://clip.opus.pro/dashboard",
  "ChatGPT": "https://chatgpt.com",
};

// Clicking a stale row opens the tool's site so a logged-in visit re-feeds the
// dial (the extension captures on page view). null when we have nowhere to send.
export function visitUrlFor(tool) {
  tool = displayToolName(tool);
  if (VISIT_URL[tool]) return VISIT_URL[tool];
  const d = DOMAIN[tool];
  return d ? `https://${d}` : null;
}

// Where clicking a tool's icon goes (TT-098, Sean 2026-10-03): the tool's
// usage page when one is known, otherwise its main page. Separate from
// VISIT_URL because that map also answers refreshUrlFor, which must only name
// pages that re-feed a dial, and claude.ai's usage page no longer does (the
// helper feeds Claude). Claude's usage route is the one the extension used to
// open for its usage-panel scrape (TT-034). There is no ChatGPT usage page on
// record, so ChatGPT opens chatgpt.com.
// CLI-fed multi-account tools where clicking the icon triggers a live helper
// refresh instead of opening a browser tab (which would land in whichever
// Chrome profile was last active).
const REFRESH_ONLY_TOOLS = new Set(["Claude Code", "Claude Enterprise"]);

const USAGE_URL = {};

export function openUrlFor(tool) {
  const name = displayToolName(tool);
  if (REFRESH_ONLY_TOOLS.has(name)) return null;
  return USAGE_URL[name] ?? visitUrlFor(name);
}

// A stricter URL for manual refresh: only surfaces known to feed a scraper or
// usage reader. This avoids opening a generic marketing/home domain and calling
// it a refresh.
export function refreshUrlFor(tool) {
  tool = displayToolName(tool);
  return VISIT_URL[tool] ?? null;
}

// ingest_method values the HELPER produces on its own, with no web page
// involved — a stale dial's remedy is running the helper, never a site visit.
// 'api_endpoint' covers Claude Code's get_usage reader (TT-073, 2026-09-19):
// same non-web feed as 'local_file' (Codex rollout logs, the JSONL
// reconstruction), just reached over the CLI's control protocol instead of a
// local file.
export const HELPER_ONLY_VIAS = ["local_file", "api_endpoint"];

// TT-099. A window whose only feed is the claude command-line tool's usage
// request ('api_endpoint': Claude's Fable weekly cap, which no other reader can
// see) and which has had no current reading for over an hour. The helper asks
// every five minutes, so an hour of silence means the tool is not answering;
// the usual reason is that it is signed out (2026-10-01: Fable went blank for
// two days with no word anywhere). Claude's 5-hour and weekly windows fall back
// to the local-file estimate in that case, so they never trip this; Fable has
// no fallback. null when the window is current or not fed this way.
const CLI_SILENT_AFTER_MS = 60 * 60 * 1000;
export function cliUnfedNote(bucket, nowMs = Date.now()) {
  if (!bucket || bucket.via !== "api_endpoint") return null;
  if (bucket.reset_at && bucket.used_percent != null) return null;
  const at = Date.parse(bucket.measured_at);
  if (!Number.isFinite(at) || nowMs - at < CLI_SILENT_AFTER_MS) return null;
  const since = new Date(at).toLocaleString("en-US", { month: "short", day: "numeric" });
  const name = String(bucket.label || "This window").replace(/^weekly cap · /, "");
  return {
    short: `not read since ${since}`,
    long: `${name} is read only through the claude command-line tool, which has not answered since ${since}. If it is signed out, run claude auth login in Terminal.`,
  };
}

// The stale-row remedy, shared by the main table's ACTION cell and the popover:
// web-fed tools get a clickable site visit (the extension captures on view);
// tools fed only by the helper (Codex, Claude Code) re-feed from THERE —
// opening their marketing site does nothing, so they point at refresh instead.
export function staleAction(r) {
  const vias = (r?.buckets || []).map((b) => b.via).filter(Boolean);
  const localFed = vias.length > 0 && vias.every((v) => HELPER_ONLY_VIAS.includes(v));
  if (localFed) return { text: "hit refresh (runs the helper)", url: null };
  // TT-072: a custom tool (TT-071's Add-anything card) can NOT be fed by the
  // helper, and hintFor's last resort says it can. The bucket_slugs view
  // (20260701000037:32) INNER JOINs tool_catalog, so a bucket with no catalog
  // row is invisible to both the helper and the extension — no tick, no scrape,
  // ever. Telling the owner to run the helper would send him to do a thing that
  // provably cannot work. The honest remedy for a hand-fed dial is the hand.
  // Kept out of hintFor deliberately: hintFor answers "where does this tool
  // publish its numbers", which is a question about a WEB SURFACE, and its
  // unknown-name contract is asserted by tests in another module.
  if (isCustomTool(r?.tool)) return { text: "enter its balance in Settings", url: null };
  return { text: hintFor(r?.tool), url: visitUrlFor(r?.tool) };
}

// Compact human duration: "52m", "2h 15m", "5h", "1d 1h", "45s".
// Zero sub-units are omitted so window lengths read clean ("the 5h window").
export function fmtDur(sec) {
  if (sec == null || !isFinite(sec)) return "—";
  if (sec <= 0) return "now";
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(sec)}s`;
}

// Single source of truth for "is this rollup's data stale?" — every surface
// (dashboard, popover, menu-bar strip) must agree or the same tool renders
// fresh in one place and dimmed in another. Accepts the rollup's `stale` flag,
// the bucket-level `is_stale` name, or a status that classified all-stale.
export const rollupIsStale = (r) => !!(r && (r.stale || r.is_stale || r.status === "stale"));

// How much of a bucket is LEFT, as a percent (null if unknowable, e.g. prepaid w/o allotment).
export function headroom(b) {
  if (b.used_percent != null) return clamp(100 - b.used_percent, 0, 100);
  if (b.remaining != null && b.allotment) return clamp((b.remaining / b.allotment) * 100, 0, 100);
  return null;
}

// The last headroom the dial ACTUALLY read, surviving window expiry.
// bucket_status nulls the live metrics the instant a reading's window ends
// (shipped in migration 6); migration 29 appends the ungated value so a surface
// can show what the dial last said instead of going blank — Sean's call:
// "I would rather it show stale information than no information."
// Never a guess. An expired window is NOT assumed to have reset to zero,
// because no reader measured that.
export function lastHeadroom(b) {
  if (!b) return null;
  if (b.last_used_percent != null) return clamp(100 - b.last_used_percent, 0, 100);
  if (b.last_remaining != null && b.allotment) return clamp((b.last_remaining / b.allotment) * 100, 0, 100);
  return null;
}
// True when the ONLY number available describes a window that has already
// ended — the caller must render it dimmed and dated, never as a live reading.
export const isGhostReading = (b) => !!(b && headroom(b) == null && lastHeadroom(b) != null);

// Fraction of the current window still remaining (0..1), or null if no reset.
export function timeLeftFrac(b) {
  if (b.pct_window_elapsed == null) return null;
  return clamp(1 - b.pct_window_elapsed / 100, 0, 1);
}

// PUSH IT: on a resetting window, if even at max burn you'd leave allotment unused.
// maxBurnPerWindow = pools you could burn in a full window at the best model (tunable).
// Fires when remaining fraction outruns what the time left can absorb.
export function pushIt(b, maxBurnPerWindow = 1.0) {
  if (b.is_stale) return false; // dead reading: window clock keeps running, so a
                                // frozen used_percent makes push EASIER to satisfy — never sprint on it
  if (b.confidence === "reconstructed") return false; // an INFERRED number (the Claude
                                // JSONL estimate drifts ~45pts vs claude.ai's real number); never tell
                                // the user to sprint flat-out on a guess. Measured/scraped only.
  if (b.reset_kind === "none") return false;
  const hr = headroom(b);
  const tlf = timeLeftFrac(b);
  if (hr == null || tlf == null) return false;
  // Sprint windows only: "run flat-out for the time left" is a ~5-hour idea,
  // not a weekly/monthly one. Derive total window length from the view fields.
  const totalSec = tlf > 0 ? b.seconds_left / tlf : null;
  if (totalSec == null || totalSec > 6.5 * 3600) return false;
  if (hr < 60) return false;                       // needs real headroom to burn
  if (tlf <= 0.05 || tlf >= 0.95) return false;    // not right at the edges
  return hr / 100 > maxBurnPerWindow * tlf;        // even flat-out you can't finish it
}

// ---- Pace vs expected ----
// used% vs pct_window_elapsed, judged by the bucket's intent. Null = no verdict
// (stale reading, no window, or missing either percent) — never guess on dead data.
const PACE_TOLERANCE = 10; // percentage points of slack around "on pace"

export function bucketPace(b) {
  if (b.is_stale) return null;
  if (b.reset_kind === "none") return null;
  if (b.used_percent == null || b.pct_window_elapsed == null) return null;
  const used = Math.round(clamp(+b.used_percent, 0, 100));
  const expected = Math.round(clamp(+b.pct_window_elapsed, 0, 100));
  const delta = used - expected;
  const intent = b.intent === "conserve" ? "conserve" : "maximize";
  const band = delta > PACE_TOLERANCE ? "over" : delta < -PACE_TOLERANCE ? "under" : "on";
  // maximize: leftover expires — under-pace is the waste risk, over-pace is the point.
  // conserve: the pool is precious — over-pace burns it early.
  let verdict = "on pace", tone = "ok";
  if (band !== "on") {
    if (intent === "maximize") {
      if (band === "under") { verdict = "waste risk"; tone = "warn"; }
      else { verdict = "burning well"; tone = "good"; }
    } else {
      if (band === "over") { verdict = "over pace"; tone = "warn"; }
      else { verdict = "under pace"; tone = "good"; }
    }
  }
  // detail is TIME-based (owner: "that middle point should be 2.5 hours").
  // bucket_status doesn't expose reset_interval, so derive the window length L
  // from seconds_left / (fraction of window remaining), guarded. Past 95%
  // elapsed we switch to a plain reset countdown — "39% used, 100% of window
  // gone" is nonsense phrasing and must never render.
  const rawElapsed = clamp(+b.pct_window_elapsed, 0, 100);
  const sl = b.seconds_left;
  let when;
  if (sl != null && isFinite(+sl)) {
    if (rawElapsed >= 95) {
      when = +sl > 0 ? `resets in ${fmtDur(+sl)}` : "resets now";
    } else {
      const total = +sl / (1 - rawElapsed / 100);
      when = isFinite(total) && total > 0
        ? `${fmtDur(Math.max(1, Math.round(total - sl)))} into the ${fmtDur(Math.round(total))} window`
        : `${expected}% of window elapsed`;
    }
  } else {
    when = rawElapsed >= 95 ? "window ends soon" : `${expected}% of window elapsed`;
  }
  // detail leads with what's AVAILABLE (owner: everything reads "left", never
  // "used" — the raw used/expected numbers stay on the object for the bar).
  return { label: b.label, intent, used, expected, delta, band, verdict, tone,
           detail: `${100 - used}% left · ${when}` };
}

// ---- Pace-state machine (locked with Sean 2026-07-04; supersedes Decision #13) ----
export const PACE_STATE = {
  deadband: 20,      // ±20pts around on-pace = healthy
  wastingElapsed: 75,// > 75% of window elapsed
  wastingHeadroom: 50// > 50% credits left
};

// Locked with Sean 2026-07-16: one 5-state ladder overriding brand colors.
export const STATE_META = {
  healthy:  { label: "ON PACE",           color: COLORS.ready,    glyph: "✓", verb: "on pace" },
  behind:   { label: "BURN",              color: COLORS.ignite,   glyph: "⚡︎", verb: "behind pace" },
  danger:   { label: "OVER PACE",         color: COLORS.conserve, glyph: "⚠︎", verb: "burning too fast" },
  wasting:  { label: "USE IT OR LOSE IT", color: COLORS.heat,     glyph: "⚠︎", verb: "wasting credits" },
  depleted: { label: "EMPTY",             color: "#ef4444",        glyph: "✕", verb: "exhausted" },
  stale:    { label: "STALE",             color: COLORS.stale,    glyph: "",  verb: "wake the feed" },
  // legacy aliases for other components that might still reference them during transition
  ready:    { label: "ON PACE",           color: COLORS.ready,    glyph: "✓", verb: "on pace" },
  conserve: { label: "OVER PACE",         color: COLORS.conserve, glyph: "⚠︎", verb: "burning too fast" },
  critical: { label: "USE IT OR LOSE IT", color: COLORS.heat,     glyph: "⚠︎", verb: "wasting credits" },
  burn:     { label: "BURN",              color: COLORS.ignite,   glyph: "⚡︎", verb: "behind pace" },
  push:     { label: "BURN",              color: COLORS.ignite,   glyph: "⚡︎", verb: "behind pace" },
};

// Per-window state. Returns { state, used, elapsed, delta } or null when the
// bucket can't be judged (no metric / pool with no window).
export function paceState(b, P = PACE_STATE) {
  if (!b) return null;
  if (b.is_stale) return { state: "stale", used: null, elapsed: null, delta: null };
  const hr = headroom(b);
  if (hr == null) return null;
  const elapsed = b.pct_window_elapsed != null ? clamp(+b.pct_window_elapsed, 0, 100) : null;
  const used = clamp(100 - hr, 0, 100);
  
  if (hr === 0) return { state: "depleted", used, elapsed, delta: elapsed != null ? Math.round(used - elapsed) : null };
  
  if (elapsed == null || b.reset_kind === "none") return null; // pool / no clock: no pace verdict
  const delta = Math.round(used - elapsed);
  
  if (elapsed >= P.wastingElapsed && hr > P.wastingHeadroom) {
    return { state: "wasting", used, elapsed, delta };
  }
  
  if (delta <= -P.deadband) return { state: "behind", used, elapsed, delta };
  if (delta >= P.deadband) return { state: "danger", used, elapsed, delta };
  
  return { state: "healthy", used, elapsed, delta };
}

export function windowRingModel(b) {
  if (!b) return null;
  // Live reading first. If the window has rolled over and nothing has fed it
  // since, fall back to the last real reading rather than drawing an empty ring
  // — flagged `ghost` so the surface dims it and dates it instead of passing it
  // off as current. paceState stays null for a ghost by design: a dead window
  // cannot earn a pace verdict.
  const ghost = isGhostReading(b);
  const availablePct = ghost ? lastHeadroom(b) : headroom(b);
  const usedPct = ghost ? b.last_used_percent : b.used_percent;
  const fillPct = usedPct != null
    ? clamp(+usedPct, 0, 100)
    : availablePct != null ? clamp(100 - availablePct, 0, 100) : null;
  return {
    fillPct,
    availablePct,
    elapsedPct: b.pct_window_elapsed != null ? clamp(+b.pct_window_elapsed, 0, 100) : null,
    pace: paceState(b),
    ghost,
    measuredAt: ghost ? (b.measured_at ?? null) : null,
  };
}

// Card-level verdict for a gauge group.
export function cardVerdict(g) {
  if (!g) return null;
  if (rollupIsStale(g)) return { state: "stale", why: "feed stopped" };
  const five = g.five ? paceState(g.five) : null;
  const week = g.week ? paceState(g.week) : null;
  
  if (five?.state === "depleted") return { state: "depleted", why: "5-hour empty" };
  if (week?.state === "depleted") return { state: "depleted", why: "weekly empty" };
  
  // Imminent over-pace lockout (especially 5-hour) beats "use it or lose it"
  // on a longer window so the dial flips to purple yield instead of telling
  // you to burn more right before you hit the 5-hour wall.
  if (five?.state === "danger") return { state: "danger", why: "5-hour over pace" };
  if (week?.state === "danger") return { state: "danger", why: "weekly over pace" };
  
  if (week?.state === "wasting") return { state: "wasting", why: "weekly wasting credits" };
  if (five?.state === "wasting") return { state: "wasting", why: "5-hour wasting credits" };
  
  if (five?.state === "behind") return { state: "behind", why: "5-hour behind pace" };
  if (week?.state === "behind") return { state: "behind", why: "weekly behind pace" };
  
  if (five || week) return { state: "healthy", why: "on pace" };
  return null; // pool-only tool (credits): no pace verdict
}

export function headroomVerdict(hr, secondsToReset) {
  if (hr == null) return null;
  if (hr === 0) return "depleted";
  if (hr > 50 && secondsToReset != null && secondsToReset < 7 * 86400) return "wasting";
  return "healthy";
}

// The three cardVerdict states that mean an actual budget problem — over
// pace, wasting (use-it-or-lose-it), or fully depleted — as opposed to
// "behind"/"healthy"/"stale", which aren't. Sean 2026-09-19.
const OVER_BUDGET_STATES = new Set(["danger", "wasting", "depleted"]);

// True when at least one of a subscription's tools is both off Ultra
// (absent from an explicit placement list — automatic layout has no "off"
// tools to ring, since nothing was ever explicitly excluded) and currently
// over budget. Drives a pulsing ring on that tool's Settings icon, so a
// problem with nowhere on the dashboard to show doesn't go unnoticed.
export function offUltraOverBudget(toolNames, rollups, placement) {
  if (!(placement instanceof Map)) return false;
  const rollupByTool = new Map((rollups || []).map((g) => [g.tool, g]));
  for (const name of toolNames || []) {
    if (placement.has(name)) continue; // on stage or rail
    const verdict = cardVerdict(rollupByTool.get(name));
    if (verdict && OVER_BUDGET_STATES.has(verdict.state)) return true;
  }
  return false;
}

// "3h 45m 12s" / "45m 12s" / "42s" — live countdown with seconds for the
// 5-hour reset (the App already re-renders every second).
export function fmtDurSec(sec) {
  if (sec == null || !isFinite(+sec) || sec < 0) return "—";
  const s = Math.floor(+sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h > 0) return `${h}h ${m}m ${String(r).padStart(2, "0")}s`;
  if (m > 0) return `${m}m ${String(r).padStart(2, "0")}s`;
  return `${r}s`;
}

// ---- Prepaid runway ----
// rows = daily_burn view rows for ONE tool's buckets: { day, units_burned }.
// avg over the most recent <=7 day-rows that have data (min 1); days = remaining/avg.
// Null days = nothing to say ("no burn history yet"); zero-burn history never
// divides to Infinity.
export function walletRunway(remaining, rows) {
  if (remaining == null) return null;
  const days = (rows || [])
    .filter(r => r.units_burned != null)
    .sort((a, b) => String(b.day).localeCompare(String(a.day)))
    .slice(0, 7);
  if (!days.length) return { days: null, avgPerDay: null, sampleDays: 0 };
  const avg = days.reduce((s, r) => s + +r.units_burned, 0) / days.length;
  if (!(avg > 0)) return { days: null, avgPerDay: 0, sampleDays: days.length };
  return { days: +remaining / avg, avgPerDay: avg, sampleDays: days.length };
}

// Manual burn/runway derive (TT-036): credit-only pools (Agent Opus, HeyGen,
// Google Flow, ...) aren't helper-fed, so `daily_burn` never has rows for
// their buckets and walletRunway always returns null for them. Fall back to
// the pool's own flexible-ledger history: the most recent ROLLOVER credits/
// tokens grant (the last known "topped up to N") versus the current balance
// implies a burn rate over the days since that grant. Same output shape as
// walletRunway ({days, avgPerDay, sampleDays}) so callers don't branch on
// source. Non-rollover and money entries are cost/spend, not pool grants
// (mirrors ledgerCreditsAtRisk's own credits/tokens-only filter) — ignored
// here on purpose.
export function ledgerWalletRunway(remaining, ledgerEntries, nowMs) {
  if (remaining == null) return null;
  const grants = (ledgerEntries || [])
    .filter((e) => e?.rollover && (e.add === "credits" || e.add === "tokens") && e.date)
    .map((e) => ({ qty: Number(e.qty), at: Date.parse(e.date) }))
    .filter((e) => isFinite(e.qty) && e.qty > 0 && isFinite(e.at))
    .sort((a, b) => b.at - a.at);
  if (!grants.length) return null;
  const grant = grants[0];
  const days = (nowMs - grant.at) / 86400000;
  if (!(days > 0)) return { days: null, avgPerDay: null, sampleDays: 0 };
  const burned = grant.qty - remaining;
  if (!(burned > 0)) return { days: null, avgPerDay: 0, sampleDays: 1 };
  const avgPerDay = burned / days;
  return { days: +remaining / avgPerDay, avgPerDay, sampleDays: 1 };
}

// ---- Soonest upcoming reset (sticky header countdown) ----
// Non-stale buckets only: a frozen reading can't vouch for its own clock.
// Tools resetting within a minute of the leader ride along in the label.
export function soonestReset(buckets, nowMs) {
  const upcoming = (buckets || [])
    .filter(b => !b.is_stale && b.reset_at)
    .map(b => ({ tool: b.tool_name, seconds: Math.round((new Date(b.reset_at) - nowMs) / 1000) }))
    .filter(x => x.seconds > 0)
    .sort((a, b) => a.seconds - b.seconds);
  if (!upcoming.length) return null;
  const first = upcoming[0];
  const tools = [...new Set(upcoming.filter(x => x.seconds - first.seconds <= 60).map(x => x.tool))];
  return { seconds: first.seconds, tools };
}

// ---- decision line (the ONE summary card) ----
// A single sentence naming what to do now: fresh best tool by status+headroom,
// conserve/critical tools named, stale count as "waiting on feeds". Pools
// (wallet/limited) are ignored — they don't expire, they don't drive decisions.
export function decisionLine(rollups) {
  const isPool = (r) => r.status === "wallet" || r.status === "limited";
  const work = (rollups || []).filter(r => !isPool(r));
  const fresh = work.filter(r => !rollupIsStale(r));
  const staleCount = work.length - fresh.length;
  const best = fresh
    .filter(r => (r.status === "ready" || r.status === "usable") && r.effective != null)
    .sort((a, b) => (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || (b.effective - a.effective))[0] || null;
  const crit = fresh.filter(r => r.status === "critical").map(r => r.tool);
  const cons = fresh.filter(r => r.status === "conserve").map(r => r.tool);
  const parts = [];
  if (best) parts.push(`Use ${best.tool} now`);
  if (crit.length) parts.push(`avoid ${crit.join(", ")}`);
  if (cons.length) parts.push(`conserve ${cons.join(", ")}`);
  if (staleCount) parts.push(`${staleCount} waiting on feeds`);
  if (!parts.length) return work.length ? "no fresh signal. Check feeds" : "no tools yet";
  return parts.join(" · ");
}

// ---- upcoming resets (the NEXT RESETS card) ----
// Every fresh renewing window's next reset, soonest first, with wall-clock ms
// so the UI can print local time. Per-bucket freshness (same rule as
// soonestReset): a stale reading can't vouch for its own clock. Pools skipped.
export function upcomingResets(rollups, nowMs) {
  const out = [];
  for (const r of rollups || []) {
    if (r.status === "wallet" || r.status === "limited") continue;
    for (const b of r.buckets || []) {
      if (b.is_stale || b.reset_kind === "none" || !b.reset_at) continue;
      const atMs = new Date(b.reset_at).getTime();
      if (!isFinite(atMs)) continue;
      const seconds = Math.round((atMs - nowMs) / 1000);
      if (seconds <= 0) continue;
      out.push({ tool: r.tool, label: b.label, atMs, seconds });
    }
  }
  return out.sort((a, b) => a.seconds - b.seconds);
}

function bucketKindGroup(b) {
  if ((b.unit === "credits" || b.unit === "usd") && b.reset_kind !== "rolling") {
    return b.unit === "usd" ? "wallet" : "limited";
  }
  if (b.reset_kind !== "none") return "resetting";
  return b.unit === "usd" ? "wallet" : "limited";
}

function classify(effective, group, anyStale) {
  if (group !== "resetting") return group;  // wallet / limited credit pools
  if (anyStale && effective == null) return "stale";
  if (effective == null) return "stale";
  if (effective <= 10) return "critical";
  if (effective <= 40) return "conserve";
  if (effective <= 65) return "usable";
  return "ready";
}

// Roll a tool's buckets into one product-level row for the "Available Now" table.
export function toolRollup(toolName, buckets, opts = {}) {
  const maxBurn = opts.maxBurnPerWindow ?? 1.0;
  const resetting = buckets.filter(b => b.reset_kind !== "none");
  const nonResetBuckets = buckets.filter(b => !isResetCreditsBucket(b));
  const hasResetting = nonResetBuckets.some(b => bucketKindGroup(b) === "resetting");
  const group = hasResetting ? "resetting" : (nonResetBuckets.length ? bucketKindGroup(nonResetBuckets[0]) : "stale");
  // A bucket that has NEVER been fed (no reading yet — headroom unknown) reads
  // is_stale on its own by DB design (migration 12), which is correct for
  // that bucket's own row, but must not drag a tool with fresh siblings into
  // a global stale badge — a sibling with real headroom already vouches for
  // the pipeline. Only a bucket that HAD data and went dark poisons the tool.
  const anyStale = nonResetBuckets.some(b => b.is_stale && headroom(b) != null);

  // effective capacity = the lowest headroom among buckets that have one (the binding quota)
  let effective = null, bottleneck = null;
  for (const b of nonResetBuckets) {
    const hr = headroom(b);
    if (hr == null) continue;
    if (effective == null || hr < effective) { effective = hr; bottleneck = b; }
  }

  const byLabel = (needle) => nonResetBuckets.find(b => (b.label || "").toLowerCase().includes(needle));
  const five = byLabel("5-hour");
  // Claude reports two weekly pools (all-models + Fable) under the same "week"
  // substring — match them as distinct slots so Fable never shadows the
  // all-models bucket depending on array order.
  const week = nonResetBuckets.find(b => (b.label || "").toLowerCase().includes("week") && !(b.label || "").toLowerCase().includes("fable"));
  const weekFable = byLabel("fable");
  const monthly =
    nonResetBuckets.find(b => (b.label || "").includes("month")) ||
    nonResetBuckets.find(b => (b.unit === "credits" || b.unit === "usd") && b.reset_kind !== "rolling") ||
    nonResetBuckets.find(b => b.reset_kind === "none");
  const resetCredits = buckets.find(isResetCreditsBucket) ?? null;
  const bonusPool = nonResetBuckets.find(b => {
    const lbl = (b.label || "").toLowerCase();
    return lbl === "codex credits" || lbl === "extra allowance";
  }) ?? null;

  // Status keys on the CURRENT 5-hour block when it has fresh data (owner:
  // "I have to think about what I'm working with in the current block" — a
  // tool at 88% of its 5h must not read conserve because weekly is low).
  // The weekly bottleneck still drives `effective`/ordering and shows as its
  // own chip; tools without a live 5h window fall back to the bottleneck.
  const fiveHr = five && !five.is_stale ? headroom(five) : null;
  const status = classify(fiveHr ?? effective, group, anyStale);
  // Only push tools that aren't themselves constrained — never push a conserve/critical
  // tool, and never push on stale data (the status itself may be frozen too).
  const push = !anyStale && ["ready", "usable"].includes(status) && nonResetBuckets.some(b => pushIt(b, maxBurn));

  const nextReset = nonResetBuckets
    .map(b => b.seconds_left)
    .filter(v => v != null && v > 0)
    .sort((a, b) => a - b)[0] ?? null;

  // Most recent reading across buckets — the UI's "updated Xh ago" for stale rows.
  const lastMeasuredAt = buckets.map(b => b.measured_at).filter(Boolean).sort().pop() ?? null;

  return {
    tool: toolName,
    plan: buckets[0]?.plan || null,
    provider: buckets[0]?.provider || null,
    status,
    action: ACTION[status] || "",
    color: COLORS[status] || COLORS.ink,
    effective,
    bottleneck: bottleneck ? bottleneck.label : null,
    push,
    five, week, weekFable, monthly, resetCredits, bonusPool,
    nextResetSeconds: nextReset,
    stale: anyStale,
    lastMeasuredAt,
    paces: nonResetBuckets.map(bucketPace).filter(Boolean),
    buckets,
  };
}

export function summarize(rollups) {
  const count = (s) => rollups.filter(r => r.status === s).length;
  const soonest = rollups.map(r => r.nextResetSeconds).filter(v => v != null && v > 0).sort((a,b)=>a-b)[0] ?? null;
  const usable = rollups.filter(r => r.status === "usable").length;
  // Best/constrained rank only real work tools — not the free/prepaid wallets,
  // which sit at 100% simply because they're full.
  const work = rollups.filter(r => r.effective != null && !["wallet","limited","stale"].includes(r.status));
  const best = [...work].sort((a,b) => b.effective - a.effective)[0] || null;
  const constrained = [...work].sort((a,b) => a.effective - b.effective)[0] || null;
  const pushers = rollups.filter(r => r.push);
  return {
    ready: count("ready"),
    usable,
    conserve: count("conserve"),
    critical: count("critical"),
    best, constrained, soonest, pushers,
  };
}

export function groupByTool(buckets) {
  const map = new Map();
  for (const b of buckets) {
    const k = displayToolName(b.tool_name);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push({ ...b, tool_name: k });
  }
  const isPrepaid = (r) => ["wallet", "limited"].includes(r.status);
  return [...map.entries()].map(([name, bs]) => toolRollup(name, bs))
    // decisions first: prepaid wallets/free stay at the bottom, quota tools rank
    // hardest-status-first (critical -> conserve -> ... -> ready -> stale),
    // alphabetical within a rank
    .sort((a, b) =>
      (isPrepaid(a) ? 1 : 0) - (isPrepaid(b) ? 1 : 0)
      || (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)
      || a.tool.localeCompare(b.tool));
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// ---- Value report v2 — no tagging required ----

// cycle_waste rows ({tool_name, expired_percent, ...}, one per completed reset
// cycle) -> per-tool expiring-capacity averages, worst-first, plus an overall.
// Rows with a null expired_percent (unknowable closing reading) are skipped.
export function wasteStats(rows) {
  const byTool = new Map();
  for (const r of rows || []) {
    if (r == null || r.expired_percent == null) continue;
    if (!byTool.has(r.tool_name)) byTool.set(r.tool_name, []);
    byTool.get(r.tool_name).push(+r.expired_percent);
  }
  const avg = (vals) => Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  const tools = [...byTool.entries()]
    .map(([tool, vals]) => ({ tool, cycles: vals.length, avgExpiredPct: avg(vals) }))
    .sort((a, b) => b.avgExpiredPct - a.avgExpiredPct || a.tool.localeCompare(b.tool));
  const all = [...byTool.values()].flat();
  return { tools, overall: { cycles: all.length, avgExpiredPct: all.length ? avg(all) : null } };
}

// Overflow-on-spark (TT-036): a single outlier day (a 10-hour session among
// 20-minute days) would otherwise flatten the 30-day sparkline's scale down
// to a 2px sliver for every other day. Cap the scale at the 90th-percentile
// value instead of the raw max — days above the cap still render at full
// height (the UI marks them as an overflow), everyone else keeps their
// visible variation. Too few samples for a percentile to mean anything
// (<10) falls back to the plain max, same floor of 1 the caller already uses.
export function sparkCap(minutesList) {
  const vals = (minutesList || []).filter((v) => v != null && isFinite(v) && v >= 0);
  if (!vals.length) return 1;
  if (vals.length < 10) return Math.max(1, ...vals);
  const sorted = [...vals].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(0.9 * (sorted.length - 1)));
  return Math.max(1, sorted[idx]);
}

// $ per ACTIVE day: monthly cost divided by distinct days with real burn in the
// trailing window. burnRows are daily_burn rows PRE-JOINED with tool_name (the
// view only carries bucket_id — the caller maps bucket -> tool). settings is
// keyed by tool name ({tool: {monthly_cost}}). Paying tools with zero burn days
// still get an entry (activeDays 0) so plan-fit can flag them.
export function dollarPerActiveDay(settings, burnRows, nowMs, opts = {}) {
  const days = opts.days ?? 30;
  // Bound the window at BOTH ends, on calendar days rather than a rolling
  // millisecond cutoff. The old form was `t < cutoff` only, with cutoff =
  // now - 30d: no ceiling, so any row dated ahead of today still counted. Since
  // `day` is a date parsed to UTC midnight while `now` is an instant, the seam
  // around UTC midnight let 31 distinct dates fall inside a 30-day window —
  // which is how the Value tab came to read "a daily driver — 31 of the last 30
  // days". It corrected itself an hour later, which is exactly what a boundary
  // artefact does and why it survived this long.
  const today = new Date(nowMs);
  const endDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const startDay = endDay - (days - 1) * 86400000;   // inclusive of both ends = `days` calendar days
  const active = new Map(); // tool -> Set of day strings
  for (const r of burnRows || []) {
    if (!r || !r.tool_name || !(+r.units_burned > 0)) continue;
    const t = Date.parse(r.day);
    if (!isFinite(t) || t < startDay || t > endDay) continue;
    if (!active.has(r.tool_name)) active.set(r.tool_name, new Set());
    active.get(r.tool_name).add(String(r.day));
  }
  const out = {};
  for (const tool of new Set([...Object.keys(settings || {}), ...active.keys()])) {
    const activeDays = active.get(tool)?.size ?? 0;
    const cost = settings?.[tool]?.monthly_cost ?? null;
    out[tool] = {
      activeDays,
      monthlyCost: cost,
      costPerActiveDay: cost != null && activeDays > 0 ? +(cost / activeDays).toFixed(2) : null,
    };
  }
  return out;
}

// Plan-fit verdict WITHOUT manual tagging: utilization + measured waste +
// engagement. Reasons never lean on "nothing accepted yet" — with a young DB
// the honest answer is "collecting", not an accusation.
// waste = this tool's wasteStats entry ({cycles, avgExpiredPct}) or null;
// engagement = this tool's dollarPerActiveDay entry or null.
export function planFitAuto(rollup, settings, waste, engagement) {
  const s = settings?.[rollup.tool] || {};
  const cost = s.monthly_cost ?? null;
  const util = rollup.effective != null ? Math.round(100 - rollup.effective) : null;
  const mk = (verdict, reason) => ({ verdict, reason, monthlyCost: cost, util });
  if (!cost) return mk("free", "No cost. Keep.");
  if (rollup.status === "critical") return mk("keep", "Caps bind at peak. The plan is fully used.");
  if (waste && waste.cycles >= 3 && waste.avgExpiredPct >= 60)
    return mk("downgrade-candidate", `≈${waste.avgExpiredPct}% of paid capacity expires unused (${waste.cycles} cycles).`);
  if (waste && waste.cycles >= 3 && waste.avgExpiredPct >= 30)
    return mk("watch", `${waste.avgExpiredPct}% of capacity expiring unused across ${waste.cycles} cycles.`);
  if (engagement && engagement.activeDays === 0)
    return mk("watch", "Paying, but no active days in the last 30.");
  if (engagement && engagement.activeDays > 0)
    return mk("keep", engagement.costPerActiveDay != null
      ? `Active ${engagement.activeDays} of the last 30 days, ≈$${engagement.costPerActiveDay}/active day.`
      : `Active ${engagement.activeDays} of the last 30 days.`);
  if (waste && waste.cycles > 0)
    return mk("keep", `≈${100 - waste.avgExpiredPct}% of each cycle used (${waste.cycles} cycle${waste.cycles === 1 ? "" : "s"} so far).`);
  return mk("keep", util != null
    ? `${util}% of the binding window used right now. Cycle history still collecting.`
    : "Collecting usage history. Verdict firms up as cycles close.");
}

// ---- Value report v1 helpers (manual tagging) ----
// Still exported for the optional "tag outputs" section + popover, but the
// Value tab no longer depends on them.
// accepted rate, waste risk, plan-fit verdict from tagged outputs + costs.
export function valueMetrics(outputs, settings, rollups) {
  const gen = outputs.length;
  const accepted = outputs.filter(o => o.status === "accepted" || o.status === "published").length;
  const published = outputs.filter(o => o.status === "published").length;
  const acceptedRate = gen ? Math.round(accepted / gen * 100) : null;

  // waste risk = tools whose credits are likely to expire: either a live PUSH-IT window,
  // or a resetting pool the view already flags as underutilized (late in window, usage
  // lagging the clock). "ready on day 1" is healthy, not waste.
  const lateUnused = (r) => (r.buckets || []).some(b =>
    b.reset_kind !== "none" && !b.is_stale && b.alert_level === "underutilized");
  const wasteRisk = rollups.filter(r => r.push || lateUnused(r)).length;

  return { generated: gen, accepted, published, acceptedRate, wasteRisk };
}

export function planFit(rollup, settings, outputsByTool) {
  const s = settings?.[rollup.tool] || {};
  const cost = s.monthly_cost ?? null;
  const util = rollup.effective != null ? 100 - rollup.effective : null; // used ~ 100 - headroom
  const accepted = outputsByTool?.[rollup.tool]?.accepted ?? 0;

  // Note: we do NOT flag "low utilization" as waste — for a rate-limited plan,
  // headroom is healthy, not a downgrade signal. "watch" = paying without value.
  let verdict, note;
  if (!cost) { verdict = "free"; note = "No cost. Keep."; }
  else if (rollup.status === "critical") { verdict = "upgrade-risk"; note = "Caps block work at peak."; }
  else if (accepted === 0) { verdict = "watch"; note = "Paying, nothing accepted yet."; }
  else { verdict = "keep"; note = "Earning its cost."; }

  return { util, accepted, monthlyCost: cost, verdict, note };
}

// ============================================================================
// Subscription scorecard — the reworked Value tab (2026-07-03 redesign).
// Answers "is each thing I PAY FOR worth it, and where can I save," judged on
// the subscription (the billing unit), never on rate-limit headroom.
// ============================================================================

const REAL_CONF = new Set(["measured", "scraped"]); // trustworthy enough to judge a tier

// Best (most trustworthy) live confidence across a set of rollups' buckets.
function bestConfidence(rollups) {
  const rank = { measured: 0, scraped: 1, reconstructed: 2, manual: 3 };
  let best = null, bestRank = 99;
  for (const r of rollups || []) for (const b of r.buckets || []) {
    if (b.is_stale || !b.confidence) continue;
    const rk = rank[b.confidence] ?? 9;
    if (rk < bestRank) { bestRank = rk; best = b.confidence; }
  }
  return best;
}

// The keep / review / collecting verdict for one subscription. Never fires
// "review" from headroom alone: it needs low use AND low ceiling pressure at a
// confidence we can trust. Thin/noisy data reads "collecting", never a guess.
const KEEP_DAYS = 8, LOW_DAYS = 3, MIN_CYCLES = 2;

// ---------------------------------------------------------------------------
// Renewal signals (TT-049). The renewal card shows SIGNALS, not a verdict —
// the pro/con evidence behind a decision, so Sean judges rather than obeys.
//
// They are computed HERE, inside the one scorer, on purpose. The row's brief
// was explicit: "Extend the existing subscriptionVerdict() rather than building
// a second scorer — two engines will eventually disagree on screen."
//
// `signals` is APPENDED to the existing { verdict, reason } return. Every
// current caller reads only those two fields and is unaffected; the new inputs
// are all optional and default to a no-signal result.
// ---------------------------------------------------------------------------
const SIGNAL = {
  cheapHours:   { tone: "pro", weight: 3 },
  eclipsing:    { tone: "con", weight: 2 },
  buyingCredit: { tone: "con", weight: 3 },
};
// A tool is "quiet" at 2 or fewer active days in 30; "busy" at KEEP_DAYS+.
const QUIET_DAYS = 2;
// A 30-day window cannot contain 31 active days, but the engagement feed still
// reports one occasionally (the Value row prints "31 of the last 30 days"
// today). Clamp for display so a signal never states an impossibility; the
// underlying count is a separate bug and is not silently corrected here.
const days30 = (n) => Math.min(n, 30);

// peers: [{ id, label, cost, activeDays }] — `id` is the subscription id, and
// selfId excludes this plan from its own peer list. Matching on LABEL cannot
// work: the queue calls a plan "Claude Max 20x" while the value row calls it
// "Max", so a label comparison silently lets a plan cite itself as a quiet peer.
export function renewalSignals({
  cost, activeDays = 0, hours = null, perHr = null,
  purchases = [], peers = [], label = "this plan", selfId = null,
} = {}) {
  const out = [];
  if (!cost) return out;

  // PRO — heavy use is driving the per-hour cost down. Only claimed with real
  // hours behind it; active-days alone cannot price an hour.
  if (hours != null && hours > 0 && perHr != null) {
    const hourlyFloor = cost / 30; // an hour a day for the month
    if (perHr < hourlyFloor && activeDays >= KEEP_DAYS)
      out.push({ ...SIGNAL.cheapHours, key: "cheap-hours",
        text: `${hours}h across ${days30(activeDays)} of 30 days brings this to $${perHr}/hr.` });
  }

  // CON — this plan is eclipsing others you are still paying for. Names the
  // quiet peers rather than asserting a total, because the fix is over there.
  const quiet = (peers || []).filter(p => p.cost && p.activeDays <= QUIET_DAYS
    && (selfId != null ? p.id !== selfId : p.label !== label));
  if (activeDays >= KEEP_DAYS && quiet.length) {
    const names = quiet.map(p => p.label).join(", ");
    const spend = quiet.reduce((n, p) => n + (p.cost || 0), 0);
    out.push({ ...SIGNAL.eclipsing, key: "eclipsing",
      text: `Used ${days30(activeDays)} of 30 days. ${names} saw light use ($${Math.round(spend)}/mo).` });
  }

  // CON — credit purchases stacking on top of the plan price. This is the
  // signal that argues for UPGRADING, not cancelling: the tier is too small.
  const bought = (purchases || []).reduce((n, p) => n + (Number(p.cost) || 0), 0);
  if (bought > 0) {
    const pct = Math.round((bought / cost) * 100);
    out.push({ ...SIGNAL.buyingCredit, key: "buying-credit",
      text: `$${bought.toFixed(2)} of credit bought on top of a $${cost}/mo plan (${pct}% again) across ${purchases.length} top-up${purchases.length === 1 ? "" : "s"}. A higher tier may cost less for this use.` });
  }
  return out;
}

// Which subscriptions have a renewal review to decide, keyed for the marks the
// Ultra dials, the credit rail and the Settings hero wear (TT-083). The strip
// badge TT-053 shipped went unseen, so the mark now lives where Sean looks.
//
// The predicate is Bible #46 in code: a mark exists while a review is PENDING
// and DUE (or overdue), full stop. It never reads notified_at, decision, or
// any notion of "opened": the mark clears only when decide_renewal_review
// flips status, and opening the queue changes nothing. One entry per
// subscription: t-7 and t-1 are separate rows for the same charge, and the
// most urgent wins (overdue, then due, then fewer days), the same rank the
// renewal card uses. byTool keys on primary_tool (tools.name, the rollup's
// key) so a dial can look itself up directly; bySubscription keys on the id
// the Settings hero already resolves through serverSubFor.
export function renewalMarks(queue) {
  const bySubscription = {}, byTool = {};
  if (!Array.isArray(queue)) return { bySubscription, byTool, count: 0 };
  const rank = (r) => (r.is_overdue ? 0 : 1);
  for (const r of queue) {
    if (!r || r.status !== "pending" || !(r.is_due || r.is_overdue)) continue;
    const id = r.subscription_id;
    if (!id) continue;
    const cur = bySubscription[id];
    const days = r.days_until_renewal ?? Infinity;
    if (cur && !(rank(r) < rank(cur) || (rank(r) === rank(cur) && days < (cur.daysUntilRenewal ?? Infinity)))) continue;
    bySubscription[id] = {
      due: true, overdue: !!r.is_overdue, reviewId: r.review_id ?? null, subscriptionId: id,
      label: r.label ?? null, tool: r.primary_tool ?? null,
      daysUntilRenewal: r.days_until_renewal ?? null, renewalOn: r.renewal_on ?? null,
    };
  }
  for (const m of Object.values(bySubscription)) {
    if (!m.tool) continue;
    const cur = byTool[m.tool];
    if (!cur || (m.overdue && !cur.overdue) || (m.overdue === cur.overdue && (m.daysUntilRenewal ?? Infinity) < (cur.daysUntilRenewal ?? Infinity))) byTool[m.tool] = m;
  }
  return { bySubscription, byTool, count: Object.keys(bySubscription).length };
}

export function subscriptionVerdict({ cost, activeDays = 0, ceilingPct = null, confidence = null, cycles = 0, engagementReliable = true,
                                      hours = null, perHr = null, purchases = [], peers = [], label = "this plan", selfId = null } = {}) {
  const signals = renewalSignals({ cost, activeDays, hours, perHr, purchases, peers, label, selfId });
  // "Consider upgrading" (TT-049): heavy use AND credit stacking on top of the
  // plan. Both together mean the tier is the constraint — the one reading that
  // keep / downgrade / cancel could never express. Ranked above the keep rules
  // below because those would call this a plain "keep" and say nothing useful.
  const buying = signals.find(s => s.key === "buying-credit");
  if (cost && buying && activeDays >= KEEP_DAYS && engagementReliable)
    return { verdict: "upgrade", signals,
      reason: `Used heavily with credit bought on top. A higher tier may cost less than the top-ups.` };
  if (!cost) return { verdict: "free", reason: "No cost. Keep.", signals };
  const realCeiling = REAL_CONF.has(confidence) && ceilingPct != null && cycles >= MIN_CYCLES;
  // Ceiling pressure is independent of engagement (cycle history), so a tool you
  // regularly max is a confident keep even before the activity feed is on.
  if (realCeiling && ceilingPct >= 85)
    return { verdict: "keep", signals, reason: `You push it near its ceiling (~${Math.round(ceilingPct)}% at peak).` };
  // WITHOUT trustworthy engagement (the activity table), activeDays comes from
  // the daily_burn fallback — which misses tools whose burn feed is off (Claude).
  // A 0 there is "we can't see it", NOT "you don't use it": never keep/review on
  // it, read "collecting" and point at the fix. Prevents the old wrong "review
  // Claude" verdict from reappearing on missing data.
  if (!engagementReliable)
    return { verdict: "collecting", signals, reason: "Turn on the activity feed (push migration 13). Hands-on hours and active days aren't flowing yet." };
  if (activeDays >= KEEP_DAYS)
    return { verdict: "keep", signals, reason: `Used ${activeDays} of the last 30 days.` };
  if (activeDays <= LOW_DAYS && realCeiling && ceilingPct < 60)
    return { verdict: "review", signals, reason: `Used ${activeDays} of 30 days, never above ~${Math.round(ceilingPct)}% of a window. A cheaper tier likely covers you.` };
  if (activeDays <= LOW_DAYS)
    return { verdict: "collecting", signals, reason: activeDays === 0
      ? "No measured use in 30 days yet. Need a reliable read before judging."
      : `Used ${activeDays} of 30 days; usage confidence still low.` };
  return { verdict: "keep", signals, reason: `Used ${activeDays} of the last 30 days.` };
}

// Group rollups into subscriptions: the thing you pay for and would actually
// cancel. Since TT-058 (Sean 2026-09-15) the identity is the `subscriptions`
// row: a rollup whose tool the server links to a subscription groups under
// "subscription:<id>", so Gemini and Google Flow are ONE Google row and a
// rename changes the label, never the key. A rollup with no server link (the
// table unavailable, or a tool never onboarded) falls back to the text key
// provider·plan it always had. Cost counted once (from `costs[key]`).
// Engagement = max active-days across the row's tools; ceiling pressure = the
// hardest window close seen in cycle history. Returns rows sorted
// most-expensive-first, then by label.
export function subscriptionPlan(provider, plan) {
  const p = plan == null ? "" : String(plan).trim();
  return p || null;
}
// The pre-TT-058 text key, kept under its own name: it is still the fallback
// identity for a row without a server subscription, and the re-key effect in
// app.js reads it to migrate local records written against it.
export function legacySubscriptionKey(provider, plan) {
  return `${provider || "—"}·${subscriptionPlan(provider, plan) || "—"}`;
}
export function subscriptionKey(provider, plan) {
  return legacySubscriptionKey(provider, plan);
}
// subIndex is subs.js indexSubscriptions(): byToolName maps a tools.name to
// its subscriptions row. rollup.tool is already displayToolName (groupByTool),
// the same name the index keys on, so the lookup is direct.
export function subscriptionMetaForRollup(r, subIndex = null) {
  const provider = r?.provider || (r?.tool === "Agent Opus" ? "Opus" : null);
  const plan = subscriptionPlan(provider, r?.plan);
  const legacyKey = legacySubscriptionKey(provider, plan);
  const sub = subIndex?.byToolName?.get(r?.tool) ?? null;
  if (sub) {
    return {
      key: `subscription:${sub.id}`,
      subId: sub.id,
      label: sub.label ?? null,
      provider: sub.provider ?? provider ?? null,
      plan,
      legacyKey,
    };
  }
  return { key: legacyKey, subId: null, label: plan, provider: provider || null, plan, legacyKey };
}
export function subscriptionsOf(rollups, { costs = {}, engagement = {}, waste = {}, engagementReliable = true, burn = [], subIndex = null } = {}) {
  const byKey = new Map();
  for (const r of rollups || []) {
    const meta = subscriptionMetaForRollup(r, subIndex);
    const key = meta.key;
    if (!byKey.has(key)) byKey.set(key, { key, subId: meta.subId, label: meta.label, legacyKeys: [],
      provider: meta.provider, plan: meta.plan, tools: [], rollups: [] });
    const s = byKey.get(key);
    // Every text key this row's rollups used to group under. A shared charge
    // collects more than one (Google: Gemini's provider·plan and Flow's own
    // "Google·Google Flow credits"), and the re-key effect merges them all.
    if (!s.legacyKeys.includes(meta.legacyKey)) s.legacyKeys.push(meta.legacyKey);
    s.tools.push(r.tool);
    s.rollups.push(r);
  }
  // s.tools[0] means the primary: subscription_tools.is_primary decides, so a
  // shared charge is named by the tool that fronts it (Gemini, not Flow).
  for (const s of byKey.values()) {
    const primary = s.subId != null ? subIndex?.primaryToolById?.get(s.subId) : null;
    const at = primary ? s.tools.indexOf(primary) : -1;
    if (at > 0) {
      s.tools.unshift(...s.tools.splice(at, 1));
      s.rollups.unshift(...s.rollups.splice(at, 1));
    }
  }

  // Pre-calculate 30-day burn by tool if needed for metered plans
  const cutoff = Date.now() - 30 * 86400000;
  const burnByTool = {};
  if (burn && burn.length > 0) {
    const toolByBucket = {};
    for (const r of rollups || []) {
      for (const b of r.buckets || []) {
        if (b.bucket_id) toolByBucket[b.bucket_id] = r.tool;
      }
    }
    for (const row of burn) {
      if (!row || !row.bucket_id || !(+row.units_burned > 0)) continue;
      const t = toolByBucket[row.bucket_id];
      if (!t) continue;
      const time = Date.parse(row.day);
      if (!isFinite(time) || time < cutoff) continue;
      burnByTool[t] = (burnByTool[t] || 0) + Number(row.units_burned);
    }
  }

  return [...byKey.values()].map((s) => {
    let cost = null;
    const conf = costs[s.key];
    if (conf != null) {
      if (typeof conf === "object") {
        let baseCost = 0;
        if (conf.priceYr) {
          baseCost = Number(conf.priceYr) / 12;
        } else if (conf.price) {
          baseCost = Number(conf.price) || 0;
        }
        
        let meteredCost = 0;
        if (conf.credits && conf.creditCost) {
          let totalBurn = 0;
          for (const t of s.tools) totalBurn += (burnByTool[t] || 0);
          const costPerUnit = Number(conf.creditCost) / Number(conf.credits);
          if (isFinite(costPerUnit) && totalBurn > 0) {
            meteredCost = totalBurn * costPerUnit;
          }
        }
        cost = baseCost + meteredCost;
        if (isNaN(cost) || (baseCost === 0 && meteredCost === 0 && !conf.price && !conf.priceYr && !conf.creditCost)) {
          cost = null;
        }
      } else {
        if (conf == null || (typeof conf === "string" && !conf.trim())) {
          cost = null;
        } else {
          cost = Number(conf);
          if (isNaN(cost)) cost = null;
        }
      }
    }
    const engs = s.tools.map((t) => engagement[t]).filter(Boolean);
    const activeDays = engs.reduce((m, e) => Math.max(m, e.activeDays || 0), 0);
    const costPerActiveDay = cost != null && activeDays > 0 ? +(cost / activeDays).toFixed(2) : null;
    const ws = s.tools.map((t) => waste[t]).filter(Boolean);
    const ceilingPct = ws.length ? Math.max(...ws.map((x) => 100 - x.avgExpiredPct)) : null;
    const cycles = ws.reduce((n, x) => n + (x.cycles || 0), 0);
    const confidence = bestConfidence(s.rollups);
    // TT-057: reliability is a PER-TOOL fact, not a global one. The caller's
    // flag says "the activity feed is live at all"; it cannot say whether the
    // feed covers THIS plan's tools. Gemini has no feeder (no session logs, no
    // burn deltas — its buckets are percent-only with allotment null), so with
    // Claude/Codex rows present the old global flag let Google AI Pro be judged
    // on activeDays 0 and read "review" — the exact misread Bible #14 forbids.
    // A plan is reliable only when at least one of its tools has activity rows
    // in the window (engagementByTool emits an entry only for those tools).
    const subReliable = engagementReliable && s.tools.some((t) => engagement[t] != null);
    let { verdict, reason } = subscriptionVerdict({ cost, activeDays, ceilingPct, confidence, cycles, engagementReliable: subReliable });
    if (engagementReliable && !subReliable && verdict === "collecting")
      reason = "No activity feed covers this plan's tools yet. Nothing measured to judge it on.";
    if ((cost == null || cost === 0) && s.tools.some(t => t === "Agent Opus" || t === "HeyGen")) {
      cost = null;
      verdict = "cost-needed";
      reason = "Paid credit plan; enter monthly cost to calculate value.";
    }
    return { ...s, cost, activeDays, costPerActiveDay, ceilingPct, confidence, verdict, reason, engagementReliable: subReliable };
  }).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || String(a.label ?? a.plan).localeCompare(String(b.label ?? b.plan)));
}

// ---- Ledger cost model (TT-036) ----
// Dated money-movement entries -> the two Value-page numbers. cash30d is the
// honest rolling-30-day spend: plan charge + any mid-cycle top-ups, summed —
// the fix for the old single price field that couldn't hold plan + $500.
// runRateMonthly is the recurring baseline: the latest subscription amortized
// (annual/12 or monthly), one-time spikes excluded, so "typical /mo" stays a
// stable planning number. oneTime30d surfaces the spike separately.
// Entry: { kind:'subscription'|'prepaid'|'pack'|'topup', amountUSD, cadence,
// occurredAt (epoch-ms or ISO string) }. Shaped 1:1 for a future spend_entries
// table so the localStorage-first build lifts-and-shifts into the store later.
export function ledgerSpend(entries, nowMs, { days = 30 } = {}) {
  const list = (entries || [])
    .map((e) => ({
      kind: e.kind,
      cadence: e.cadence,
      at: typeof e.occurredAt === "number" ? e.occurredAt : Date.parse(e.occurredAt),
      amt: Number(e.amountUSD) || 0,
    }))
    .filter((e) => isFinite(e.at));
  const cutoff = nowMs - days * 86400000;
  const inWin = list.filter((e) => e.at >= cutoff && e.at <= nowMs);
  const cash30d = inWin.reduce((s, e) => s + e.amt, 0);
  const oneTime30d = inWin
    .filter((e) => e.cadence === "one_time" || e.kind === "topup")
    .reduce((s, e) => s + e.amt, 0);
  const latestSub = list
    .filter((e) => e.kind === "subscription")
    .sort((a, b) => b.at - a.at)[0];
  const runRateMonthly = latestSub
    ? (latestSub.cadence === "annual" ? +(latestSub.amt / 12).toFixed(2) : latestSub.amt)
    : null;
  return { cash30d: +cash30d.toFixed(2), oneTime30d: +oneTime30d.toFixed(2), runRateMonthly };
}

// Combine a plan's monthly cost with money re-ups logged in the Value editor's
// ledger (the { add, qty, paidUSD, date, rollover } UI shape) that fall inside
// the rolling window. This is what makes a logged Claude API re-up actually move
// true cost. Non-money grants (credits/tokens) only add dollars if they carry a
// paid price; an undated entry counts as "recent" so a quick re-up still lands.
export function rowCashCost(planCost, entries, nowMs, { days = 30 } = {}) {
  const base = Number(planCost) || 0;
  const cutoff = nowMs - days * 86400000;
  let extra = 0;
  for (const e of entries || []) {
    const paid = Number(e?.paidUSD ?? e?.amountUSD);
    if (!isFinite(paid) || paid <= 0) continue;
    const raw = e.date ?? e.occurredAt;
    const at = raw == null ? nowMs : (typeof raw === "number" ? raw : Date.parse(raw));
    if (!isFinite(at) || at < cutoff || at > nowMs) continue;
    extra += paid;
  }
  extra = +extra.toFixed(2);
  return { base, extra, total: +(base + extra).toFixed(2) };
}

// ---- usd overflow wallets (TT-078) ----
// ChatGPT's `usage credits` (migration 50) is an OVERFLOW wallet: pay-as-you-go
// money drawn only once a plan cap is hit, never expiring. (Claude Code's was
// one too until migration 55 retired it, TT-088.)
// Owner, 2026-09-02: the balance is not a number anyone needs to see — it
// "doesn't factor into anything until it's used" — so it renders nowhere. What
// DOES matter is the money that actually left it, and that belongs in True
// Cost on the day it was spent, in place of the purchase that funded it. Both
// would count the same dollars twice: the purchase is what the balance cost to
// acquire, the burn is what was drawn down. Spend replaces purchase for usd
// buckets; credits-unit pools (HeyGen, Agent Opus, Flow) still cost what their
// grants cost, because nothing measures their consumption in dollars.

// Effective purchase rate for one wallet: what a dollar of balance actually
// cost, over every costed purchase grant. Claude's two $250 packs were $213.20
// each (20% off + tax), so 426.40 / 500 = 0.8528 and $23.74 of overflow is a
// real $20.25. 1 (face value) when no costed purchase exists.
export function walletPurchaseRate(bucketId, grants) {
  let cost = 0, amount = 0;
  for (const g of grants || []) {
    if (g?.bucket_id !== bucketId || g.origin !== "purchase") continue;
    const c = Number(g.cost), a = Number(g.amount);
    if (!isFinite(c) || c <= 0 || !isFinite(a) || a <= 0) continue;
    cost += c; amount += a;
  }
  return amount > 0 ? cost / amount : 1;
}

// daily_burn rows of a row's usd buckets, as ledger-shaped cost entries
// rowCashCost already understands ({ paidUSD, date }). daily_burn (migration 7)
// is dollar-denominated for a usd bucket and clamps top-ups to zero, so a refill
// never reads as spend. Unwindowed on purpose: rowCashCost does the 30-day cut.
export function usdWalletSpendEntries(buckets, burnRows, grants) {
  const usd = new Set((buckets || []).filter((b) => b?.unit === "usd" && b.bucket_id).map((b) => b.bucket_id));
  if (!usd.size || !Array.isArray(burnRows)) return [];
  const rate = new Map([...usd].map((id) => [id, walletPurchaseRate(id, grants)]));
  const out = [];
  for (const r of burnRows) {
    if (!usd.has(r?.bucket_id)) continue;
    const face = Number(r.units_burned);
    if (!(face > 0)) continue;
    out.push({
      add: "spend",
      bucket_id: r.bucket_id,
      faceUSD: +face.toFixed(2),
      paidUSD: +(face * rate.get(r.bucket_id)).toFixed(2),
      date: String(r.day).slice(0, 10),
    });
  }
  return out;
}

// The one composer both surfaces (Settings row, Ultra focus) hand to
// rowCashCost. For a row that owns a usd wallet: its purchase grants and its
// ledger money entries are wallet FUNDING and stop counting; its burn counts
// instead. Grants are filtered by the BUCKET's unit, not `grant.unit` — a HeyGen
// purchase with a blank Value is stored as unit 'usd' on a credits bucket, and
// that cost must keep counting.
export function walletAwareCashEntries({ buckets, ledgerEntries, grants, burn } = {}) {
  const usd = new Set((buckets || []).filter((b) => b?.unit === "usd" && b.bucket_id).map((b) => b.bucket_id));
  const hasWallet = usd.size > 0;
  const ledger = (ledgerEntries || []).filter((e) => !(hasWallet && (e?.add == null || e.add === "money")));
  const grantCost = (grants || [])
    .filter((g) => !usd.has(g?.bucket_id))
    .map((g) => ({ paidUSD: g.cost, date: g.granted_on }));
  return [...ledger, ...grantCost, ...usdWalletSpendEntries(buckets, burn, grants)];
}

// How much of rowCashCost's `extra` is overflow spend rather than re-ups, so a
// caption can name it honestly ("re-ups" was the only word before this).
export function walletSpendInWindow(entries, nowMs, opts) {
  return rowCashCost(0, (entries || []).filter((e) => e?.add === "spend"), nowMs, opts).extra;
}

// Settings workspace activity instrument. The ring is always a stable 30-day
// clock face, including quiet/missing days, so services line up and the count
// cannot drift with sparse activity rows.
export function settingsActivityRingModel(days, endDay) {
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(endDay || ""))
    ? new Date(`${endDay}T00:00:00Z`)
    : new Date();
  const byDay = new Map((days || []).map((d) => [d.day, Number(d.minutes) || 0]));
  const segments = [];
  for (let offset = 29; offset >= 0; offset -= 1) {
    const date = new Date(end.getTime() - offset * 86400000);
    const day = date.toISOString().slice(0, 10);
    const minutes = byDay.get(day) || 0;
    segments.push({ day, minutes, active: minutes > 0 });
  }
  return {
    segments,
    activeDays: segments.filter((d) => d.active).length,
  };
}

// Panel 2 — pools where unused genuinely = money: prepaid balances and metered
// credit pools with a real reset. Rate-limit percent windows never appear here.
export function creditStaleLabel(cr, { isCustom = false, method = null } = {}) {
  if (!cr) return "";
  const m = method ?? cr.method ?? null;
  if (isCustom || m === "manual") return "stale: enter its balance in Credits";
  if (m === "browser_extension") return "stale: visit to refresh";
  return "stale: run helper to refresh";
}

export function creditsAtRisk(rollups) {
  const out = [];
  for (const r of rollups || []) {
    const hasPercentWindow = (r.buckets || []).some((x) => x.unit === "percent");
    const b = (r.buckets || []).find((x) => (x.unit === "credits" || x.unit === "usd") && x.reset_at)
      || (r.buckets || []).find((x) => x.reset_kind === "none" && x.unit && x.unit !== "percent"
          && (!hasPercentWindow || x.remaining != null));
    if (!b) continue;
    out.push({
      tool: r.tool,
      remaining: b.remaining ?? null,
      unit: b.unit || "credits",
      resetAt: b.reset_at || null,
      stale: !!b.is_stale,
      method: b.method ?? null,
      // TT-047: never-expires is the rollover rule, not the reset cadence. A pool
      // can reset its SPEND counter monthly (reset_kind 'fixed') while the balance
      // itself accumulates and never expires — Claude usage credits, Agent Opus.
      // rollover_periods (migration 22, projected on bucket_status by migration 46):
      // 0 = forfeit at the cycle boundary, 1 = survives an extra cycle, null = never
      // expires. Only 0 is genuinely at risk at the next reset.
      neverExpires: b.rollover_periods == null || b.rollover_periods > 0,
    });
  }
  return out;
}

// Ledger-sourced complement to creditsAtRisk: a manually logged credit/token
// grant only becomes a tracked pool once it's marked "rolls over" — a
// non-rollover entry is use-it-or-lose-it against the current cycle and
// already counts toward true cost (rowCashCost) if it carried a price, so it
// stays out of the pool read to avoid double-surfacing the same money. Only
// feeds rows without a live DB pool already covering that tool (creditsAtRisk
// wins when both exist — it's the fresher number).
export function ledgerCreditsAtRisk(ledger, rows, coveredTools) {
  const covered = new Set(coveredTools || []);
  const out = [];
  for (const s of rows || []) {
    const entries = (ledger && ledger[s.key]) || [];
    const rowTool = s.tools?.[0] || s.plan || s.provider;
    if (!rowTool) continue;
    // An entry carries the tool it was logged against once a shared row holds
    // more than one tool's history (TT-058: Flow's old ledger merged into the
    // Google row); an entry without one belongs to the row's primary tool.
    const byTool = {};
    for (const e of entries) {
      if (!e?.rollover || (e.add !== "credits" && e.add !== "tokens")) continue;
      const qty = Number(e.qty);
      if (!isFinite(qty) || qty <= 0) continue;
      const tool = e.tool || rowTool;
      if (covered.has(tool)) continue;
      const byUnit = byTool[tool] ?? (byTool[tool] = {});
      byUnit[e.add] = (byUnit[e.add] || 0) + qty;
    }
    for (const tool of Object.keys(byTool)) {
      for (const unit of Object.keys(byTool[tool])) {
        out.push({ tool, remaining: byTool[tool][unit], unit, resetAt: null, stale: false, neverExpires: true });
      }
    }
  }
  return out;
}

// ============================================================================
// Cockpit + activity aggregation (2026-07-03 Available Now / Value redesign)
// ============================================================================

// activity.tool_slug -> the display name groupByTool keys on. Both pre- and
// post-migration-12 names resolve so an un-migrated DB still joins.
export const SLUG_TOOL = {
  "claude-code": ["Claude Code"],
  "claude-enterprise": ["Claude Enterprise"],
  "codex": ["ChatGPT"],
  "chatgpt": ["ChatGPT"],
  "gemini-app": ["Gemini", "Gemini App"],
  "google-flow": ["Google Flow"],
  "antigravity": ["Antigravity"],
};
export function toolForSlug(slug, rollups) {
  for (const name of SLUG_TOOL[slug] || []) {
    const hit = (rollups || []).find((r) => displayToolName(r.tool) === name);
    if (hit) return { ...hit, tool: displayToolName(hit.tool) };
  }
  return null;
}

// Gauge groups for the cockpit: one gauge/card per tracked tool. Google Flow
// intentionally stays separate from Gemini even when funded by Google AI Pro,
// because the Flow credits have their own balance, reset, and decision surface.
// The data boundary: bucket_status rows merged with their limit_buckets meta and
// their tool's plan/provider, with RETIRED buckets dropped.
//
// limit_buckets has carried is_active since migration 1 and bucket_status
// projects it, but nothing ever read it — only tools.is_active was honoured — so
// a retired bucket rendered identically to a live one and "retire" meant nothing
// below the tool level. Migration 45 is the first caller that needs it: it folds
// HeyGen's rollover pool into one balance and retires the emptied bucket rather
// than deleting it (Bible #42 — the readings are cost history and stay). Dropping
// it here is what makes that soft removal actually remove it, from every surface
// at once rather than one component at a time.
//
// Merge order is load-bearing: the limit_buckets row spreads AFTER the
// bucket_status row, so the table's own is_active wins over the view's copy.
// Extracted from the loader so this is reachable by a test — an inert filter
// would silently resurrect every retired bucket and nothing would fail.
export function mergeBucketRows(bucketStatus, limitBuckets, tools) {
  const meta = Object.fromEntries((limitBuckets || []).map((b) => [b.id, b]));
  const byId = new Map((tools || []).map((t) => [t.id, t]));
  return (bucketStatus || []).map((b) => {
    const tool = byId.get(b.tool_id);
    return {
      ...b,
      ...(meta[b.bucket_id] || {}),
      plan: tool?.plan,
      provider: tool?.provider ?? b.provider,
      tool_active: tool?.is_active !== false,
    };
  }).filter((b) => b.is_active !== false);
}

export function gaugeGroups(rollups) {
  return (rollups || []).map((r) => ({ ...r, attached: [] }));
}

// ---- TT-072: what can draw a ring ----
// A ring is a FRACTION, so the only thing it has ever needed is a denominator
// and a clock. `windowRingModel` above never looks at `unit` and never has.
// The emptiness was in the selection rule.

// Units that carry a spendable BALANCE — a number the owner can read off a
// vendor page — rather than a share of a window. These are what the credit rail
// prints when no ring is drawing them. `tokens` is in the usage_unit enum and no
// catalog template uses it today; it is listed anyway, because TT-071's
// Add-anything card exposes every unit the enum carries.
export const BALANCE_UNITS = new Set(["credits", "tokens", "usd"]);

// `percent` IS its own denominator: the reading is already the fraction, which
// is why Gemini's percent buckets carry `allotment: null` in the live store and
// have drawn correctly since day one. Every other unit has to say how big the
// pool is before a fraction of it means anything.
const SELF_DENOMINATED_UNITS = new Set(["percent"]);

const num = (v) => (v == null ? null : (isFinite(+v) ? +v : null));
export const hasAllotment = (b) => !!b && num(b.allotment) != null && num(b.allotment) > 0;
// Deliberately METADATA ONLY — allotment, unit, reset_kind, all from
// limit_buckets. It must never ask whether a reading exists: a tool that has
// never been fed still renders today as a dimmed stale dial with its refresh
// mark, and TT-064 is about to create that population in bulk. A predicate that
// consulted headroom()/lastHeadroom() would silently delete every one of them
// from the stage the moment it shipped.
export const hasDenominator = (b) => !!b && (SELF_DENOMINATED_UNITS.has(b.unit) || hasAllotment(b));

// ---- THE RULE TT-072 MISTOOK FOR AN ARTIFACT ----
// A ring is a fraction of a WINDOW. A spendable balance is not that, and never
// was: gauges belong to the services that report an hourly and a weekly window,
// and credit-denominated tools have always been rail numbers instead.
//
// The gate this replaced rejected that population TWICE, independently —
// `status === "wallet" || "limited"` on one line, and a credits/tokens/usd unit
// blocklist on the next. TT-072 read the blocklist as an artifact (because
// `minutes` joined the enum after it was written) and removed both. The live
// board showed the cost: Agent Opus drew 1579 remaining against a 1500 ceiling
// and Google Flow 1050 against 1000, because a carried-forward balance is not a
// fraction of one period's grant. `used` clamps to 0, so each read "100% left ·
// 0% used" while the pace machinery scored it against that phantom zero — Flow
// at 78.7% window elapsed earned alert_level `warning`. HeyGen's "monthly" grant
// drew its ring around a 134-day window, reset_at being TT-065's hard expiry.
//
// So the blocklist was the rule, not the artifact. Balance units go back to the
// rail — a number with no ring — and THE PARTITION below still sends anything
// neither predicate claims exactly there, so this can only move a number between
// surfaces, never take one off the screen. `percent` and `minutes` are untouched:
// both are shares of a window, and `minutes` drew correctly before TT-072 too.
const drawsRing = (b) => !!b && !BALANCE_UNITS.has(b.unit);

// A window ring: something to draw against, and a clock to draw it around.
export const isResetCreditsBucket = (b) =>
  String(b?.label || "").toLowerCase() === "reset credits";

export const isWindowGauge = (b) => drawsRing(b) && b.reset_kind !== "none" && hasDenominator(b);
// A pool ring: something to draw against, and no clock at all. A prepaid
// balance has no window, so it can never earn a pace verdict — and a balance is
// what the rail prints, so it earns no ring either.
export const isPoolGauge = (b) => !isResetCreditsBucket(b) && drawsRing(b) && b.reset_kind === "none" && hasAllotment(b);

// The question is asked of the BUCKETS' metadata rather than of `status`, which
// is the one part of TT-072 that survives its revert: classify()/bucketKindGroup()
// stay exactly as they are — the menu-bar strip, the popover and groupByTool's
// ordering all read `status`, and moving it would move all three. The population
// the old `status === "wallet"` check rejected is now rejected by `drawsRing`
// above, on the unit, which is where the answer actually lives.
//
// A `minutes` bucket with a real ceiling still draws, as it always did. What
// does not draw is a balance — see drawsRing.
export function gaugeCapable(r) {
  if (!r) return false;
  // Unchanged short-circuit: the three named window slots. These are label
  // matches on limit_buckets.label, not readings, so a never-fed Claude/ChatGPT
  // /Gemini keeps its dial exactly as it does today.
  if (r.five || r.week || r.weekFable) return true;
  return (r.buckets || []).some(isWindowGauge);
}

// The buckets a drawn dial owns, outside-in: the three named slots first (the
// order UltraGauge has always drawn them), then every other window ring the
// tool can draw. A bucket claimed here is NOT eligible for the pool ring or the
// credit rail — that is what keeps the partition disjoint.
export function gaugeBuckets(g) {
  if (!g) return [];
  const out = [];
  const push = (b) => { if (b && !out.includes(b)) out.push(b); };
  push(g.five); push(g.week); push(g.weekFable);
  for (const b of g.buckets || []) if (isWindowGauge(b)) push(b);
  return out;
}

// Postgres interval -> seconds. bucket_status does not project reset_interval,
// but the dashboard merges the limit_buckets row onto every bucket_status row
// (app.js `bucketMeta[b.bucket_id]`), so the merged object usually carries it.
// Observed live forms: "05:00:00", "7 days", "1 mon". Objects are tolerated in
// case a different driver hands back {hours:5}.
export function intervalSeconds(v) {
  if (v == null) return null;
  if (typeof v === "object") {
    const { years = 0, months = 0, days = 0, hours = 0, minutes = 0, seconds = 0 } = v;
    const total = years * 31536000 + months * 2592000 + days * 86400
                + hours * 3600 + minutes * 60 + seconds;
    return total > 0 ? total : null;
  }
  const s = String(v);
  let total = 0, matched = false;
  const take = (re, mult) => { const m = s.match(re); if (m) { total += parseFloat(m[1]) * mult; matched = true; } };
  take(/(-?\d+(?:\.\d+)?)\s*year/i, 31536000);
  take(/(-?\d+(?:\.\d+)?)\s*mon/i, 2592000);  // a month has no fixed length; 30d is
  take(/(-?\d+(?:\.\d+)?)\s*day/i, 86400);    // only ever used to pick a segment count
  const hms = s.match(/(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (hms) { total += +hms[1] * 3600 + +hms[2] * 60 + parseFloat(hms[3]); matched = true; }
  return matched && total > 0 ? total : null;
}

// How long this bucket's window is. Declared interval first — it survives a
// bucket with no live clock (Claude's 5-hour today: reset_at null, seconds_left
// null, reset_interval "05:00:00"). Falls back to the same arithmetic bucketPace
// already uses.
export function windowSeconds(b) {
  if (!b || b.reset_kind === "none") return null;
  const declared = intervalSeconds(b.reset_interval);
  if (declared != null) return declared;
  const elapsed = num(b.pct_window_elapsed), left = num(b.seconds_left);
  if (elapsed == null || left == null || elapsed >= 100) return null;
  const total = left / (1 - elapsed / 100);
  return isFinite(total) && total > 0 ? total : null;
}

// Segments are a READABILITY device, not data: they let the eye count the
// window's natural sub-units. A pool has none — there is no fifth hour of a
// credit balance — so it draws as one continuous band, which is exactly what
// distinguishes it at a glance from something that resets.
export function bucketSegments(b) {
  if (!b) return 1;
  if (b.reset_kind === "none") return 1;
  const s = windowSeconds(b);
  if (s == null) return 4;
  if (s <= 6 * 3600) return 5;      // the 5-hour block reads as five hours
  if (s <= 36 * 3600) return 4;     // a day
  if (s <= 10 * 86400) return 7;    // a week reads as seven days
  return 4;                          // a month reads as four weeks
}

// Ultra's layout boundary. The production surface currently renders one row
// of three, but the model already understands a second row so a future
// Settings density control or carousel can change presentation without
// rewriting which tools qualify. Gauge order and credit order are supplied by
// the persisted Ultra preference object; unknown tools sort after the saved
// names, alphabetically (see orderByToolNames).
export const DEFAULT_ULTRA_GAUGE_ORDER = ["Claude Code", "ChatGPT", "Gemini"];
// TT-072: this used to read ["Agent Opus", "HeyGen", "Google Flow"] — precisely
// the three tools this change promotes to dials the moment the stage has room
// for them. A default that names the tools least likely to still be on the rail
// is a description of the old world, so it is empty now and the rail falls
// through to the deterministic tiebreak below. A creditOrder the owner actually
// saved still wins over it, exactly as before.
export const DEFAULT_ULTRA_CREDIT_ORDER = [];

// Every gauge needs a visible detail trigger, including stale gauges whose
// global state glyph is intentionally blank on compact/tray surfaces.
export function ultraStatusGlyph(state) {
  return STATE_META[state]?.glyph || "○";
}

// TT-072 — THE RULE FOR A NAME NO ORDER LIST KNOWS.
// A saved arrangement wins, in the order it was saved. Everything the list does
// not name sorts after all of it, alphabetically by display name, then by entry
// key so two rail entries from one tool cannot swap places.
//
// Why this had to be stated rather than inherited: unknown names used to rank at
// MAX_SAFE_INTEGER and lean on Array#sort stability, which made the arrangement
// a function of the order the rows happened to arrive in. `bucket_status` has no
// ORDER BY and the dashboard's select has no .order(), so that was a coin flip
// dressed as a default. It never showed because the only three tools that could
// draw a ring were all named in DEFAULT_ULTRA_GAUGE_ORDER — and a TT-071 custom
// tool is in no list by construction, so it is the first thing to land here.
// Alphabetical is not chosen for elegance; it is chosen because it is a total
// order over the data itself and therefore identical on every load.
function orderByToolNames(items, order) {
  const rank = new Map((order || []).map((name, index) => [name, index]));
  return [...items].sort((a, b) => {
    const ai = rank.has(a.tool) ? rank.get(a.tool) : Number.MAX_SAFE_INTEGER;
    const bi = rank.has(b.tool) ? rank.get(b.tool) : Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return String(a.tool ?? "").localeCompare(String(b.tool ?? ""))
        || String(a.key ?? "").localeCompare(String(b.key ?? ""));
  });
}

// TT-079 — a saved Ultra placement, keyed by display name (the rollup's
// `tool`). ultra_placement rows name tool ids; every tool id that displays under
// one name shares that name's single placement. null means no list is saved, so
// the automatic layout applies; a Map, even one missing a tool, is an allowlist.
export function ultraPlacementByName(rows, tools) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const nameById = new Map((tools || []).map((t) => [t.id, displayToolName(t.name)]));
  const out = new Map();
  for (const row of rows) {
    const name = nameById.get(row.tool_id);
    if (!name || (row.surface !== "stage" && row.surface !== "rail")) continue;
    const prior = out.get(name);
    if (!prior || row.position < prior.position) out.set(name, { surface: row.surface, position: Number(row.position) || 0 });
  }
  return out;
}

// What Settings may offer each tool. A stage slot is a ring, so only a tool that
// draws a dial or a pool ring can go there; the rail prints numbers, so it takes
// a tool with any bucket that is not a window (a dial's windows have no rail form).
export function ultraPlacementOptions(rollup) {
  const buckets = rollup?.buckets || [];
  return {
    canStage: gaugeCapable(rollup) || buckets.some(isPoolGauge),
    canRail: buckets.some((b) => !isWindowGauge(b) && !isResetCreditsBucket(b)),
  };
}

// The list Settings starts from before anything is saved: what the automatic
// layout shows right now, stage then rail, each in on-screen order.
export function ultraPlacementFromLayout(layout) {
  const stage = [];
  const rail = [];
  const seen = new Set();
  const add = (list, tool) => { if (!seen.has(tool)) { seen.add(tool); list.push(tool); } };
  const room = Math.max(0, (layout?.capacity ?? Infinity) - (layout?.gauges || []).length);
  for (const g of layout?.gauges || []) add(stage, g.tool);
  (layout?.pools || []).forEach((e, i) => add(i < room ? stage : rail, e.tool));
  for (const c of layout?.credits || []) add(rail, c.tool);
  return { stage, rail };
}

export function ultraLayoutModel(rollups, opts = {}) {
  const activeTools = opts.activeTools || null;
  const paidTools = opts.paidTools || null;
  const active = (tool) => activeTools == null || activeTools[tool] === true;
  const paid = (tool) => paidTools == null || paidTools[tool] === true;
  if (opts.placement instanceof Map) return placedUltraLayout(rollups, opts.placement, active);

  const eligible = orderByToolNames(
    (rollups || []).filter((r) => active(r.tool) && paid(r.tool) && gaugeCapable(r)),
    opts.gaugeOrder?.length ? opts.gaugeOrder : DEFAULT_ULTRA_GAUGE_ORDER,
  );
  // Demand-driven capacity. Widening gaugeCapable is not enough on its own:
  // capacity is rows*3, and nothing in the app has ever written densityRows 2
  // (app.js:2388 returns a hardcoded 1, app.js:2873 writes a hardcoded 1). On a
  // board whose three saved slots are already percent dials, every credit tool
  // this ticket promotes was sliced straight back off the stage and returned to
  // the rail — which is safe, but is exactly the hiding TT-072 exists to end.
  // An explicit densityRows:2 still wins; otherwise a second row opens only when
  // there is more to draw than one row holds.
  // An explicit request always wins; only the ABSENCE of one means "decide for
  // me", so a caller that says one row still gets one row.
  const rows = opts.densityRows === 2 ? 2
             : opts.densityRows === 1 ? 1
             : (eligible.length > 3 ? 2 : 1);
  const capacity = rows * 3;
  const gauges = eligible.slice(0, capacity);

  // ---- THE PARTITION ----
  // Every bucket of an active tool lands in EXACTLY ONE of three places:
  //   gauges  — its tool draws a dial and this bucket is one of that dial's rings
  //   pools   — a prepaid balance with a stated ceiling: a ring, but no clock
  //   credits — the rail: a number with no ring
  // `credits` is the remainder rather than a credits-and-tokens filter, which is
  // what makes the capacity slice below safe: a tool that overflows the stage
  // keeps its balance on the rail instead of vanishing. (Entries carry
  // `isBalance` so a surface can tell a readable balance from a windowed metric
  // that only ever made sense as a ring.)
  //
  // ONE TOOL, ONE SURFACE. A tool that draws a dial does not also put numbers on
  // the rail. Claude Code is the case: it owns the three named windows AND a usd
  // wallet, and TT-072's "total remainder" rule railed that wallet beside pools
  // for tools that have no dial at all — so Ultra showed Claude twice, once as a
  // cockpit dial and once as $39.42 of pay-as-you-go spend, which is a Settings
  // concern rather than a use-it-or-lose-it clock. Sean, 2026-08-27: "no reason
  // for the claude credits to be on the ultra page".
  //
  // This is the ONE place a number can leave Ultra, and it is deliberate rather
  // than a side effect — which is why it is a tool-level skip written here in
  // full sight, not a unit test buried in a predicate. The rail's own guarantee
  // is unchanged for every tool it still covers.
  const drawn = new Set();
  for (const g of gauges) for (const b of gaugeBuckets(g)) drawn.add(b);
  const gaugeTools = new Set(gauges.map((g) => g.tool));

  const pools = [];
  const credits = [];
  const railCount = new Map();
  for (const r of rollups || []) {
    if (!active(r.tool)) continue;
    if (gaugeTools.has(r.tool)) continue;
    for (const b of r.buckets || []) {
      if (drawn.has(b) || isResetCreditsBucket(b)) continue;
      const entry = ultraEntry(r, b);
      if (isPoolGauge(b)) { pools.push(entry); continue; }
      railCount.set(r.tool, (railCount.get(r.tool) || 0) + 1);
      credits.push(entry);
    }
  }
  // Only worth naming the pool when a tool puts more than one number on the rail;
  // otherwise the logo already says which balance this is.
  for (const entry of credits) entry.showLabel = (railCount.get(entry.tool) || 0) > 1;

  const creditOrder = opts.creditOrder?.length ? opts.creditOrder : DEFAULT_ULTRA_CREDIT_ORDER;
  return {
    densityRows: rows,
    capacity,
    gauges,
    pools: orderByToolNames(pools, creditOrder),
    credits: orderByToolNames(credits, creditOrder),
  };
}

// TT-079 — Ultra as the owner placed it. Membership, surface and order come
// from the saved list; the product rules still decide how a tool draws:
//   * a stage tool that draws a dial is a dial, and (one tool, one surface)
//     puts nothing on the rail;
//   * a stage tool without a dial puts its pool rings on the stage and any
//     other number on the rail, exactly as the automatic layout does;
//   * a rail tool prints every non-window number on the rail, pools included.
// Nothing is sliced for capacity: every stage tool draws, and the stage grows
// a row at a time to hold them. A tool the list does not name is off. The paid
// filter does not apply here: a tool on the list was put there on purpose.
function placedUltraLayout(rollups, placement, active) {
  const rank = (tool) => placement.get(tool)?.position ?? Number.MAX_SAFE_INTEGER;
  const byRank = (a, b) => rank(a.tool) - rank(b.tool)
    || String(a.tool ?? "").localeCompare(String(b.tool ?? ""))
    || String(a.key ?? "").localeCompare(String(b.key ?? ""));
  const on = (surface) => (r) => active(r.tool) && placement.get(r.tool)?.surface === surface;

  const gauges = (rollups || []).filter((r) => on("stage")(r) && gaugeCapable(r)).sort(byRank);
  const gaugeTools = new Set(gauges.map((g) => g.tool));
  const pools = [];
  const credits = [];
  const railCount = new Map();
  for (const r of rollups || []) {
    const stage = on("stage")(r);
    if (!stage && !on("rail")(r)) continue;
    if (gaugeTools.has(r.tool)) continue;
    for (const b of r.buckets || []) {
      if (isWindowGauge(b) || isResetCreditsBucket(b)) continue;
      const entry = ultraEntry(r, b);
      if (stage && isPoolGauge(b)) { pools.push(entry); continue; }
      railCount.set(r.tool, (railCount.get(r.tool) || 0) + 1);
      credits.push(entry);
    }
  }
  for (const entry of credits) entry.showLabel = (railCount.get(entry.tool) || 0) > 1;
  pools.sort(byRank);
  credits.sort(byRank);
  const slots = gauges.length + pools.length;
  const stageOrder = [...placement.entries()]
    .filter(([, p]) => p.surface === "stage")
    .sort((a, b) => a[1].position - b[1].position)
    .map(([tool]) => tool);
  return {
    densityRows: Math.max(1, Math.ceil(slots / 3)),
    capacity: slots,
    gauges,
    pools,
    credits,
    stageOrder,
    placed: true,
  };
}

// One rail or pool entry. Stable identity for a per-bucket row: one tool can
// contribute more than one (HeyGen's monthly grant and its rollover pool are
// two), so a surface keyed on `tool` alone would collide. `key` is the readable
// sort/display identity; `id` is what a render key should use, because it is
// unique even if two buckets of one tool ever share a label.
function ultraEntry(r, b) {
  const source = String(b.via || "").toLowerCase();
  const confidence = String(b.confidence || "").toLowerCase();
  return {
    tool: r.tool,
    rollup: r,
    bucket: b,
    key: `${r.tool}·${b.label ?? ""}`,
    id: b.bucket_id ?? `${r.tool}·${b.label ?? ""}`,
    unit: b.unit ?? null,
    isBalance: BALANCE_UNITS.has(b.unit),
    autoRefreshed: !!source && source !== "manual" && confidence !== "manual",
  };
}

// Compact data boundary for Ultra's in-place focused inspection. Focus only
// carries the two daily decision windows, never the optional third gauge ring.
// The output strip exists only when the 30-day activity bars contain real use.
// True cost includes in-window re-ups because that is the effective amount the
// owner paid to produce those hours, not merely the subscription sticker price.
// A 5-hour window the server has stopped reporting. When the weekly window is
// a fresh live server reading and the 5-hour bucket only holds an expired
// leftover (Claude Personal's get_usage returns five_hour: null), the dial and
// its focus panel both drop the 5-hour row rather than show a dead number.
export function hidesStaleFive(g, ringModel = windowRingModel) {
  if (!g?.five) return false;
  const liveWeek = !!(g.week && !g.week.is_stale && g.week.confidence === "measured" && !isGhostReading(g.week));
  if (!liveWeek) return false;
  if (!ringModel(g.five)?.ghost) return false;
  // A reconstructed estimate never outranks the server, and a server that
  // answers over its own API (get_usage) omitting five_hour means there is no
  // 5-hour window to show. A scraped page's expired 5-hour still reads as
  // "LAST READ", because the page may simply not have been visited.
  return g.five.confidence === "reconstructed" || g.week.via === "api_endpoint";
}

export function ultraFocusDetailModel(gauge, row, ledgerEntries = [], nowMs = Date.now()) {
  // The same three windows the dial draws, in the same order outside-in, so a
  // ring and its bar are never telling different stories. Fable is Claude's
  // second weekly pool and only Claude reports one — the filter drops it for
  // everyone else rather than leaving an empty third bar.
  const named = [
    { name: "5-hour", segments: 5, bucket: hidesStaleFive(gauge) ? null : (gauge?.five || null) },
    { name: "week", segments: 7, bucket: gauge?.week || null },
    { name: "fable", segments: 7, bucket: gauge?.weekFable || null },
  ].filter((window) => window.bucket);

  // TT-072. Those three slots are label matches ("5-hour" / "week" / "fable"),
  // so every dial this change promotes onto the stage — Agent Opus's recurring
  // credits, Google Flow's and HeyGen's monthly grants, any TT-071 custom tool —
  // matched none of them and opened a COMPLETELY BLANK focus panel: windows []
  // -> UltraAvailabilityBars renders nothing, silently. A dial the owner can
  // click must be able to explain itself, so the remaining rings the tool
  // actually draws become bars in their own right, named by their own label.
  // Sorted shortest-window-first (pools last, they have no window) so the bars
  // read in the same order as the rings above them, and so the order is a
  // function of the data rather than of row arrival.
  const claimed = [...named.map((window) => window.bucket), gauge?.five].filter(Boolean);
  const extra = (gauge?.buckets || [])
    .filter((b) => !claimed.includes(b) && (isWindowGauge(b) || isPoolGauge(b)))
    .sort((a, b) => (windowSeconds(a) ?? Infinity) - (windowSeconds(b) ?? Infinity)
                 || String(a.label ?? "").localeCompare(String(b.label ?? "")))
    .map((b) => ({ name: b.label || "balance", segments: bucketSegments(b), bucket: b }));
  const windows = [...named, ...extra];

  const hasOutput = Array.isArray(row?.bars)
    && row.bars.some((day) => Number(day?.minutes) > 0 || Number(day?.sessions) > 0);
  if (!row || !hasOutput) return { windows, output: null };

  const cash = rowCashCost(row.cost, ledgerEntries, nowMs);
  const hours = Number(row.hours) || 0;
  const activeDays = Number(row.days30) || 0;
  const trueCostPerHour = cash.total > 0 && hours > 0
    ? +(cash.total / hours).toFixed(2)
    : row.perHr ?? null;
  const trueCostPerActiveDay = cash.total > 0 && activeDays > 0
    ? +(cash.total / activeDays).toFixed(2)
    : row.perDay ?? null;

  return {
    windows,
    output: {
      bars: row.bars,
      hours: row.hours ?? null,
      conversations: row.convos ?? null,
      projects: row.projects ?? null,
      tokenSnapshot: row.tokenUsage?.overviewTokens ?? null,
      trueCostPerHour,
      trueCostPerActiveDay,
      cash,
    },
  };
}

// Last-N-days daily bars per subscription from activity rows. metric =
// active_minutes (hands-on time). Codex rolls into ChatGPT, Gemini+Flow
// into Google AI Pro: the same subscriptionMetaForRollup key as the
// scorecard, so pass the same subIndex the scorecard was built with.
export function activityBySubscription(activityRows, rollups, nowMs, { days = 7, subIndex = null } = {}) {
  const out = {}; // subKey -> { days: [{day, minutes, turns, sessions}], totals: {...} }
  const dayList = windowDays(nowMs, days);
  const daySet = new Set(dayList);
  for (const row of activityRows || []) {
    const tool = toolForSlug(row.tool_slug, rollups);
    if (!tool) continue;
    const key = subscriptionMetaForRollup(tool, subIndex).key;
    if (!out[key]) {
      out[key] = {
        days: dayList.map((day) => ({ day, minutes: 0, turns: 0, sessions: 0 })),
        totals: { activeDays: new Set(), minutes: 0, turns: 0, sessions: 0, projects: 0 },
      };
    }
    const o = out[key];
    const slot = o.days.find((d) => d.day === row.day);
    if (slot) {
      slot.minutes += row.active_minutes || 0;
      slot.turns += row.turns || 0;
      slot.sessions += row.sessions || 0;
    }
    // Totals are bounded by the SAME window as the bars. They used to
    // "accumulate over every row handed in (caller passes 30d)", trusting the
    // query — and the query asks for `day >= today - 30`, which is 31 calendar
    // days once today is included. That is where "a daily driver — 31 of the
    // last 30 days" came from, and it inflated hours/convos/projects by a day
    // too. ac70c76 fixed the same class of bug in dollarPerActiveDay, but that
    // is only the FALLBACK path; this is the one that feeds the Value row
    // whenever the activity feed is live, so the symptom survived.
    // tokenUsageBySubscription below already guards this way — matching it.
    if (!daySet.has(row.day)) continue;
    if (row.active_minutes > 0 || row.turns > 0) o.totals.activeDays.add(row.day);
    o.totals.minutes += row.active_minutes || 0;
    o.totals.turns += row.turns || 0;
    o.totals.sessions += row.sessions || 0;
    o.totals.projects = Math.max(o.totals.projects, row.projects || 0);
  }
  for (const o of Object.values(out)) o.totals.activeDays = o.totals.activeDays.size;
  return out;
}

// Token-volume facts per subscription. Daily rows power the same last-N-days
// frame as the Value tab; overview/model snapshots are kept separate because
// they may cover "all time" or another UI-selected range rather than 30 days.
// One tool's day is counted once: when a manual import and an automatic reader
// (TT-063's codex_rollout) both carry it, the automatic row wins.
export function tokenUsageBySubscription(tokenRows, rollups, nowMs, { days = 30, subIndex = null } = {}) {
  tokenRows = oneDailyRowPerToolDay(tokenRows);
  const out = {};
  const dayList = windowDays(nowMs, days);
  const daySet = new Set(dayList);
  const ensure = (key) => out[key] ?? (out[key] = {
    days: dayList.map((day) => ({ day, tokens: 0 })),
    totals: { tokens30: 0, tokenDays: new Set(), overviewTokens: null, inputTokens: 0, outputTokens: 0, modelRows: [] },
  });
  for (const row of tokenRows || []) {
    const tool = toolForSlug(row.tool_slug, rollups);
    if (!tool) continue;
    const key = subscriptionMetaForRollup(tool, subIndex).key;
    const o = ensure(key);
    const total = Number(row.total_tokens ?? 0) || 0;
    const input = Number(row.input_tokens ?? 0) || 0;
    const output = Number(row.output_tokens ?? 0) || 0;
    if (row.granularity === "day") {
      if (!daySet.has(row.day)) continue;
      const slot = o.days.find((d) => d.day === row.day);
      if (slot) slot.tokens += total;
      o.totals.tokens30 += total;
      if (total > 0) o.totals.tokenDays.add(row.day);
    } else if (row.granularity === "overview") {
      o.totals.overviewTokens = total;
      o.totals.inputTokens += input;
      o.totals.outputTokens += output;
    } else if (row.granularity === "model_snapshot") {
      o.totals.modelRows.push({ model: row.model, total, input, output, day: row.day });
    }
  }
  for (const o of Object.values(out)) {
    o.totals.tokenDays = o.totals.tokenDays.size;
    o.totals.modelRows.sort((a, b) => b.total - a.total || String(a.model).localeCompare(String(b.model)));
  }
  return out;
}

function oneDailyRowPerToolDay(rows) {
  const manual = (r) => String(r.source ?? "manual").startsWith("manual");
  const chosen = new Map();
  const rest = [];
  for (const row of rows || []) {
    if (row.granularity !== "day") { rest.push(row); continue; }
    const key = `${row.tool_slug}|${row.day}`;
    const prior = chosen.get(key);
    if (!prior || (manual(prior) && !manual(row))) chosen.set(key, row);
  }
  return [...chosen.values(), ...rest];
}

// Per-TOOL (not per-subscription) active-day count from the activity table —
// the real "how consistently am I actually using this" signal, for ranking
// cockpit dials by usage rather than by rate-limit headroom. Tools with no
// local-session-log source (web-only dials: Gemini, Google Flow) simply have
// no rows here — callers should treat a missing key as 0, not as an error.
// Calendar days in the last `days`, inclusive of today — the one definition of
// "the last 30 days" every active-day count must share. Exported because three
// separate accumulators used to each roll their own and all three drifted.
export function windowDays(nowMs, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 86_400_000);
    const p = (n) => String(n).padStart(2, "0");
    out.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  }
  return out;
}

// Pass nowMs to bound the count to `days` calendar days. Without it the count
// is only as correct as the caller's query — which is exactly how "31 of the
// last 30 days" survived a fix: the query asks `day >= today - 30`, and that is
// 31 days once today is counted. Callers that display a "last N days" figure
// MUST pass nowMs.
export function engagementByTool(activityRows, rollups, nowMs = null, { days = 30 } = {}) {
  const inWindow = nowMs == null ? null : new Set(windowDays(nowMs, days));
  const byTool = {};
  for (const row of activityRows || []) {
    if (inWindow && !inWindow.has(row.day)) continue;
    const tool = toolForSlug(row.tool_slug, rollups);
    if (!tool) continue;
    const e = byTool[tool.tool] ?? (byTool[tool.tool] = { activeDays: new Set() });
    if (row.active_minutes > 0 || row.turns > 0) e.activeDays.add(row.day);
  }
  return Object.fromEntries(Object.entries(byTool).map(([k, v]) => [k, { activeDays: v.activeDays.size }]));
}

// Does this store need to be told how to install the Chrome extension?
//
// The path, its copy button and Show in Finder used to live inside SetupGuide,
// which stops rendering the moment the three steps are done — so on a finished
// install they were unreachable, which is precisely when you go looking for
// them. The extension is a separate feed from those three steps (its own copy
// says so), so it gets its own condition:
//
//   * the app publishes an extension folder (a checkout has nothing to point at);
//   * some bucket in this store is fed by a browser_extension source — otherwise
//     the extension is irrelevant here and must never nag;
//   * and NONE of those buckets has been fed by the extension recently.
//
// "Some fed recently", not "all": one working reader proves the extension is
// installed, connected and permitted. A pool the extension cannot address —
// a hand-added tool has no catalog slug, so nothing can address it — would
// otherwise hold the card open forever on a healthy install.
export const EXTENSION_QUIET_MS = 24 * 60 * 60 * 1000;

export function extensionNeedsSetup({ extensionDir, buckets, ingestionSources, nowMs } = {}) {
  if (!extensionDir) return false;
  // null = the table was not readable; [] = readable and empty. Neither is
  // evidence that the extension is wanted, so both stay silent.
  if (!Array.isArray(ingestionSources) || !ingestionSources.length) return false;
  const fedByExtension = new Set(
    ingestionSources.filter((s) => s?.method === "browser_extension").map((s) => s?.bucket_id),
  );
  if (!fedByExtension.size) return false;
  const fresh = (buckets || []).some((b) => {
    if (!fedByExtension.has(b?.bucket_id)) return false;
    if (b?.via !== "browser_extension" || !b?.measured_at) return false;
    const at = new Date(b.measured_at).getTime();
    return Number.isFinite(at) && nowMs - at < EXTENSION_QUIET_MS;
  });
  return !fresh;
}
