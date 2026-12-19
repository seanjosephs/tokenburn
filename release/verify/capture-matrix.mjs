// The capture matrix: for every pool of every catalog preset, where its number
// comes from and where it shows up on Ultra.
//
// This file is the single statement of that. Three things read it:
//
//   local/test/capture-paths.test.mjs  proves each row against the real catalog
//                                      (all migrations plus the seed), the real
//                                      reader files and the real placement code.
//   release/verify/capture-e2e.mjs     runs the real helper, the real extension
//                                      parsers and the real dashboard, and checks
//                                      the same rows in the browser.
//   docs/CAPTURE-PATHS.md              says the same thing in prose.
//
// It is plain data with no imports, so anything can read it. When the catalog,
// a reader or a placement rule changes, the test fails until this file says the
// new truth. The code is the authority; this file only records it.
//
// One row per catalog pool:
//
//   slug          tool_catalog.slug
//   label         the pool's label, byte for byte (null for a preset with no pools)
//   unit          percent | credits | usd | minutes
//   window        '5h' | '7d' | '1mon' | '1d', or null for a pool with no clock
//   declaredFeed  what the catalog says feeds it: api_endpoint (the helper),
//                 browser_extension, or manual (typed in Settings)
//   reader        the file whose code writes it, or null when nothing does
//   readerKey     the exact "<slug>::<label>" key that reader emits
//   source        what is read: the command, page or endpoint
//   needs         what it needs from you before it can read, or null
//   surface       where it lands on Ultra when the tool is active and paid:
//                   dial                  a ring on the tool's stage dial
//                   dial-after-allotment  a ring, once the pool's size is typed in
//                   chip                  a small balance chip on the tool's dial
//                   badge                 the reset-credits badge under the dial's logo
//                   rail                  a number on the credit rail
//                   hidden                on no Ultra surface (Settings still has it)
//                   none                  the preset has no pool at all
//   autoFed       true when a reader fills it with no typing
//
// Optional fields:
//
//   everySeconds     how often the feed is expected to report (the pool reads
//                    stale after three times this)
//   labelIn          the file that spells the label, when the reader builds it
//                    with a function from another file
//   fallbacks        readers that fill the same key when the first one cannot
//   beforeAllotment  for dial-after-allotment: where the number sits until then
//   afterAllotment   where a pool goes once a sibling pool of the same tool has
//                    earned the tool a dial (one tool, one surface)
//   foldsInto        the slug whose dial carries this number as a chip instead
//   fixtureReading   what the reader writes when it is replayed over its fixture
//                    (READER_FIXTURES below); the tests pin these numbers
//   note             anything a reader of the row should know

const CLAUDE_SDK = 'helper/src/readers/claude-sdk.mjs'
const CLAUDE_STATUSLINE = 'helper/src/readers/claude-statusline.mjs'
const CLAUDE_LOGS = 'helper/src/readers/claude.mjs'
const CODEX_APP_SERVER = 'helper/src/readers/codex-app-server.mjs'
const CODEX_LOGS = 'helper/src/readers/codex.mjs'
const ANTIGRAVITY = 'helper/src/readers/antigravity.mjs'
const API_POLLERS = 'helper/src/readers/api-pollers.mjs'
const EXT_GEMINI = 'extension/src/lib/gemini.js'
const EXT_FLOW = 'extension/src/lib/flow.js'
const EXT_HEYGEN = 'extension/src/lib/heygen.js'
const EXT_OPUS = 'extension/src/lib/opus.js'

const GET_USAGE = 'claude CLI, get_usage control request over stream-json'
const RATE_LIMITS_READ = 'codex app-server, JSON-RPC account/rateLimits/read'
const AGY_USAGE = 'agy usage --json'
const SETTINGS = 'typed in Settings > Edit > Credits'

