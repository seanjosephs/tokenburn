# Tokenburn — browser extension (MV3)

Reads your usage off a few pages you are already signed in to and saves it to
Tokenburn on this Mac. No build step, plain JS, no server of anyone's in
between.

| Site | Dial it fills | When it reads |
|---|---|---|
| `gemini.google.com/usage` | Gemini: 5-hour window, weekly cap | Hourly, and whenever the page is open |
| `one.google.com/ai/activity` (also `labs.google`) | Google Flow: monthly credits | Hourly, and whenever the page is open |
| `app.heygen.com` | HeyGen: credits | Only while you have the page open |

A reader for `clip.opus.pro` also ships, but it looks for an Agent Opus pool
called `monthly credits` and Agent Opus has `daily credits` and `annual
credits`, so its number does not reach a dial. Keep Agent Opus current from
Settings in Tokenburn.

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

## The options page

- **Connection** says whether the extension can reach Tokenburn, and what to do
  when it cannot.
- **What it reads** lists the three sites with the latest reading taken from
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
created. HeyGen is not part of it. Turn it off on the options page if you would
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
- The store client speaks PostgREST, so the same code can write to a hosted
  Supabase project. The options page only offers the local store.

## What is stored where

`chrome.storage.local` (this browser profile only, never synced):

- `config` — the store address. For the local store there is no secret in it.
- `session` — the local store's placeholder session. It grants nothing.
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
node --test        # 56 tests: parsers (fixture-driven), rows, client, format, options page
```
