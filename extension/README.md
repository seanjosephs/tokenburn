# Tokenburn: browser extension (MV3)

Reads your usage off pages you are already signed in to and saves it to Tokenburn
on this Mac. No build step, plain JS, no server of anyone's in between.

| Site | Dial it fills | When it reads |
|---|---|---|
| `gemini.google.com/usage` | Gemini: 5-hour window, weekly cap | Hourly, 60s after a 5-hour window reset, and whenever the page is open |
| `one.google.com/ai/activity` (also `labs.google`) | Google Flow: monthly credits | Hourly, and whenever the page is open |
| `app.heygen.com` | HeyGen: credits | Only while you have the page open (plus **Capture this page**) |
| `clip.opus.pro` | Agent Opus: recurring credits | Only while you have the page open |

Claude Code, Claude Enterprise, ChatGPT, and Antigravity are not read here. The
helper reads those on your Mac.

## Load it

1. In Tokenburn, add the tools above that you pay for (Settings, then Add a
   tool). A reading for a tool you do not track has nowhere to land.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. **Load unpacked**, then select this `extension/` directory (or
   `~/Library/Application Support/Tokenburn/extension` with the installed app).
4. Open the extension's **options** page and press **Connect to Tokenburn on
   this Mac**. Chrome asks once for permission to reach
   `http://127.0.0.1:6601`. Tokenburn.app has to be open, because the app is
   what runs the store.

After updating Tokenburn, press the reload arrow on Tokenburn's card in
`chrome://extensions` so Chrome picks up the new version.

There is no account, no key, and no password.

## Toolbar popup

Clicking the toolbar icon shows every active tool mirrored from Tokenburn's
store (inactive tools and retired buckets are hidden):

- **Brand logos**: full-color marks vendored in `src/popup/icons/` (including
  `claude-enterprise-color.svg`, `antigravity-color.svg`, `heygen-color.svg`,
  and `flow-new-color.png`).
- **Dynamic window columns**: shows only the metrics a tool actually tracks
  (`5-hour`, `weekly`, or credit `balance`). Whole numbers format cleanly
  (`4,106 credits`).
- **4-state pace colors & legend** (matches Ultra and the macOS menu-bar
  drop-down):
  - Green check `on pace` (spending tracks within 20 points of elapsed clock
    time)
  - Blue/cyan bolt `burn` (20 or more points behind elapsed clock time)
  - Purple warning triangle `over pace` (20 or more points ahead of elapsed
    clock time)
  - Orange flame `use it or lose it` (75%+ elapsed with over half left, or a
    sprint 5-hour window with more headroom left than time remaining)
- **`⟳` button**: triggers an immediate wake (`tokentool:wake-now`) and refreshes
  the popup from the store.

## Capture this page

For any tool with no built-in reader (including presets and custom tools). On
its signed-in usage or billing page, open the popup and press **Capture this
page**:

1. Opening the popup grants the extension that one tab (`activeTab`); the
   button reads its visible text with `scripting` and hands it to
   `src/lib/generic.js`, which proposes what looks like usage. Email addresses,
   names, links, and key-shaped strings are stripped before parsing. The page
   text is not stored or sent; only the proposals are.
2. Pick the tool (the popup preselects one when the site matches a saved page,
   a catalog address, or a tool name) and press **Save**. The store keeps the
   page address without its query string (`save_page_recipe`, migration 64)
   and the numbers as observations (`record_observations`, migration 63).
3. In Tokenburn, open that tool's **Also reported** tab in Settings and click
   **Track** to bind a number to a bucket by `bucket_id`. The next capture
   writes tracked numbers as readings (`via browser_extension`,
   `confidence scraped`).

Verified live on `app.heygen.com`. A signed-out page writes nothing and saves
nothing. A page where nothing looks like usage is not saved either.