const NEEDS_CLAUDE = 'the claude CLI, signed in to a Claude plan (claude auth login)'
const NEEDS_CLAUDE_ENTERPRISE = 'a second claude login in ~/.claude-enterprise (CLAUDE_CONFIG_DIR=~/.claude-enterprise claude auth login)'
const NEEDS_CODEX = 'the codex CLI, signed in (codex login)'
const NEEDS_AGY = 'the agy CLI, signed in'
const NEEDS_EXTENSION = 'the Tokenburn Chrome extension, and a signed-in visit to the page'
const needsKey = (name) => `apiKeys.${name} in helper/local-config.json`

// How often each kind of feed reports. The helper runs every five minutes
// (helper/schedule/install.sh); the extension reads on a page visit, and wakes
// the Gemini and Google Flow pages itself once an hour.
const HELPER_EVERY = 300
const EXTENSION_EVERY = 3600

// Added to each percentage in the second Claude account's replay, so a test can
// tell the two accounts apart.
const SECOND_ACCOUNT_BUMP = 10

// The display name each slug carries on the dashboard (tool_catalog.name).
export const PRESET_NAMES = {
  'agent-opus': 'Agent Opus',
  'antigravity': 'Antigravity',
  'chatgpt': 'ChatGPT',
  'claude-code': 'Claude Code',
  'claude-enterprise': 'Claude Enterprise',
  'cloudflare': 'Cloudflare',
  'cursor': 'Cursor',
  'deepseek': 'DeepSeek API',
  'descript': 'Descript',
  'elevenlabs': 'ElevenLabs',
  'gemini-app': 'Gemini',
  'github-copilot': 'GitHub Copilot',
  'google-flow': 'Google Flow',
  'grok': 'Grok / xAI API',
  'heygen': 'HeyGen',
  'kling-fal': 'Kling (via fal.ai)',
  'luma': 'Luma Dream Machine',
  'midjourney': 'Midjourney',
  'mistral': 'Mistral',
  'opusclip': 'OpusClip',
  'perplexity-api': 'Perplexity API',
  'recraft': 'Recraft',
  'replit': 'Replit',
  'runway': 'Runway',
  'suno': 'Suno',
  'supabase-platform': 'Supabase',
  'vercel-v0': 'v0',
  'windsurf': 'Windsurf',
}

// What each window name means in seconds, the way Postgres counts an interval
// (a month is 30 days there).
export const WINDOW_SECONDS = { '5h': 18000, '1d': 86400, '7d': 604800, '1mon': 2592000 }

// The helper files a reading under "<reader's tool name>::<label>". The Codex
// readers still call their tool "codex"; helper/src/store.mjs maps that name
// onto ChatGPT's pools. The extension has no such alias.
export const HELPER_KEY_ALIASES = { codex: 'chatgpt' }

// A manual pool: nothing reads it, so the number is the one you type.
const manual = (slug, label, unit, window, surface, extra = {}) => ({
  slug, label, unit, window, declaredFeed: 'manual', reader: null, readerKey: null,
  source: SETTINGS, needs: null, surface, autoFed: false, ...extra,
})

// The five pools the claude CLI's get_usage reply feeds, for either account.
const claudePools = (slug, needs, fallbacks, bump = 0) => [
  { slug, label: '5-hour window', unit: 'percent', window: '5h', declaredFeed: 'api_endpoint',
    reader: CLAUDE_SDK, readerKey: `${slug}::5-hour window`, source: `${GET_USAGE} (rate_limits.five_hour)`,
    needs, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 32 + bump },
    ...(fallbacks ? { fallbacks } : {}) },
  { slug, label: 'weekly cap', unit: 'percent', window: '7d', declaredFeed: 'api_endpoint',
    reader: CLAUDE_SDK, readerKey: `${slug}::weekly cap`, source: `${GET_USAGE} (rate_limits.seven_day)`,
    needs, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 29 + bump },
    ...(fallbacks ? { fallbacks } : {}) },
  { slug, label: 'weekly cap · Fable', unit: 'percent', window: '7d', declaredFeed: 'api_endpoint',
    reader: CLAUDE_SDK, readerKey: `${slug}::weekly cap · Fable`, source: `${GET_USAGE} (rate_limits.model_scoped, display_name Fable)`,
    needs, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 54 + bump },
    note: 'No fallback: only get_usage reports a per-model window.' },
  { slug, label: 'extra allowance', unit: 'usd', window: null, declaredFeed: 'api_endpoint',
    reader: CLAUDE_SDK, readerKey: `${slug}::extra allowance`, source: `${GET_USAGE} (the first rate_limits pool that carries limit_dollars)`,
    needs, surface: 'chip', autoFed: true, everySeconds: HELPER_EVERY,
    fixtureReading: { remaining_amount: 88.87, used_amount: 11.13 },
    note: 'Written only while the account has a dollar-capped allowance pool; the chip is absent otherwise.' },
  manual(slug, 'reset credits', 'credits', null, 'badge', {
    source: `${SETTINGS} (the count is shown at claude.ai/settings/usage; the claude CLI does not report it)`,
    note: 'The badge shows only while the typed count is above zero.',
  }),
]

