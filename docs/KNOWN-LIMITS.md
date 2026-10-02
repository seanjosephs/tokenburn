# Known limits

Everything Tokenburn cannot do, stated plainly, so you can decide before you
install rather than after. These are not bugs and most are not going away.

## Platform

- **macOS only, in practice.** The desktop app is a `.app` and the scheduler is
  a LaunchAgent. The store, the dashboard and the helper are plain Node and a
  browser, so nothing in them is Mac-specific, but nothing else is tested and
  there are no Windows or Linux packages.
- **Node must already be on the machine**, including for the app. The app ships
  its own store, schema, dashboard and helper, but not a Node runtime — that
  would add roughly 110 MB to a 43 MB app, and it is an open question who that
  trade is right for. If Node is missing the app says so on screen, with what it
  looked for. Everything else it needs is in [REQUIREMENTS.md](REQUIREMENTS.md).
- **The app is ad-hoc signed, not notarized.** macOS blocks the first
  launch of a downloaded copy until you press Open Anyway in System Settings →
  Privacy & Security, confirm, and enter an administrator's password: four
  steps, once per download, so again for each update you download
  ([QUICKSTART.md](QUICKSTART.md)). Nobody has paid Apple to vouch for it.
- **The downloadable app is for Apple silicon.** An Intel Mac can build it from
  source; that has not been tested.
- **The extension is load-unpacked**, not in the Chrome Web Store, and Chrome
  will periodically remind you it is a developer extension. Loaded from the
  installed app's folder it follows the app's version; press the reload arrow
  on its card in `chrome://extensions` after updating the app.

## What can and cannot feed a dial

- **A tool you add yourself can never be fed automatically.** Not now, not
  later. The helper and the extension both resolve a reading to a dial through
  the key `<catalog slug>::<bucket label>`, built from a view that inner-joins
  the catalog. A tool with no catalog row produces no rows in that view at all,
  so its dials are unaddressable rather than merely unfed. Its balance is
  whatever you type in Settings — the row says exactly that instead of letting
  you find out. The two ways around it are adding your tool to the catalog, or
  writing a connector that resolves the dial's id itself; both are in
  [CONNECTOR-CONTRACT.md](CONNECTOR-CONTRACT.md).
- **Half the catalog is manual-only today.** 26 presets ship. Thirteen have
  some automatic feed built or planned; thirteen — Perplexity API, ElevenLabs,
  Suno, Luma, Recraft, Descript, Midjourney, OpusClip, Supabase, Cloudflare,
  Replit, Windsurf, v0 — exist so you can track the *cost* and type the balance
  in. "Planned" in the README's feed table means the preset exists and no
  shipped code reads that source yet.
- **chatgpt.com is not read at all.** There is no DOM scraper for it. ChatGPT's
  weekly quota arrives indirectly, from Codex's local rollout logs; its wallet
  balance is typed in. The 5-hour and 3-hour windows were retired outright once
  the payload stopped carrying them.
- **Gemini and Flow refresh only when the page is visited.** There is no passive
  local source for either, so the extension opens a brief background tab once an
  hour to read the number. If Chrome is closed, those dials go stale.
- **Claude's fallback estimate is an estimate.** The first-choice reader asks
  the `claude` CLI for real numbers. Below it sits a reconstruction from local
  transcript files, calibrated once against a real capture — it drifts as
  Anthropic changes server-side weighting, and it never claims better than
  `reconstructed` confidence. Recalibrate it in the helper's `local-config.json`.
- **Codex token volume is a floor, not the provider's own figure.** It sums what
  is in the local session files. Usage from another machine or a cloud task
  never reaches them, and Codex buckets its own display by UTC day, so the two
  will not match.
- **A dial is never given an invented starting number.** A tool with a reset
  date and no reading stays blank rather than claiming "0% used" against a
  window that may already be mostly gone. Blank is the honest state.

## The store

- **One process at a time.** The store is Postgres compiled to WebAssembly
  against a directory, and it takes a single connection. The app and a
  hand-started server cannot both hold it. Backup, restore and the SQL runner
  all refuse while it is running rather than racing it.
- **Do not put the live directory in Dropbox, iCloud or Drive.** Sync engines
  copy files mid-write; a data directory is many files plus a write-ahead log,
  and the copy will look fine and fail on restore. Dump it instead — one file,
  written once and closed, safe anywhere.
- **There is no hosted option.** The store is on your Mac; nothing reads or
  writes one anywhere else.

## The cost model

- **Tokenburn never cancels anything, and never contacts a provider.** The
  renewal queue raises a review, names the price, and records what you decided.
  Acting on it is yours. Where a subscription is billed through the App Store,
  the review points you at iOS Settings, because that is the only place the
  cancellation actually exists.
- **Removal is soft for anything carrying cost.** Cancelling a subscription
  closes its period rather than deleting it, so the history stays honest.
  Readings and credit grants are hard-deletable; subscriptions and tools are
  not. Tool-level retirement has no dashboard control yet — that inverse is
  still open.
- **"My price on their plan" cannot be expressed cleanly.** The override flag is
  derived from "no catalog plan was supplied", so the only way to raise it is to
  sever the catalog link — which also loses the provenance display. The
  dashboard works around it by comparing your charge against the catalog
  instead of trusting the flag. Honest, but narrower than the column's name
  suggests.
- **Provider terms are a dated snapshot.** See [PROVENANCE.md](PROVENANCE.md).
  You can override any of them with your own contract.

## Notifications

- The renewal banner is the only notification the app posts. "Notified" means
  macOS accepted the banner while Tokenburn's notifications were allowed, not
  that you saw it — Focus and the banner style decide whether one is drawn, and
  Tokenburn cannot know the difference.
- Exactly two things interrupt: an overflow wallet being drawn while a cap reads
  100%, and a renewal review coming due. Stale feeds and critical dials never
  escalate past what the menu-bar strip already draws.

## Scale

Tokenburn is a single-user instrument for one person's own accounts on one
machine. There is no multi-user mode, no team view, no sharing, no sync between
your own machines, and no export beyond a database dump. The schema still
carries row-level security policies from its first migrations; nothing
evaluates them.