**Captured pages** lists every saved page with its last read. Each starts on
manual refresh. A timer (30 minutes, 1, 2, or 4 hours; the store refuses under
30) is opt-in per page: choosing one asks Chrome for that one site
(`optional_host_permissions`), and the timer starts only once it is allowed.
One alarm (`tokentool-page-recipes`, every 30 minutes) opens each due page in a
background tab, reads it, and closes the tab. A due page whose site permission
was taken back is not opened, and the wake log says so. **forget** deletes the
page and gives the site permission back when no other page uses it.

## The options page

- **Connection** says whether the extension can reach Tokenburn, and what to do
  when it cannot.
- **What it reads** lists active built-in sites with the latest reading taken
  from each (hiding inactive readers with no readings), explains **Capture this
  page**, and lists **Captured pages**.
- **Hourly refresh** has the on/off toggle and one line on whether the last
  refresh worked.

An `!` badge on the toolbar icon means the connection needs attention; the
options page says what.

## Hourly refresh (on by default)

Gemini and Flow publish their numbers only on a page. So once an hour the
extension opens each page in a background tab that is never brought to the
front, the reader takes the number as the page renders, and the tab closes
itself about 20 seconds later. Nothing is typed, nothing is sent, no chat is
created. HeyGen and Agent Opus are not part of it. Turn it off on the options
page if you would rather feed those dials only by visiting.

## How it is built

```
content scripts (src/content/*.js)      service worker                     Tokenburn.app
passive text readers, all frames  -->   src/background/service-worker.js   http://127.0.0.1:6601
                                        parse -> route -> change-detect -> readings
```

- **Routing**: built-in readers address pools by exact `slug::label` keys
  (`docs/CONNECTOR-CONTRACT.md`), for example `gemini-app::5-hour window`.
  **Capture this page** binds tracked observations directly by `bucket_id`.
- **Pure modules**: parsers, row mapping, change detection, dial bands, the
  store client, and the options page wording live in `src/lib/` with no
  `chrome.*`, and run under `node --test`.
- **Store client**: `src/lib/store.js` speaks `/rest/v1` against loopback only
  with no credentials. The manifest requests `activeTab` and `scripting` (the
  open tab, on click) and lists `https://*/*` as optional, so nothing beyond
  the built-in pages is granted until you turn on a timer for one.

## What is stored where

`chrome.storage.local` (this browser profile only, never synced):

- `config`: the store's loopback address, and nothing else. Connecting saves it;
  Disconnect removes it.
- `lastWritten` / `lastSeen`: last values per dial, for change detection
  (identical readings are skipped, with a 450s heartbeat), the popup, and the
  options page.
- `bucketCache`: the `slug::label -> pool id` map, 1h TTL.
- `scheduledWakeEnabled`: the hourly refresh toggle, on by default.
- `scheduledWakeLog`: hourly refresh attempts (time and outcome), capped at 100.

## Privacy & security

- **Nothing routes through anyone else.** Values go from your browser to
  Tokenburn on `127.0.0.1` and nowhere else.
- Host access is minimal: the sites in the table above, plus `127.0.0.1` once
  you grant it. Every content script runs in its own isolated world.
- Readings carry a small `raw` excerpt (the matched usage text) for debugging;
  no page content beyond that excerpt leaves the browser.

## Caveats

- **DOM scrapes are brittle.** Text-anchored parsing survives styling churn but
  can break if a vendor rewrites its usage page copy. Confidence is marked
  `scraped` for this reason.
- **Flow "X / Y credits" is assumed to mean remaining / total.** If Flow's
  counter turns out to count usage upward, flip the parser (`src/lib/flow.js`).
- **Unpacked-only for now.** Not on the Web Store; Chrome will periodically
  remind you it is a developer extension.
- **Fixtures**: `extension/test/fixtures/*` backs the Capture this page tests;
  older `extension/fixtures/claude-*` files remain from before Claude moved to
  the helper.
- Gemini's absolute reset times ("Resets Wed, Jul 8") are ignored; only
  relative ones ("Resets in 2 hr 15 min") become `resets_at`, avoiding guessed
  timezones.

## Tests

Run from the repo root:

```sh
node --test extension/test/*.test.mjs
```