// One prepaid or monthly number polled from a provider API with your own key.
const polled = (slug, label, unit, window, endpoint, keyName, fixtureReading) => ({
  slug, label, unit, window, declaredFeed: 'api_endpoint',
  reader: API_POLLERS, readerKey: `${slug}::${label}`, source: endpoint,
  needs: needsKey(keyName), surface: 'rail', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading,
})

export const CAPTURE_MATRIX = [
  // ---- Agent Opus -----------------------------------------------------------
  { slug: 'agent-opus', label: 'recurring credits', unit: 'credits', window: null, declaredFeed: 'browser_extension',
    reader: EXT_OPUS, readerKey: 'agent-opus::recurring credits', source: 'clip.opus.pro dashboard, the "Recurring credits" figure in the page text',
    needs: NEEDS_EXTENSION, surface: 'rail', autoFed: true, everySeconds: EXTENSION_EVERY,
    fixtureReading: { remaining_amount: 1530 },
    note: 'Read on a visit only; the hourly wake does not open this page.' },

  // ---- Antigravity ----------------------------------------------------------
  { slug: 'antigravity', label: 'Gemini · 5-hour', unit: 'percent', window: '5h', declaredFeed: 'api_endpoint',
    reader: ANTIGRAVITY, readerKey: 'antigravity::Gemini · 5-hour', source: `${AGY_USAGE} (Gemini group, 5-hour bucket)`,
    needs: NEEDS_AGY, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 34.58 } },
  { slug: 'antigravity', label: 'Gemini · weekly', unit: 'percent', window: '7d', declaredFeed: 'api_endpoint',
    reader: ANTIGRAVITY, readerKey: 'antigravity::Gemini · weekly', source: `${AGY_USAGE} (Gemini group, weekly bucket)`,
    needs: NEEDS_AGY, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 62.6 } },
  { slug: 'antigravity', label: 'Partner models', unit: 'percent', window: '7d', declaredFeed: 'api_endpoint',
    reader: ANTIGRAVITY, readerKey: 'antigravity::Partner models', source: `${AGY_USAGE} (partner group, weekly bucket)`,
    needs: NEEDS_AGY, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { used_percent: 50 },
    note: 'agy also reports a 5-hour partner bucket; the reader keeps the weekly one.' },

  // ---- ChatGPT (read through the Codex CLI) ---------------------------------
  { slug: 'chatgpt', label: 'weekly cap', unit: 'percent', window: '7d', declaredFeed: 'api_endpoint',
    reader: CODEX_APP_SERVER, readerKey: 'codex::weekly cap', labelIn: CODEX_LOGS,
    source: `${RATE_LIMITS_READ} (the 10080-minute window)`,
    needs: NEEDS_CODEX, surface: 'dial', autoFed: true, everySeconds: HELPER_EVERY, fallbacks: [CODEX_LOGS],
    fixtureReading: { used_percent: 12 },
    note: 'Fallback: the newest rate-limit snapshot in ~/.codex/sessions rollout logs. A 300-minute window, if Codex ever reports one, is keyed codex::5-hour window and dropped on purpose (migration 53).' },
  { slug: 'chatgpt', label: 'codex credits', unit: 'credits', window: null, declaredFeed: 'api_endpoint',
    reader: CODEX_APP_SERVER, readerKey: 'codex::codex credits', source: `${RATE_LIMITS_READ} (rateLimits.credits.balance)`,
    needs: NEEDS_CODEX, surface: 'chip', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { remaining_amount: 50000 },
    note: 'Written only when the account has credits (credits.hasCredits).' },
  { slug: 'chatgpt', label: 'reset credits', unit: 'credits', window: null, declaredFeed: 'api_endpoint',
    reader: CODEX_APP_SERVER, readerKey: 'codex::reset credits', source: `${RATE_LIMITS_READ} (rateLimitResetCredits)`,
    needs: NEEDS_CODEX, surface: 'badge', autoFed: true, everySeconds: HELPER_EVERY, fixtureReading: { remaining_amount: 2 },
    note: 'The badge shows only while at least one reset is available and unexpired.' },
  manual('chatgpt', 'usage credits', 'usd', null, 'hidden', {
    source: `${SETTINGS} (no chatgpt.com reader exists)`,
    note: 'A dollar wallet on a tool that draws a dial: one tool, one surface, so Ultra does not print it.',
  }),

  // ---- Claude Code and Claude Enterprise ------------------------------------
  ...claudePools('claude-code', NEEDS_CLAUDE, [CLAUDE_STATUSLINE, CLAUDE_LOGS]),
  ...claudePools('claude-enterprise', NEEDS_CLAUDE_ENTERPRISE, null, SECOND_ACCOUNT_BUMP),

  // ---- Cloudflare: a preset with no pools ------------------------------------
  { slug: 'cloudflare', label: null, unit: null, window: null, declaredFeed: 'manual', reader: null, readerKey: null,
    source: null, needs: null, surface: 'none', autoFed: false,
    note: 'The catalog entry has no pool templates, so there is nothing to read and nothing to draw.' },

  // ---- Provider APIs polled with your own key -------------------------------
  polled('cursor', 'monthly credits', 'usd', '1mon', 'GET https://api2.cursor.sh/auth/usage (monthly_usage)', 'cursor', { used_amount: 6.4 }),
  polled('deepseek', 'prepaid balance', 'usd', null, 'GET https://api.deepseek.com/user/balance (balance_infos[0].total_balance)', 'deepseek', { remaining_amount: 12.34 }),

  // ---- Descript -------------------------------------------------------------
  manual('descript', 'AI credits', 'credits', '1mon', 'rail', { afterAllotment: 'hidden' }),
  manual('descript', 'media minutes', 'minutes', '1mon', 'dial-after-allotment', { beforeAllotment: 'rail' }),
  manual('descript', 'top-up AI credits', 'credits', null, 'rail', { afterAllotment: 'hidden' }),
  manual('descript', 'top-up media minutes', 'minutes', null, 'rail', { afterAllotment: 'hidden' }),

  // ---- ElevenLabs -----------------------------------------------------------
  manual('elevenlabs', 'monthly credits', 'credits', '1mon', 'rail'),
  manual('elevenlabs', 'top-up credits', 'credits', null, 'rail'),

  // ---- Gemini ---------------------------------------------------------------
  { slug: 'gemini-app', label: '5-hour window', unit: 'percent', window: '5h', declaredFeed: 'browser_extension',
    reader: EXT_GEMINI, readerKey: 'gemini-app::5-hour window', source: 'gemini.google.com/usage, the "Current usage" card in the page text',
    needs: NEEDS_EXTENSION, surface: 'dial', autoFed: true, everySeconds: EXTENSION_EVERY, fixtureReading: { used_percent: 1 } },
  { slug: 'gemini-app', label: 'weekly cap', unit: 'percent', window: '7d', declaredFeed: 'browser_extension',
    reader: EXT_GEMINI, readerKey: 'gemini-app::weekly cap', source: 'gemini.google.com/usage, the "Weekly limit" card in the page text',
    needs: NEEDS_EXTENSION, surface: 'dial', autoFed: true, everySeconds: EXTENSION_EVERY, fixtureReading: { used_percent: 5 } },

  polled('github-copilot', 'monthly credits', 'usd', '1mon', 'GET https://api.github.com/users/{login}/settings/billing/ai_credit/usage (the sum of usageItems[].grossAmount)', 'github (user and token)', { used_amount: 4.25 }),

  // ---- Google Flow ----------------------------------------------------------
  { slug: 'google-flow', label: 'monthly credits', unit: 'credits', window: '1mon', declaredFeed: 'browser_extension',
    reader: EXT_FLOW, readerKey: 'google-flow::monthly credits', source: 'one.google.com/ai/activity (also labs.google), the "Google Flow credits" counter in the page text',
    needs: NEEDS_EXTENSION, surface: 'rail', autoFed: true, everySeconds: EXTENSION_EVERY, foldsInto: 'antigravity',
    fixtureReading: { remaining_amount: 825 },
    note: 'While Antigravity has a dial on the stage, this number rides on that dial as a "flow" chip and leaves the rail.' },

  polled('grok', 'prepaid balance', 'usd', null, 'GET https://api.x.ai/v1/billing/prepaid/balance (balance)', 'grok', { remaining_amount: 17.25 }),

  // ---- HeyGen ---------------------------------------------------------------
  { slug: 'heygen', label: 'credits', unit: 'credits', window: null, declaredFeed: 'browser_extension',
    reader: EXT_HEYGEN, readerKey: 'heygen::credits', source: 'app.heygen.com, the "N remaining" headline in the page text',
    needs: NEEDS_EXTENSION, surface: 'rail', autoFed: true, everySeconds: EXTENSION_EVERY,
    fixtureReading: { remaining_amount: 1706 },
    note: 'Read on a visit only; the hourly wake does not open this page.' },

  polled('kling-fal', 'fal.ai balance', 'usd', null, 'GET https://api.fal.ai/v1/account/billing?expand=credits (credits.current_balance)', 'kling', { remaining_amount: 24.5 }),

  // ---- Luma -----------------------------------------------------------------
  manual('luma', 'monthly credits', 'credits', '1mon', 'rail'),
  manual('luma', 'top-up credits', 'credits', null, 'rail'),

  // ---- Midjourney -----------------------------------------------------------
  manual('midjourney', 'fast minutes', 'minutes', '1mon', 'dial-after-allotment', { beforeAllotment: 'rail' }),

  polled('mistral', 'monthly usage', 'usd', '1mon', 'GET https://api.mistral.ai/v1/admin/usage (total_cost)', 'mistral', { used_amount: 7.5 }),

  // ---- OpusClip -------------------------------------------------------------
  manual('opusclip', 'monthly minutes', 'minutes', '1mon', 'dial-after-allotment', { beforeAllotment: 'rail' }),

  // ---- Perplexity API -------------------------------------------------------
  manual('perplexity-api', 'API balance', 'usd', null, 'rail', {
    source: `${SETTINGS} (the balance is shown only on Perplexity's own dashboard)`,
  }),

  // ---- Recraft --------------------------------------------------------------
  manual('recraft', 'daily credits', 'credits', '1d', 'rail'),
  manual('recraft', 'monthly credits', 'credits', '1mon', 'rail'),
  manual('recraft', 'top-up credits', 'credits', null, 'rail'),

  // ---- Replit ---------------------------------------------------------------
  manual('replit', 'monthly credits', 'usd', '1mon', 'rail'),

  polled('runway', 'API wallet', 'credits', null, 'GET https://api.dev.runwayml.com/v1/organization (creditBalance)', 'runway', { remaining_amount: 4321 }),

  // ---- Suno -----------------------------------------------------------------
  manual('suno', 'daily credits', 'credits', '1d', 'rail'),
  manual('suno', 'monthly credits', 'credits', '1mon', 'rail'),
  manual('suno', 'top-up credits', 'credits', null, 'rail'),

  // ---- Supabase -------------------------------------------------------------
  manual('supabase-platform', 'monthly compute credit', 'usd', '1mon', 'rail'),

  // ---- v0 -------------------------------------------------------------------
  manual('vercel-v0', 'included monthly credits', 'usd', '1mon', 'rail'),
  manual('vercel-v0', 'purchased credits', 'usd', null, 'rail'),

  // ---- Windsurf -------------------------------------------------------------
  manual('windsurf', 'usage allowance', 'percent', '7d', 'dial'),
]

