# Tokenburn — browser extension (MV3)

Reads your usage off a few pages you are already signed in to and saves it to
Tokenburn on this Mac. No build step, plain JS, no server of anyone's in
between.

| Site | Dial it fills | When it reads |
|---|---|---|
| `gemini.google.com/usage` | Gemini: 5-hour window, weekly cap | Hourly, and whenever the page is open |
| `one.google.com/ai/activity` (also `labs.google`) | Google Flow: monthly credits | Hourly, and whenever the page is open |
| `app.heygen.com` | HeyGen: credits | Only while you have the page open |
| `clip.opus.pro` | Agent Opus: recurring credits | Only while you have the page open |

Claude Code and ChatGPT are not read here. The helper reads those on your Mac.

## Load it

1. In Tokenburn, add the tools above that you pay for (Settings → Add a tool).
   A reading for a tool you do not track has nowhere to land.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. **Load unpacked** → select this `extension/` directory.
4. Open the extension's **options** page and press **Connect to Tokenburn on
   this Mac**. Chrome asks once for permission to reach
   `http://127.0.0.1:6601`. Tokenburn.app has to be open, because the app is
   what runs the store.

There is no account, no key and no password.

## Capture this page

For a tool with no built-in reader. On its usage or billing page, open the
popup and press **Capture this page**:

1. Opening the popup grants the extension that one tab (`activeTab`); the
   button reads its visible text with `scripting` and hands it to
   `src/lib/generic.js`, which proposes what looks like usage. The text is not
   stored or sent; only the proposals are.
2. Pick the tool (the popup preselects one when the site matches a saved page,
   a catalog address, or a tool name) and press **Save**. The store keeps the
   page address without its query string (`save_page_recipe`, migration 64)
   and the numbers as observations (`record_observations`, migration 63).
3. In Tokenburn, **Also reported** lists them; **Track** binds one to a
   bucket. The next capture writes tracked numbers as readings
   (`via browser_extension`, `confidence scraped`).

A signed-out page writes nothing and saves nothing. A page where nothing looks
like usage is not saved either.

**Captured pages** lists every saved page with its last read. Each starts on
manual refresh. A timer (30 minutes, 1, 2 or 4 hours; the store refuses under
30) is opt-in: choosing one asks Chrome for that one site
(`optional_host_permissions`), and the timer starts only once it is allowed.
One alarm (`tokentool-page-recipes`, every 30 minutes) opens each due page in a
background tab, reads it, and closes the tab. A due page whose site permission
was taken back is not opened, and the wake log says so. **forget** deletes the
page and gives the site permission back when no other page uses it.

## The options page

- **Connection** says whether the extension can reach Tokenburn, and what to do
  when it cannot.
- **What it reads** lists the four sites with the latest reading taken from
  each, or how to get the first one.
- **Hourly refresh** has the on/off toggle and one line on whether the last
  refresh worked.

An `!` badge on the toolbar icon means the connection needs attention; the
options page says what.

## Hourly refresh (on by default)

Gemini and Flow publish their numbers only on a page. So once an hour the
extension opens each page in a background tab that is never brought to the
front, the reader takes the number as the page renders, and the tab closes
itself about 20 seconds later. Nothing is typed, nothing is sent, no chat is
created. HeyGen and Agent Opus are not part of it. Turn it off on the options page if you would
rather feed those dials only by visiting.

## How it is built

```
content scripts (src/content/*.js)      service worker                     Tokenburn.app
passive text readers, all frames  ──▶   src/background/service-worker.js   http://127.0.0.1:6601
                                        parse → route → change-detect  ──▶ readings
```

- **Routing.** Readings address pools by exact `slug::label` keys
  (docs/CONNECTOR-CONTRACT.md §2), for example `gemini-app::5-hour window`.
- **Pure modules.** Parsers, row mapping, change detection, the store client
  and the options page's wording live in `src/lib/` with no `chrome.*`, and run
  under `node --test`.
- The store client (`src/lib/store.js`) is a handful of `fetch` calls against the
  store's `/rest/v1` API, with no credentials: the store has none to check.
  Only a loopback address is ever used for writing. The manifest asks for
  `activeTab` and `scripting` (the open tab, on a click) and lists any https
  site as optional, so nothing beyond the built-in pages is granted until you
  turn on a timer for one.

## What is stored where

`chrome.storage.local` (this browser profile only, never synced):

- `config` — the store's loopback address, and nothing else. Connecting is
  saving it; Disconnect removes it.
- `lastWritten` / `lastSeen` — last values per dial, for change detection
  (identical readings are skipped, with a 450s heartbeat), the popup and the
  options page.
- `bucketCache` — the `slug::label → pool id` map, 1h TTL.
- `scheduledWakeEnabled` — the hourly refresh toggle, on by default.
- `scheduledWakeLog` — hourly refresh attempts (time and outcome), capped at
  100. The options page summarises the latest round.

## Privacy & security

- **Nothing routes through anyone else.** Values go from your browser to
  Tokenburn on `127.0.0.1` and nowhere else.
- Host access is minimal: the sites in the table above, plus `127.0.0.1` once
  you grant it. Every content script runs in its own isolated world.
- Readings carry a small `raw` excerpt (the matched usage text) for debugging;
  no page content beyond that excerpt leaves the browser.

## Caveats (honest v1)

- **DOM scrapes are brittle.** Gemini/Flow parsing is text-anchored (words
  near numbers, not class names), which survives styling churn but will break
  silently if Google rewrites the copy. Confidence is marked `scraped` for
  exactly this reason. The Gemini/Flow fixtures are synthetic
  (`fixtures/*.sample.html`) pending redacted real captures.
- **Flow "X / Y credits" is assumed to mean remaining / total.** If Flow's
  counter turns out to count usage upward, flip the parser
  (`src/lib/flow.js`).
- **Unpacked-only for now.** Not on the Web Store; you'll re-load after
  updates, and Chrome may nag about developer-mode extensions.
- Gemini's absolute reset times ("Resets Wed, Jul 8") are ignored — only
  relative ones ("Resets in 2 hr 15 min") become `resets_at`; guessing
  timezones would be dishonest data.

## Tests

```sh
cd extension
node --test        # 58 tests: parsers (fixture-driven), rows, client, format, options page
```