// ---- what stands in for each source when the readers are replayed ------------
//
// The tests never call a provider. Each reader is run over a committed capture
// where the repo has one, and over a stand-in where it does not. A stand-in is
// shaped to what the reader's code reads; it is not a capture of the real
// source, so it proves the path from reader to dial and nothing about whether
// the provider still answers in that shape.
//
//   file        the committed fixture, repo-relative, or null
//   recordedAt  the instant the capture's clocks are relative to; a replay
//               shifts every time in it by (now - recordedAt), so a window that
//               was open then is open now
//   standIn     the payload used when there is no committed fixture
//   extra       fields merged over the fixture for a pool the capture lacks
export const READER_FIXTURES = {
  [CLAUDE_SDK]: {
    file: 'helper/test/fixtures/claude-get-usage.sample.json',
    recordedAt: '2026-09-19T13:00:00Z',
    // The committed capture has no dollar-capped pool. This is the one
    // helper/test/claude-sdk.test.mjs uses to exercise the extra allowance.
    extra: {
      harbor_lantern: {
        utilization: 11.12, resets_at: '2026-09-20T03:49:51.000Z',
        limit_dollars: 100, used_dollars: 11.13, remaining_dollars: 88.87,
      },
    },
    secondAccountBump: SECOND_ACCOUNT_BUMP,
  },
  [CODEX_APP_SERVER]: {
    file: 'helper/test/fixtures/codex-rate-limits.sample.json',
    recordedAt: '2026-10-16T15:00:00Z',
  },
  [ANTIGRAVITY]: {
    file: null,
    recordedAt: '2026-12-12T07:03:00Z',
    // The live `agy usage --json` shape recorded in helper/test/antigravity.test.mjs,
    // which is also what helper/test/stand-ins/agy prints by default.
    standIn: {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            { name: 'Gemini Models', buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.374, reset_time: '2026-12-16T09:59:23Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.6542, reset_time: '2026-12-12T11:22:48Z' },
            ] },
            { name: 'Claude and GPT models', buckets: [
              { id: '3p-5h', window: '5h', remaining_fraction: 1 },
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-16T23:55:48Z' },
            ] },
          ],
        },
      },
    },
  },
  [API_POLLERS]: {
    file: null,
    // One answer per provider host: the committed sample the poller's own tests use.
    byHost: {
      'api.deepseek.com': { file: 'helper/test/fixtures/poller-deepseek.sample.json' },
      'api.dev.runwayml.com': { file: 'helper/test/fixtures/poller-runway.sample.json' },
      'api.mistral.ai': { file: 'helper/test/fixtures/poller-mistral.sample.json' },
      'api.x.ai': { file: 'helper/test/fixtures/poller-grok.sample.json' },
      'api.fal.ai': { file: 'helper/test/fixtures/poller-fal.sample.json' },
      'api2.cursor.sh': { file: 'helper/test/fixtures/poller-cursor.sample.json' },
      'api.github.com': { file: 'helper/test/fixtures/poller-github-copilot.sample.json' },
    },
    // The apiKeys block that turns every poller on. The values are not keys.
    apiKeys: {
      deepseek: 'stand-in', runway: 'stand-in', mistral: 'stand-in', grok: 'stand-in',
      kling: 'stand-in', cursor: 'stand-in', github: { user: 'stand-in', token: 'stand-in' },
    },
  },
  [EXT_GEMINI]: { file: 'extension/fixtures/gemini-usage.sample.html' },
  [EXT_FLOW]: { file: 'extension/fixtures/flow-credits.sample.html' },
  // No page fixture is committed for these two; the text is the sample their
  // own parser tests use (extension/test/heygen.test.mjs, opus.test.mjs).
  [EXT_HEYGEN]: { file: null, standIn: 'Credits  13 used · 1,706 remaining' },
  [EXT_OPUS]: { file: null, standIn: 'Plan\nMax\nRecurring credits\n1,530\nUpgrade' },
}

// Shift every clock in a captured payload by deltaMs. ISO strings under the
// reset keys move as strings; Codex's epoch-second fields move as numbers.
const ISO_TIME_KEYS = new Set(['resets_at', 'reset_time'])
const EPOCH_SECOND_KEYS = new Set(['resetsAt', 'expiresAt', 'grantedAt'])
export function rebaseTimes(value, deltaMs) {
  if (Array.isArray(value)) return value.map((v) => rebaseTimes(v, deltaMs))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (ISO_TIME_KEYS.has(k) && typeof v === 'string' && Number.isFinite(Date.parse(v))) {
      out[k] = new Date(Date.parse(v) + deltaMs).toISOString()
    } else if (EPOCH_SECOND_KEYS.has(k) && typeof v === 'number') {
      out[k] = Math.round(v + deltaMs / 1000)
    } else {
      out[k] = rebaseTimes(v, deltaMs)
    }
  }
  return out
}

// The payload a replay hands the reader named `file`: the committed capture
// (the caller reads it and passes its text) or the stand-in, with `extra`
// merged in and every clock shifted so it reads as if it were taken at `now`.
// For the readers whose source is JSON; the extension's page fixtures are text
// and go to their parsers as they are.
export function replayPayload(file, fixtureText = null, now = Date.now()) {
  const f = READER_FIXTURES[file]
  const base = f.file ? JSON.parse(fixtureText) : f.standIn
  const merged = f.extra ? { ...base, ...f.extra } : base
  return f.recordedAt ? rebaseTimes(merged, now - Date.parse(f.recordedAt)) : merged
}

// The second Claude account's get_usage reply: the same capture with every
// window percentage raised by `bump`, so its dials cannot be mistaken for the
// first account's.
export function secondAccountPayload(rateLimits, bump = SECOND_ACCOUNT_BUMP) {
  const raise = (w) => (w && typeof w.utilization === 'number' ? { ...w, utilization: w.utilization + bump } : w)
  return {
    ...rateLimits,
    five_hour: raise(rateLimits.five_hour),
    seven_day: raise(rateLimits.seven_day),
    model_scoped: (rateLimits.model_scoped || []).map(raise),
  }
}

// ---- helpers ----------------------------------------------------------------

// Every preset slug, in catalog (alphabetical) order.
export const presetSlugs = () => Object.keys(PRESET_NAMES).sort()

// The rows that are pools. A preset with no pools has one placeholder row whose
// label is null, so every preset has at least one row to say "nothing here".
export const bucketRows = () => CAPTURE_MATRIX.filter((r) => r.label != null)

export const rowsForSlug = (slug) => CAPTURE_MATRIX.filter((r) => r.slug === slug)

export const rowFor = (slug, label) =>
  CAPTURE_MATRIX.find((r) => r.slug === slug && r.label === label) || null

// The "<slug>::<label>" the store's bucket_slugs view files a pool under.
export const bucketKey = (row) => `${row.slug}::${row.label}`

// The keys a reader writes with no typing, exactly as the reader spells them
// (ChatGPT's are codex::, see HELPER_KEY_ALIASES).
export const autoFedKeys = () => bucketRows().filter((r) => r.autoFed).map((r) => r.readerKey)

// Every reader file the matrix names, first readers and fallbacks alike.
export const readerFiles = () => [...new Set(
  bucketRows().flatMap((r) => [r.reader, ...(r.fallbacks || [])]).filter(Boolean),
)].sort()

// Which program runs a reader file.
export const readerHost = (file) => (file.startsWith('extension/') ? 'extension' : 'helper')

// The slugs whose pools include one that draws a ring: straight away
// (dial) or once its size is typed in (dial-after-allotment).
export const dialSlugs = () => [...new Set(bucketRows().filter((r) => r.surface === 'dial').map((r) => r.slug))].sort()
export const allotmentDialSlugs = () => [...new Set(bucketRows().filter((r) => r.surface === 'dial-after-allotment').map((r) => r.slug))].sort()
