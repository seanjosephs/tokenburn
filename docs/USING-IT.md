# Using Tokenburn

What you are looking at, what is clickable, and what it means. Written for
someone who has just installed it.

If you are still installing, start with [QUICKSTART.md](QUICKSTART.md). This
document assumes the app is open in front of you.

It describes the screen, not the code. What the product cannot do yet is listed
at the end.

---

## Ultra: the main screen

Ultra is the left-hand tab in the header, next to Settings. It is the screen you leave open. It answers one question: of the things you already pay for, what has room left right now.

The screen has two areas. Big rings on the left, the **stage**. A narrow column of numbers down the right, the **credit rail**. Everything else opens out of those two.

### Dials versus the rail

A **dial** is a ring. A ring is a fraction of a window: a slice of time that fills up and then resets. Claude Code's 5-hour block, a weekly cap, a monthly allowance. Something to fill, and a clock to fill it against.

A **rail row** is a plain number with a countdown under it. No ring, or a small one.

Which one a number lands on is decided by the number itself, not by preference:

| The number | Where it goes | Why |
|---|---|---|
| A metered share of a window with a reset (percent, minutes, requests, messages) | Dial on the stage | It is a fraction of a window |
| One of those units with a stated total and no reset at all | Pool ring on the stage | It is a fraction, with no clock |
| A balance in credits, tokens or dollars | Rail | A balance is a number you read, not a share of a window |
| A metered unit with no total recorded | Rail | Without a total there is no fraction to draw |
| A pool ring that ran out of room on the stage | Rail, with a small ring | Everything keeps a surface |

The unit decides first. Credits, tokens and dollars never draw a ring on Ultra, whatever else is recorded about them. Percent is the one exception to the "stated total" rule: a percentage is already a fraction, so a windowed percent bucket draws without one. A pool ring still needs a total.

Two more rules apply to the automatic layout. A tool only earns a stage dial if it is active and Tokenburn knows you pay for it: either a plan cost above zero, or a plan name that is not "free". And one tool gets one surface: a tool that draws a dial puts nothing on the rail, even if it also holds a wallet.

The stage holds three per row. A second row opens only when more than three **window dials** qualify. Pool rings never open one. They fill whatever room the dials leave, and any that do not fit spill to the rail. So the ceiling is six when you have four or more dials, and three otherwise.

A row is three dials of a fixed size. When the window is too narrow to hold them, the whole row is scaled down as a unit rather than clipped.

If you customize your arrangement directly on Ultra using **Edit layout**, that wins. Every tool you keep on the stage draws: a dial if it reports windows, otherwise its pool rings. The stage grows by rows of three to hold them all, nothing is cut for capacity, and the plan-cost rule no longer applies. You put it there on purpose.

The rail is a narrow column. It disappears when there is nothing on it, and it slides away while a dial is focused. In a narrow window everything stacks into one column and the rail moves below the dials.

### The three things you can click on a dial

**Upper left, the big glyph.** This is the detail trigger. Click it and the dial's **side panel** swings open to the right, the other dials fade out, and the rail collapses to make room. The glyph is always there, on every dial and every pool ring. What changes is which symbol it is. Press Escape, or click anywhere outside the dial and its panel, to close it. Clicking the dial itself will not close it. In a narrow window the panel opens below the dial instead of beside it.

**Centre, the tool's logo.** Click it to open the tool in your browser: its usage page when Tokenburn knows one, otherwise its main page. Claude Code opens claude.ai's usage page; ChatGPT opens chatgpt.com, since no usage page is on record for it. The click also runs the local helper and reloads the screen's data immediately and again six seconds later, and a cyan ring pulses around the logo so you know it registered. A tool you added by hand, with no site Tokenburn knows, has nothing to open, so its logo only refreshes. Codex has no dial of its own: it is folded into the ChatGPT dial.

On ChatGPT's dial, the reset-credit badge sits above the center mark and the credit balance chip sits beneath it (bigger and readable at a glance). On Antigravity's dial, Flow credits sit as a compact icon-plus-number badge in the top-right corner.

**Bottom right, a small orange Tokenburn mark.** This is the round app logo: a flame with a lightning notch, inside a broken ring. It is a different shape from the bare flame glyph in the table below, and it means something else entirely. It appears only when a renewal review is waiting on that subscription. Click it to jump to that subscription in Settings. It stays until you record a decision; opening it changes nothing. Pool rings and rail rows wear the same mark.

On the rail, a balance's logo opens its tool the same way. Balances something feeds automatically carry a small cyan `*`, and a line at the foot of the rail reads "* AUTO-REFRESHED". A hand-entered balance for a tool with no known site has nothing to open and no refresh to run, so its logo does nothing.

### The symbols

| Symbol | Colour | State | What it means |
|---|---|---|---|
| ✓ | Green | ON PACE | Spending within 20 points of the clock, either way |
| Lightning bolt (drawn) | Cyan | BURN | 20 points or more behind the clock. Room left to use |
| ⚠︎ | Purple | OVER PACE | 20 points or more ahead of the clock |
| Flame (drawn) | Orange | USE IT OR LOSE IT | 75% or more of the window gone, more than half the allowance still sitting there |
| ✕ | Grey | EMPTY | Nothing left in this window |
| ○ | Grey | STALE | Nothing has fed this tool recently |
| ○ | Green | (no reading) | The dial exists, nothing has been measured against it yet |
| ○ | Grey | (no reading, pool) | A pool ring with no number read yet |

Those state names are not printed on the screen. You get them by hovering the glyph. The tooltip reads "Claude Code: on pace". On a pool ring a healthy pool says "unspent" instead of "on pace" (a pool has no clock, so it has no pace to be on).

The bolt and the flame are drawn art; the rest are typed characters. Both only appear on window dials. A pool ring draws typed symbols only, so a pool running out of time shows an orange ⚠︎ where a window dial would show the flame. A stale pool ring takes the lighter grey its band uses.

Purple means pace, orange means heat. Red is never used for a reading. Red is reserved for something actually broken, like a failed load.

One dial shows one verdict, and it is the most severe state it has: stale, then EMPTY, then USE IT OR LOSE IT, then OVER PACE, then BURN, then ON PACE. Which window the state came from decides nothing. On a dial that reports a 5-hour or weekly window only those two are scored; on a dial with neither, the worst of the bands it does draw wins.

### Reading a ring

Each band on a dial is one window, drawn outside in. Outermost is the 5-hour block, then the week, then Claude Code's second weekly pool ("FABLE") if it has one. Any other window the tool reports gets a band after those, in the order the tool reports them.

Each band is labelled above it, at the top of the ring. On a dial with three or more bands the innermost label sits inside the ring instead, because there is no room above it.

The bands are split into segments so you can count them: five for the 5-hour window, seven for every other band on the ring.

The filled part is what you have **used**, not what is left. The thin white tick crossing the band is where the clock is right now. Fill past the tick means you are spending faster than time is passing. Fill short of it means you have room. The hatched wedge between fill and tick is that gap, drawn. The gap has to reach 20 points before the dial changes its verdict.

Four or more bands shrink to fit rather than crowding the centre. The centre hole always stays clear for the logo.

**Dim and grey.** A dial that has gone stale loses its colour. Every band turns grey, the fill goes half-transparent, and the whole dial dims slightly. It is muted, not hidden, on purpose. A window that has rolled over with nothing feeding it since is drawn the same way. When that window is the 5-hour one, its label changes from "5-HOUR" to "5-HOUR · LAST READ". Either way the band carries a tooltip saying the window rolled over and this is the last reading rather than the current one.

### Pool rings

An allowance with a stated total and no clock draws at the same size as a dial, and looks different. The difference is the point: one continuous band, no segments, no clock tick. There is no fifth hour of a standing allowance.

The bucket's own name sits above the ring, exactly where "5-HOUR" sits on a window dial beside it. The number lives in the centre under the logo, with the total and the expiry beneath it: "OF 1500 · NO EXPIRY", or "OF 1500 · RESETS OCT 3". Totals print without a thousands separator, so 1500 reads as `1500`.

If nothing has fed it yet, that line reads "OF 1500 · NO READING YET". If the feed has stopped, the line is replaced by that tool's own remedy: "HIT REFRESH (RUNS THE HELPER)" for a helper-fed tool, "ENTER ITS BALANCE IN SETTINGS" for one you added by hand, or "VISIT" plus the page that publishes the number.

A healthy pool says "unspent" in its tooltip rather than "on pace". It has no pace to be on. A pool that carries a real expiry date can still reach USE IT OR LOSE IT, because that state is about the clock running out while the balance is still more than half full.

### The rail row

Logo, a large number, and a line under it. The first of these that applies is the one you see:

| Line | Meaning |
|---|---|
| `STALE · 3d ago` | The feed stopped, and that is when it last read |
| `STALE · NEVER` | Nothing has ever fed this one |
| `EXPIRES IN 4d 6h` | Whatever is left is forfeited at that point |
| `RESETS IN 4d 6h` | The grant renews, and whatever is left carries into the next cycle |
| `NO READING` | Nothing has put a balance on this one yet |
| `OF 1500 · NO EXPIRY` | A pool ring that overflowed the stage. Total shown instead |
| `NO EXPIRY` | It sits there indefinitely |

Rail rows go orange when something is about to be lost: six days or less left, unless more than half of it is already spent. Otherwise green, or grey when stale. A pool row that kept its small ring takes the ring's colour instead. Dollar balances print as money, with cents when there are any; everything else rounds to a whole number.

When one tool puts two numbers on the rail, each row names its own balance above the countdown, because the logo can no longer tell them apart.

### The side panel

Opened by the glyph. It has two parts.

**Availability bars.** The 5-hour, weekly and Fable windows come first, in the same order as the rings. Every other window the tool reports follows, shortest first, so past the third bar the order can differ from the ring order. A no-clock allowance the dial does not ring can still show up here as a bar.

Each bar carries the window's name, "N% left", and when it turns over. For the weekly bar that is a countdown plus the weekday, date and clock time. For any other timed window it is a countdown to the second plus a clock time. A no-clock allowance says "no expiry", and a window with no end recorded says "no current window". Inside the track, the filled portion is what you used, the white **PACE** marker is where the clock is, and the hatched block between them is the gap. Underneath, chips read "62% used", "71% elapsed", and "−9 pts" or "+9 pts". The elapsed and points chips need a clock, and the points chip and the hatched block appear only once the gap rounds to a full point. A pool draws the fill, shows no PACE marker and no points, and does not invent one.

**30-DAY OUTPUT.** The band underneath, and it only appears when there is real hands-on activity in the last 30 days. The heading summarises what you got out of the tool: hours, conversations, projects, and a token snapshot where one exists. Below that, 30 daily bars of hands-on minutes, one per day. A day with no use is a dark hairline. Bar height is scaled to your 90th-percentile day, so one monster day does not flatten the month. A day above that cap is drawn full height with a white line on top, and its tooltip says it was capped for scale. Hover any bar for the date, hours and session count.

The bar colour is that subscription's verdict: green for keep, purple for review, cyan for upgrade, grey when there is not enough activity to judge it or the plan costs nothing.

**TRUE COST**, to the right of the bars, is money against output:

- **$/hr**: everything the plan cost you over the 30 days, divided by hands-on hours.
- **$/active day**: the same total, divided by the number of days you actually touched it.
- With no hours recorded, $/active day leads on its own.

These are the same two numbers Settings shows for that subscription, from the same dollars. The 30-day total is what the plan actually cost over those days, counted day by day on the calendar, so a plan you upgraded, downgraded or cancelled partway through is charged at each price only for its own days. An annual plan counts as its daily share of the year. If you configured a credit pack (a price for a number of credits), what you actually burned in the 30 days is priced at that rate and added on. Re-ups and credit purchases count on the day they happened, inside the 30-day window only. For a pay-as-you-go dollar wallet, the money that left the wallet counts, not the money that filled it. Otherwise the same dollars count twice.

The panel is grouped by subscription, not by tool. Two tools on one plan share one 30-day output and one true cost: Gemini and Google Flow on a single Google AI Pro subscription, for example.

### Multi-window tools

On Ultra you do not cycle between windows. Every window a tool reports is drawn at once, as a band on its dial, and again as its own bar in the side panel. Nothing is hidden behind a click.

The "1/2" and "2/3" counter is on the **menu-bar panel**, not here. That surface has room for one number per tool. It opens every row on the tool's 5-hour window, or on whichever window resets soonest if there is no 5-hour one, and clicking a row cycles to the next one, wrapping around. Nothing saves that choice. The gear's per-tool window setting changes what the menu bar itself prints, not what the panel opens on.

### When the stage is empty

If no dial draws, you get a short message in the middle of the stage, and it says which of the four situations you are in:

- Nothing is tracked yet. Open Settings and pick the tools you pay for.
- Every tracked tool is marked inactive.
- Tools are active, but no amount is recorded against any of them, so there is no total for a ring to be a fraction of.
- Or: no dials, rail full. That is not an empty screen. It tells you how many of those numbers are balances (which never draw rings), how many are missing a total, and how many sit on a tool with no plan cost recorded.

### Other things that happen without you

The screen re-reads its data every five seconds, and immediately when you bring the window back into focus or wake the machine. If a read fails, a red line appears at the top and the last good snapshot stays on screen rather than blanking.

---

## The menu bar

Tokenburn lives next to your clock. It does not need a window open to work.

### The strip next to the clock

The strip is a picture, not text. Tokenburn redraws it at least every 15 seconds, whether or not the panel is open.

Each tool gets a group of up to three marks, left to right:

`[logo] [NN%] [state glyph]`

| Mark | What it is |
| --- | --- |
| logo | The tool's own brand-colored mark so neighboring services stay distinct (Claude Code orange starburst, Claude Enterprise white starburst in an orange badge with a small `E` beside it, Antigravity blue `A`, ChatGPT white OpenAI knot). On a stale tool it stays full brightness. |
| `NN%` | How much of that tool's allowance is **left**, not how much you used, colored by its pace state. 82% means most of it is still yours. |
| state glyph | One character saying whether you are on track, colored by its pace state. |

The logo keeps its brand identity while the percentage and glyph carry the pace color, so you can tell which service is which and how it is pacing in one glance.

The number and the glyph describe the window you picked for that tool in the gear. The default is the 5-hour window. When the window you picked has no current reading, the strip falls back to the tool's most constrained reading rather than showing a dead `—`.

**Order is use-first.** The tool with the most room left sits on the left. The one closest to running out sits on the right, before the stale ones. Ties are broken alphabetically.

Only rate-limited tools appear here. Prepaid wallets and credit pools never do. Those live in the panel.

When the store is running with zero active dials (or before the first reading lands), the strip shows the Tokenburn mark alone so there is always something to click.

### The glyphs

| Glyph | Means | Colour |
| --- | --- | --- |
| `✓` | On pace. Your spend matches the clock. | green |
| `⚡︎` | Behind pace. You have paid for more than you are using. | cyan |
| `⚠︎` | Over pace. You are burning faster than the window resets. | purple |
| `⚠︎` | Use it or lose it. 75% or more of the window has run and more than half the allowance is still sitting there. | orange |
| `✕` | Empty. Nothing left in that window. | grey |
| *(none)* | Stale. No fresh reading. A hollow grey ring stands in for the glyph on the strip. | grey |

The same warning-triangle character carries two meanings. The colour is the difference: **purple means use is ahead of the clock, orange means most of the allowance is still there as the window nears its end.**

"On pace" allows a 20-point slack either side before it flips to `⚡︎` or `⚠︎`.

Pace needs a clock. The `most constrained` setting, and the fallback described above, show the window that binds tightest, and when that window has a clock it gets its pace like any other: ChatGPT's weekly cap reads the same glyph on the strip as in the popover. A reading with no elapsed-time clock behind it, a credit pool for example, can only ever report `✓` or `✕`.

### Stale tools on the strip

A tool goes stale when its feed stops reporting. On the strip it moves to the right-hand end and changes shape:

- The logo stays **full brightness**, so you can still tell which tool it is.
- Its last known percentage is shown **dimmed**, if there was one.
- A small **hollow ring** follows it.

A dimmed number is a number from the past. It is not a current reading.

### When the bar runs out of room

The strip takes a limited width of the menu bar. When your tools need more than that, pieces drop in a fixed order:

1. The dimmed percentages on stale tools go first.
2. Then all percentages go, leaving logos and glyphs.
3. Then stale logos go, leaving hollow rings.
4. Then the stale tools go entirely, whole live tools start going too, and a grey `+3` at the end counts everything that is not shown.

Tools are cut from the right, so the roomiest ones survive. A tool that is currently overflowing is never cut.

### What flashes

Exactly two things are allowed to interrupt you.

**Overflow, and it flashes.** When a tool's cap is pinned at 100% while your paid wallet is still draining, that tool's logo is replaced by the Tokenburn flame mark, and the mark pulses once a second: half a second dim, half a second bright. The percentage and glyph beside it hold still. It stops on its own within about 15 seconds of the cap resetting, on the next redraw. You do not dismiss it.

**A renewal coming due, and it does not flash.** A small orange Tokenburn mark is pinned inside the bottom-right corner of that tool's logo. It sits there steadily until you record a decision on that renewal in the app.

Both survive being hidden. If a tool is off the strip, because you unchecked it in the gear, because it is a credit pool, or because the bar ran out of room, and one of these fires, the mark rides alone at the end of the strip anyway.

Nothing else on the strip moves.

A due renewal also posts one macOS notification, once, reading something like *"Claude Max 20x renews Sep 10 · $200.00 / Decide in Tokenburn. Nothing is sent to Anthropic."* It never re-posts, even after a restart. The app checks that notifications are allowed before it sends one, but whether macOS then draws the banner (Focus, banner style) is out of Tokenburn's hands, so if no banner appears, check Notifications in System Settings.

### Clicking the strip

**Left click** opens the panel directly under the strip. Left click again closes it. Clicking anywhere else on screen closes it too, unless it is pinned.

**Right click** opens a three-item menu:

| Item | What it does |
| --- | --- |
| Open dashboard | Brings the full Tokenburn window forward. |
| Kiosk mode | Throws the panel full screen with large rows, as a wall display. The footer disappears while you are in it. Leaving full screen closes the panel and puts it back under the strip. Click the strip to reopen it at its normal size. |
| Quit Tokenburn | Quits the app and shuts down the local store it started. |

### The panel

The panel is a narrow column, exactly as tall as its contents. When there are more rows than fit, it scrolls.

Each row is one tool, in four columns:

| Column | What it is |
| --- | --- |
| Logo | The tool, in its own colours. There is no name text. Hover the row to see the name. |
| Two lines of text | Top line: what is binding right now. Bottom line: when it moves. |
| Glyph | The state of the window this row is showing, in that state's colour. If you changed this tool's window in the gear, the strip is describing a different window, so the two can differ. |
| Percent | How much is left. `—` means there is no reading. |

A stale row is dimmed as a whole.

What the two lines say depends on the row:

- **A rate cap:** the window's own name over its countdown, so `5-hour window` over `resets 2h 41m`. Other names you will see are `weekly cap` and `weekly cap · fable`. The countdown updates live: to the second once it is under an hour, to the minute above that, and to the hour once it is more than a day out.
- **A prepaid wallet or credit pool:** one line only, `$40.00` or `1240 credits`. There is no second line. Counts have no thousands separator.
- **A long credit window:** `1240 credits` over `refreshes Oct 12`, a counted allowance on a rate-limited tool that rolls over more than two days out.
- **A stale tool:** `stale · 3h ago` over one of three remedies: `visit <its usage page>`, `hit refresh (runs the helper)`, or `enter its balance in Settings` for a tool you added by hand, which nothing can feed on its own.
- **A window with no reading yet:** the window's name over what will feed it. For a tool Tokenburn holds a usage-page link for, that is `visit gemini.google.com/usage` or similar. For everything else it is `no reading: click to refresh`.

Rows sort themselves, in two bands. Rate caps fill the top band, credit pools the bottom one. Inside each band the roomiest sits first and anything stale or unreadable sinks to the bottom of that band. So a stale rate cap still sits above a live credit pool. There is no manual ordering in this panel.

Tools you have switched off in the gear are gone from this list too.

### The window badge

Some tools meter you two ways at once, a 5-hour window and a weekly cap for example. Those rows carry a small boxed badge like `1/2` or `1/3` next to the top line.

**Click anywhere on the row except the logo to cycle windows.** The percentage, the glyph, the two lines and the badge all switch to describe the next window. Keep clicking to come back around.

Two things to know:

- This is a look, not a setting. It lasts until the panel reloads, and it **does not change what the menu bar shows**. The strip keeps showing whatever window you picked in the gear.
- If the row is stale, or has no reading and Tokenburn holds a page link for it, clicking opens that page instead of cycling.

### Clicking a row's logo

Clicking the logo, rather than the row, opens that tool in your normal browser and refreshes it.

- The page is the tool's usage page when Tokenburn knows one (Claude Code opens claude.ai's), otherwise its main page (ChatGPT opens chatgpt.com). A stale row opens the page that re-feeds its dial instead. For an extension-read tool, being logged in and loading the page is what feeds the dial.
- The background helper also runs, and the panel re-queries.
- A tool you added by hand, with no site Tokenburn knows, opens nothing; the click only refreshes.

### The header buttons

The Tokenburn wordmark sits at the top left. The controls run left to right at the top right of the panel:

**Updated stamp.** Blank most of the time. It appears only after you press refresh, and reads `updated just now`, `updated 4m ago`, and so on. It never claims a refresh you did not ask for.

**Gear, for settings.** It turns orange while the settings list is open. See below.

**Pin.** Hollow outline means unpinned. Filled orange means pinned.

- Unpinned, which is the default: the panel hides the moment you click away.
- Pinned: the panel stays open. It becomes a small always-on-top window, and you can drag it anywhere by its header. Click the pin again to release it. It does not vanish at that moment, it goes back to hiding on the next click-away.

Pinning survives a restart as a preference, but a pinned panel does not appear by itself at launch. Click the strip once to bring it back.

**Refresh.** The arrow spins for about six tenths of a second. Behind it, four things happen:

1. The local helper runs, which re-reads the tools fed from files on your Mac.
2. The usage pages Tokenburn holds a direct link for open in your browser, one after another. That is a short list, so expect one or two tabs, not one per tool. Prepaid wallets, credit pools, and anything fed from your Mac are skipped here.
3. The panel re-queries the store immediately.
4. It queries once more six seconds later, to catch readings the page visits produced.

It does not scrape anything itself and it does not type anything into those pages. Loading them while you are logged in is the whole mechanism.

### The gear

The gear replaces the rows and the footer with a settings list, one line per tool. Both come back when you click it again.

Each line has three parts:

| Part | What it does |
| --- | --- |
| Tool name | Every tool you have, listed. Nothing disappears from here. |
| Window dropdown | **This is the menu bar default.** `5-hour`, `weekly`, or `most constrained`. Default is `5-hour`. A tool with neither a 5-hour nor a weekly window, which means a credit pool, has nothing to pick and shows the word `credits` instead. |
| `show` checkbox | Unchecked removes that tool from the menu bar **and** from the panel's row list. The line stays here so you can put it back. |

Either change takes effect at once. The strip is redrawn as you change it.

If you uncheck everything, the panel says *"All tools hidden: use the gear to show them again."*

Below the tool list is a short note about tools and API keys. It is a description of where new sources come from today, not a control.

### The footer

**Tray mode.** A dropdown with four values: `icons`, `percent`, `constrained`, `icon-only`. Your choice is saved and the strip is redrawn when you change it. In the current build the strip is drawn the same way for all four, so changing this does not change what you see in the menu bar. Use the gear's window dropdown to change the strip.

**Wake stale web dials on launch.** Off by default, and off until you tick it.

Ticked, it changes what happens the next time you open Tokenburn. On the first load of data, every stale web-fed tool's page opens once in your browser, so the extension can re-feed them. Only web-fed tools. Prepaid wallets and credit pools are skipped, and so is anything fed from your Mac, because a web page does nothing for those. It fires once per launch, never twice. This is a top-up at launch, nothing more. The extension already re-opens the Gemini and Google Flow usage pages hourly on its own.

**Kill all.** Force-quits and relaunches Tokenburn.

### Empty and disconnected states

If no tool has reported anything, the panel says *"Nothing tracked yet. Open the dashboard, go to Settings, and add the tools you pay for."*

If the panel cannot reach your local store, it shows a disconnected notice until the store starts answering on `http://127.0.0.1:6601`.

---

## Settings: the ledger

Ultra is the dashboard. Settings is the ledger behind it, organized into three sub-tabs at the top of a locked outer frame (zero rubber-band bounce; only the list inside scrolls): **Active**, **Add a tool**, and **Archive**.

A "row" is a subscription, not a tool. If one charge covers two tools (a Google plan covering Antigravity and Google Flow), they share a row and name the bundled sibling (`+ Google Flow`).

Before you have tracked anything there is no row list to speak of, so Settings opens straight onto **Add a tool**, which is where the setup guide's "Open Settings" is sending you. The headroom note appears with your first active tool.

### What each row shows

Each lane carries a thin stripe down its left edge in that tool's brand colour, a compact layout with cozy breathing room, and five zones across:

| Zone | What you see |
| --- | --- |
| Mark + identity | The tool's logo, plan label (naming bundled siblings like `+ Google Flow`), feed freshness (`Auto-fed · 3m ago`), and billing channel (`Provider direct`). A tool with no logo file shows a two-letter monogram in its brand colour. |
| Cost + Renews | The billed price and renewal line: `renews Sep 24`, or `renewal not set`. |
| 30-day heatmap + live windows | A 15x2 30-day activity heatmap beside **live resetting quota window bars** (`5-hour`, `Weekly`, `Partner`, `Fable`) when reported, plus hours/conversations/projects or credit balance + runway. |
| True Cost / Plan Cost | Dollars per hands-on hour, with dollars per active day under it, both from what the plan cost over the last 30 days. With no hours recorded, dollars per active day leads on its own. A credit tool shows **Plan Cost** instead: the plan's price per month as billed. |
| Edit | Right-aligned **EDIT** button to open the five-tab drawer in place. |

The freshness line under a credit balance is one of these:

| Line | When |
| --- | --- |
| `refreshes Oct 3` | The pool has a reset date. |
| `no expiry: safe` | The balance never expires. |
| `stale: visit to refresh` | The reading is old, and a visit to the tool's site can refresh it. |
| `stale: enter its balance in Credits` | The reading is old on a tool you added yourself. Nothing can fetch it for you, so you type it in. |
| `no reading yet` | Nothing has ever been read for this pool. |
| no line at all | There is a current reading and no reset date. Nothing to say. |

Two extra marks can appear on the logo:

- A **purple pulsing ring** around it means that tool is over budget and is not on your Ultra dashboard. It can only appear once you have saved an Ultra placement list. While Ultra arranges itself, nothing is off it.
- The **Tokenburn flame mark**, lower right, means a renewal review is waiting. Reviews open seven days before the renewal date. Click the mark to open this row's drawer. It is the only mark on the row that is clickable.

### Verdict marks and colours

The mark sits at the upper left of the logo. It is a label, not a button. The verdict also colours the 30-day bars, the activity ring and the cost figure.

| Verdict | Bars / cost colour | Meaning |
| --- | --- | --- |
| keep | green | Used on eight or more of the last 30 days, or pushed near its ceiling. It earns its price. |
| review | purple | Used on three days or fewer, and never above about 60% of a window. A cheaper tier likely covers you. |
| upgrade | cyan | Heavy use **and** buying credits on top. The tier is the constraint. |
| free | grey | No cost recorded. |
| collecting | grey | Not enough measured use yet to judge. Nothing is being claimed about this plan. |
| cost-needed | not shown | A paid credit plan with no dollar price set. |

On a credit-metered row the verdict colour appears nowhere. There are no bars, there is no ring, and the Plan Cost figure is grey.

Under the list sits the rule the verdicts follow: headroom is never waste, so "review" needs barely-used **and** never-near-the-ceiling, on data Tokenburn trusts. Hours and conversations come from your local session logs.

### Reordering rows

Press and drag the **⠿ handle** at the far left of a row. Dragging anywhere else on the row does nothing. The dragged row goes half-transparent; the row you are hovering over gets a cyan outline. Release to drop the dragged row into that position.

The order is saved in this browser only. It does not sync to the database or to another machine, and it does not change Ultra's order. That is set separately, lower down the page.

### Opening a row: EDIT

Click **EDIT**. The row expands to fill the screen, the other rows are hidden, and a drawer opens below the header. The button becomes **CLOSE**. Closing returns you to the list at the scroll position you left.

The drawer always opens on **PLAN**. Whatever tab you were last on, opening a row starts you on Plan again.

Five tabs:

| Tab | For |
| --- | --- |
| PLAN | The charge itself: which plan, what it costs, when it renews, bundled tool toggles (`Deactivate` / `Restore`), and the decisions you make about it. |
| CREDITS | The balance in a credit, dollar, percent, or minutes pool, and dated top-ups you paid for. |
| TIMELINE | Everything dated that has happened to this row. Read-only. |
| NOTES | Your own written record. |
| ALSO REPORTED | Extra fields reported by the helper or captured by the extension's **Capture this page**, with one-click **Track** / **Ignore** controls. |

If a plan write to the server fails, a red banner appears at the top of the open row. What you typed is kept.

### PLAN tab

The band across the top holds the plan's fields:

| Field | What it does |
| --- | --- |
| plan | Pick a catalog plan, or `pick a plan…` to clear it. Picking one fills in the price and names the plan for you. |
| name | Only appears when no catalog plan is selected. What you call this charge. Renaming does not record a price change. |
| price | The amount, per month or per year depending on the cycle. Under it, a small line saying where the number came from: `catalog price`, `your price`, or `your price · catalog says $X` in orange when the two disagree. |
| cycle | **MO**, **YR**, or **Prepaid**. YR is only available when the catalog publishes a yearly price for the plan you picked, so it is also unavailable while no catalog plan is selected. |
| via | Where the charge actually lives: **Provider**, **Apple App Store**, **Google Play**, or **Work / expensed**. It decides where a renewal review sends you to cancel. |
| start | The date it last billed. This is the anchor the renewal date is calculated from. Without it, no renewal is scheduled. |

On a row Tokenburn has not written to the database yet, this band is not complete. **Renew**, **Downgrade** and **Cancel** do not appear at all, `via` is greyed out, and the price has no provenance line under it. Saving a plan on that row creates the record, and they appear.

**How a change is saved.** Typed fields (name, price) save as you type into local storage, then send to the server when you click away. Everything else (plan, cycle, via, start) sends immediately. Nothing you type is lost if the server write fails.

**The change-or-correction question.** If you alter the price, cycle or plan on a row the server knows about, a cyan block appears at the bottom of the tab: *A plan change* or *Fixing a wrong number*. Nothing reaches the server until you answer. A plan change starts a new period from today, so every past day keeps the price it was actually billed at. A correction rewrites the current period, and every figure derived from the old number is recalculated.

**Renew / Downgrade / Cancel**, on the right of the band:

- **Renew** records that you are keeping the plan through the next renewal. The renewal mark stops appearing for it.
- **Downgrade** records the intent. Once the row reloads its data, a restate block appears under the band asking for the new plan, price and effective date. Apply writes it from that date forward; Later keeps the decision and leaves the ledger alone.
- **Cancel** arms a confirm step: **End it** or **Keep**. End it stops the charge from today and closes its period. Nothing is deleted. Every day before today keeps its cost, every day after reads zero. An ended plan shows `ended <date>` and a **Reactivate** button in the same place.

Renew and Downgrade are unavailable until Tokenburn has raised a renewal review for the upcoming renewal. It raises one for every active plan that has a start date, every time the page loads its data, so in practice an unavailable button means no start date is set. The tooltip says that. A prepaid plan has no billing cycle and so never gets a renewal date, which leaves both buttons unavailable there too.

None of these buttons contact the provider. You still cancel or change the plan on the provider's site, or, for an App Store charge, in iOS Settings → Subscriptions.

When a renewal review is due, a block with a faint orange wash and an orange stripe down its left edge sits above the band: the verdict, the arguments for and against in plus/minus lines, and **Keep / Upgrade / Downgrade / Cancel**. If the renewal date has already passed and you never answered, the stripe is purple and the block says `to decide`.

**Plan history**, under the band, appears once there is more than one period or a closed one. It is a horizontal chain: each segment is a stretch of time at one price, the open one outlined in cyan and tagged `OPEN`. The line under it reads `one open period · no gaps · no overlaps` when the chain is sound, and turns red naming the fault when it is not.

### CREDITS tab

One band per credit pool: the pool's name, **available credits** (the big field, outlined in orange), the per-cycle **grant**, and the **resets** or **rolls to** date. Grant and date are both marked optional. Each field saves when you click away, and only if you changed it; the band shows `saving…` while the write is in flight. A bar to the right draws the balance against the grant, or, with no grant recorded, as one full track carrying the number.

If the balance you type is **higher** than the last reading, a cyan block asks: *The plan refilled* or *I topped up*. The new balance is already saved either way. The question is only what the rise was. A refill costs nothing. A top-up is money, and this screen does not know its price, so it records without one and shows as "cost not set" until you add it.

Below that, **add credits**, a dated top-up: **cost** (required), **value** (optional, how many credits the money bought), **date**. Then **Add**. Cost must be a number greater than zero and the date must be set. Value is optional, but if you fill it in it has to be greater than zero too. One message appears under the band at a time, in red. This section is hidden for pools that cannot be bought, such as credits bundled into a plan.

A row with no pool at all says so, and still lets you record purchases.

### TIMELINE tab

A read-only list, newest first. Each entry is tagged:

| Tag | What it is |
| --- | --- |
| PLAN | A stretch at one price. The open one is labelled `current`; closed ones say `until <date>`. |
| CREDIT | Credits granted or bought, with the amount and what was paid. |
| MONEY | Dollars, either a purchase or a dollar-denominated grant. |

Nothing here is typed directly. Every line came from something you did elsewhere on this screen.

### NOTES tab

A box, a **Save** button, and dated entries underneath, newest first. Save is unavailable while the box is empty. Each saved note is stamped with today's date and cannot be edited afterwards. You add another. Notes live in this browser only.

### Customizing Ultra layout (in-place on Ultra)

Ultra layout editing lives directly on the **Ultra** tab via the **Edit layout** button in the header (there is no separate Stage/Rail table in Settings). While editing:

- Drag dials on the Stage or rows on the Rail to reorder them immediately.
- Click `⇄` on a dual-capable pool to move it between Stage and Rail.
- Click `✕` to hide a tool from Ultra; hidden active tools appear in the bottom dock (`Hidden: + Tool`) so you can bring any of them back in one click.
- Press **Reset to auto** in the header to hand layout back to automatic mode, or **Done** / `Escape` to finish.

### Archive

Canceled subscriptions move out of the top active list and off Ultra into the dimmed **Archive** section at the bottom of Settings. Every archived row retains its full Timeline and Notes, can still be opened with **Edit**, and can be restored with one click on **Reactivate**.

### Add a tool

At the top of **Add a tool**, **Find my tools** scans this Mac (without reading file contents) for installed CLIs (`claude`, `~/.claude-enterprise`, `codex`, `agy`, `cursor`, `windsurf`/`devin`, `gh`, `opencode`, `wrangler`, `supabase`) and saved helper API key names, putting **Add** beside anything not tracked yet.

Below it is a grid of 28 preset cards headed by the count of untracked and already-tracked tools, plus **+ Custom tool** for anything not in the catalog. Click a card to open its form:

| Field | What it does |
| --- | --- |
| Plan | A catalog plan, or `Custom: no catalog plan`. |
| Name it | Appears only for a custom plan. |
| Price | Shown as a fact when the catalog knows it, with **I pay a different price** to make it editable. |
| Billed | **Monthly**, **Yearly** or **Prepaid**. Prepaid means no recurring price. You fund it from Add Credits afterwards. |
| Last billed | The date, or tick **don't know**. Without it, no renewal reviews are raised for this charge. |
| Billed through | **Provider**, **Apple App Store**, **Google Play** or **Work / expensed**. |

The submit button is named after the tool: **Add Gemini**, not just Add. It stays unavailable until **Billed through** is chosen. Nothing is preselected there, because a wrong answer misdirects the renewal card that tells you where to go and cancel. You can correct it later in the row’s PLAN tab, under **via**. A blank name also holds it back.

Tools you already track appear dimmed with a check, in **Already tracked**. There is no stop-tracking control there; ending a charge is the Cancel button in that tool's own row.

After adding, the dial appears once something feeds it: a helper tick, or a visit to the tool's site with the extension installed.

### + Custom tool

For a platform Tokenburn has never heard of, click **+ Custom tool** in Settings → Add a tool.

You can feed it manually in Settings → Credits, or open its signed-in usage page in Chrome and use **Capture this page** + **Track** (under **Also reported**). Seven fields:

| Question | What it decides |
| --- | --- |
| What is it | The name. It is the only thing identifying the tool. It cannot match a preset or a tool you already have. |
| How many you get / have | The number. Without it there is no dial to draw. The label reads "get" once a refill date is set, "have" while it is empty. |
| Who bills you | The provider the charge is filed under. Required. |
| Of what | credits, tokens, requests, messages, minutes, dollars or percent. |
| Refills on | The next refill date, read as a monthly cycle. Leave it empty if the balance never refills. |
| Price | What it costs. Optional. |
| How often it charges | **Once**, **Monthly** or **Yearly**. Required once there is a price above zero, so the cost is counted instead of reading as free. |

Set a refill date and one more choice appears: **What's left is gone** or **What's left carries over**. Use-it-or-lose-it pools get warned about; carry-over pools do not.

Under the fields, **What gets created** shows the row in one plain sentence before anything is written, with the derived shape spelled out on the line below it. If you left the refill date empty, the number you typed is recorded as the balance right now and the dial reads immediately. If you set one, no reading is recorded. Type the balance in later.

The submit button is named after what you typed (for example "Add Freepik", not "Add"). Press it and any problems appear as a list just above it. The field that caused each one is outlined in purple, but the message is in the list, not beside it. If the name matches a preset, the message says so and points you back up to the picker, where the tool can be fed automatically.

### Where things are saved

| Thing | Where |
| --- | --- |
| Plan, price, cycle, billing channel, start date | Server, with a local draft kept so a failed write loses nothing |
| Credit balances, grants and purchases | Server |
| Renewal decisions and plan periods | Server |
| Ultra placement | Server |
| Row order in this list | This browser |
| Notes | This browser |

---

## Where the numbers come from

A dial only ever shows a number that something wrote into your store. There are three writers: the **helper** (a small program on your Mac), the **browser extension**, and **you**, typing a balance in Settings. Nothing polls you from the cloud. There is no Tokenburn account and no Tokenburn server.

### Which dial is fed by what

| Dial | Written by | What has to be true for it to update |
|---|---|---|
| ChatGPT, weekly cap, credits, and reset credits | Helper, asking the `codex` CLI (`account/rateLimits/read`; Codex logs in `~/.codex/sessions` as fallback) | The helper is scheduled and `codex` is signed in. Usage on the web, in Work, live `codex credits`, and Reset Credits show at the next refresh |
| ChatGPT, usage credits | You, in Settings | Nothing. You type the balance |
| Claude Code & Claude Enterprise: 5-hour window, weekly cap, weekly cap · Fable, extra allowance | Helper, by asking the `claude` command-line tool for your usage (`~/.claude` and `~/.claude-enterprise`) | The helper is scheduled, and `claude` is installed and signed in on this Mac. If it is signed out, Claude Code's 5-hour and weekly windows fall back to an estimate from your local session logs, while Fable reads "not read since" with `claude auth login` as the fix; `~/Library/Logs/token-tool-helper.log` records every run. |
| Antigravity: Gemini 5-hour/weekly, Partner models | Helper, reading `agy usage` when installed | `agy` CLI installed and signed in; otherwise editable in Settings → Credits |
| Gemini: 5-hour window, weekly cap | Extension, reading `gemini.google.com/usage` | The extension is installed and connected. Its hourly wake does the visit for you |
| Google Flow, monthly credits | Extension, reading the Google One AI activity page | Same as Gemini |
| HeyGen, credits | Extension, reading the credits panel on `app.heygen.com` (plus **Capture this page**) | **You open that page yourself.** The hourly wake does not cover HeyGen |
| Agent Opus, recurring credits | Extension, reading the figure Opus labels "Recurring credits" on `clip.opus.pro` | **You open that page yourself.** The hourly wake does not cover Agent Opus. This reader has not been watched filling from a logged-in page |
| DeepSeek, Runway, Mistral, Grok, Kling via fal.ai, Cursor, GitHub Copilot | Helper, calling the provider's own read-only billing API | You put an API key or fine-grained PAT in `local-config.json` (tested against documented reply fixtures, not yet live keys; see "Giving the helper API keys" below) |
| Perplexity API, Suno, ElevenLabs, Midjourney, Luma, Recraft, Descript, OpusClip, Replit, Windsurf, v0, Supabase, Cloudflare | You, in Settings (or **Capture this page** + **Track**) | No built-in reader ships yet; manual fields accept credits, dollars, percent, and minutes |
| Anything you added with **+ Custom tool** | You, in Settings (or **Capture this page** + **Track**) | Capture this page binds directly by bucket id with no code change |

Two things worth fixing in your head now: the extension does **not** read Claude, and it does **not** read chatgpt.com. Those dials come from the `claude` and `codex` CLIs, through the helper.

If you never install the helper, helper-fed windows stay empty until a reading arrives; manual editing in Settings → Credits supports credits, dollars, **percent**, and **minutes** pools.

### The helper

The helper is a script that runs on your Mac every few minutes and posts what it finds to your store. For ChatGPT it asks the `codex` command-line tool for your account's live limits through a read-only usage call that runs no model turn and costs nothing; Codex's session logs are the fallback. For Claude Code and Claude Enterprise it asks the `claude` command-line tool for your usage, which makes one call to Anthropic's usage endpoint and costs nothing. It opens no browser. If you give it API keys it also polls those providers' documented read-only billing endpoints (Perplexity has no shipped API poller).

**Install it.** The "Set up Tokenburn" card on the dashboard has step 2, "Install the helper", with a command and a **copy** button. It looks like this, with the path filled in for your machine:

```
cd /path/to/helper && ./schedule/install.sh 300
```

Paste it in Terminal. `300` is the interval in seconds, so the default is **every 5 minutes, plus once at login**. Pass a different number for a different interval.

Two requirements. Node must be installed on the machine, or there is nothing to run the helper with. And you must be running Tokenburn from Applications, not from the mounted disk image: the schedule records the exact folder it was installed from, and a disk image disappears when you eject it. If you are on the disk image, step 2 says so and gives you no command.

**Check it is alive.** While the "Set up Tokenburn" card is still on screen, step 2 reads "Scheduled" once the helper is installed. That card is there until all three of its steps are done: a tool tracked, the helper scheduled, one reading landed. If one of those stops being true, say you unload the helper, the card comes back. So on a working install, check from Terminal:

| Check | What it tells you |
|---|---|
| `launchctl list \| grep com.tokentool.helper` | A line means the schedule is loaded |
| `tail -f ~/Library/Logs/token-tool-helper.log` | Every run logs what it wrote, or why it wrote nothing |

**Stop it.** In the same folder the install command used: `./schedule/uninstall.sh`. That removes the schedule. It touches nothing in your store.

**If it stops.** Nothing breaks and nothing is deleted. The Claude Code and ChatGPT dials keep showing their last reading, then mark themselves stale, and the stale note tells you to hit refresh.

Refresh does two things on the spot: it runs the helper, and it opens that tool's usage page in your real browser so the extension can read it. The provider logo in the middle of every Ultra dial is that button, and on the credits strip the tool icon does the same job for any dial carrying an asterisk. The app also runs the helper by itself when it loads and finds any dial stale, at most once every two minutes. All of this is the desktop app. Opened in an ordinary browser tab, refresh cannot start the helper.

**What the helper reads for Claude Code**, in order of preference: the `claude` tool's own usage answer (the real number from Anthropic, and the only source that sees the Fable weekly cap), then `~/.claude/rate_limits.json` if you have a terminal status line writing it, then an estimate rebuilt from your Claude Code transcripts. The last one is an estimate and is labelled as one internally. If `claude` is not installed or not signed in, you fall down that list without being asked.

**Giving the helper API keys.** Open `~/Library/Application Support/Tokenburn` in Finder (Go → Go to Folder, and paste it). The app leaves a `local-config.example.json` there. Copy it to `local-config.json` in the same folder, delete what you do not need, and put each key under `apiKeys`. The next helper run uses it. If a provider rejects a key, the helper log names the provider and the error. Running from the project source, the file is `helper/local-config.json` instead.

### The browser extension

The extension is Chrome only, and it is not in the Chrome Web Store, so you load it yourself. The app keeps a copy at `~/Library/Application Support/Tokenburn/extension`. In Chrome: `chrome://extensions` → Developer mode → Load unpacked, then press ⌘⇧G in the file dialog, paste that path, and choose the folder. The dashboard shows the same path with a **copy** button, on a card of its own headed "Paying for Gemini, Google Flow, HeyGen or Agent Opus?" (it is not part of the three-step "Set up Tokenburn" card, and it does not disappear when those steps are done). It appears whenever a pool that expects the extension has gone a day without a reading from it, and hides itself once one lands. After you update the app, press the reload arrow on the extension's card in `chrome://extensions`: the update replaces the folder, and Chrome keeps running the copy it read last.

Then open its **options** page and press **Connect to Tokenburn on this Mac**. Chrome asks permission to reach `http://127.0.0.1:6601`; that permission is how it reaches your store and nothing else. Tokenburn.app has to be open when you press it, because the app is what runs the store.

It ships four readers, one per site:

| Site it reads | Dial it fills |
|---|---|
| `gemini.google.com/usage` (also inside Google One pages) | Gemini, both windows |
| `one.google.com/ai/activity`, and `labs.google` | Google Flow, monthly credits |
| `app.heygen.com` | HeyGen, credits |
| `clip.opus.pro` | Agent Opus, recurring credits |

If you added Agent Opus by hand with "Add anything" before it was in the picker, that copy cannot be fed. Add it from the picker to get the one the extension fills.

Each reader takes the number off the page whenever that page is loaded in Chrome, whether or not you are looking at it. It changes nothing on the page and types nothing into it.

**The hourly wake.** Gemini and Flow publish their numbers only on a page, and you would have to keep visiting for the dials to stay current. So once an hour the extension opens **two** URLs, the Gemini usage page and the Flow credits page, in a background tab that is never focused and closes itself about 20 seconds later. Nothing is typed, no chat is created, nothing is sent. This is on by default. The options page has the toggle ("Open brief background tabs hourly to refresh visit-fed dials") and one line saying whether the last refresh worked.

HeyGen is not on that list, and neither is Agent Opus. Those dials update when you happen to have their page open, and otherwise you type the balance.

An exclamation badge on the toolbar icon means the extension has something to tell you: not connected, or the store unreachable. Open the options page to read it. The toolbar popup's refresh button fires the wake immediately.

At the bottom of the menu-bar popover there is also **wake stale web dials on launch**, off by default. Turn it on and, once per app launch, Tokenburn opens the site of each stale dial that has a site worth opening, so the extension can re-read it.

### Typing a number in yourself

Settings → the tool's row → **Edit** → the **Credits** tab. Type the figure next to "available credits" (or the corresponding balance field for dollar, **percent**, or **minutes** pools) and click out of the field. It is saved as a reading like any other, marked as yours.

Manual balance entry works for credits, dollars, percent, and minutes pools, as well as any custom tool you added with **+ Custom tool**.

- A hand-typed dial **never goes stale**. You said what it was; the app does not pretend to doubt you.
- A dial nothing has ever fed is a different case. It reads "stale · never" until the first number lands, which is honest rather than broken.
- If the number you enter is higher than the last one, you are asked whether the plan refilled or you bought a top-up. The two mean opposite things for cost, and nothing on hand can tell them apart.
- On the Ultra screen's credits strip, an asterisk marks the dials that refresh themselves, and those icons double as refresh buttons. No asterisk means that number is yours to keep current.

### Feeding a tool you added yourself

The helper and the extension's built-in readers only know the tools in the picker. A tool made with "Add anything" is one none of them has heard of, so by default you keep it current yourself, and its stale note points you at Settings.

There is a way to feed it now. Open its usage or billing page in Chrome, open the extension, and press **Capture this page**. Pick the tool and press **Save**. The numbers the page showed appear under **Also reported** for that tool; press **Track** on the one you want, and from the next capture on it is that dial's reading. The page stays on manual refresh unless you choose a timer for it under **Captured pages** in the popup.

If the thing you want is already in the picker, add it from the picker rather than by hand. That is the difference between a dial that fills itself and one you feed. Check the table at the top first, though. Several presets in the picker have no reader behind them yet, and Capture this page works for those too.

### The store behind all of it

Your data lives in a Postgres database compiled to WebAssembly (PGlite) that runs inside Tokenburn itself, against a folder at `~/Library/Application Support/Tokenburn/pgdata`. There is no Docker to install, no hosted service, no account, and no key to paste anywhere.

One consequence matters day to day: **that database runs only while Tokenburn.app is open.** The app starts it on launch and stops it on quit. A helper tick or an extension capture that happens while the app is closed has nowhere to land, and the reading is skipped rather than queued. Both retry on their own schedule, so leaving the app open is the whole maintenance story.

### When a dial says "stale"

Stale means nobody has written a reading for that tool lately. It does not mean the number is wrong, and it does not mean anything is broken. The app keeps showing you what it last read, with the time it was read, rather than going blank.

The rule is about the **tool**, not the dial: **everything a tool owns reads stale together, once nothing has written to any of its dials for three of its expected check-ins in a row.** An idle 5-hour window never flags a tool whose weekly feed is still arriving. The helper checks in every 5 minutes, so its dials read stale about 15 minutes after it stops. A page-fed dial is expected hourly, so it tolerates three hours.

| Fed by | Writes a reading | When you will actually see "stale" |
|---|---|---|
| Helper (Claude Code, ChatGPT weekly cap) | Every 5 minutes, and at login | Only once the helper has really stopped, since three ticks have to be missed |
| Extension (Gemini, Flow) | On the hourly wake, and any time the page is loaded | Only after three hourly wakes in a row are missed: Chrome closed, signed out of Google, or the hourly refresh switched off |
| Extension (HeyGen) | Any time you have the page loaded | Three hours after you last had the page open |
| You | When you type it | Never, once a number is in |

The remedy is written into the row. A helper-fed dial says to hit refresh, which runs the helper. A web-fed dial gives you the link to the page that carries the number. A dial you made with "Add anything" tells you to enter its balance in Settings.

One case gives you bad advice: a catalog preset that has no reader yet. Its row will point you at the tool's website, or tell you to run the helper, and neither can fill it. Type the balance in Settings instead.

---

## Renewals

Tokenburn watches the dates your paid plans re-bill, warns you before the charge, and records what you decided. It never talks to the provider. Cancelling, downgrading and upgrading still happen on their site (or in iOS Settings). Tokenburn keeps the book.

### What raises a renewal review

Every subscription you track carries one stored date: **last billed**.

You set it when you add a tool from the catalogue picker, in the field called **Last billed**. You can change it later in Settings, in the drawer's Plan tab, under **start**.

The **Add anything** form never asks for it. A tool added that way starts with no date and raises no renewal review until you fill in **start** on its Plan tab.

From that date and the billing cycle, Tokenburn counts forward whole periods to the next renewal, then raises two reviews for it:

| Review | Comes due |
| --- | --- |
| 7-day | 7 days before the renewal date |
| 1-day | 1 day before the renewal date |

Both reviews are created as soon as the app refreshes its data, so the Plan tab's **Renew** and **Downgrade** buttons work even before a review comes due. "Due" is what puts a mark on screen and sends a banner.

A review comes due at midnight UTC, so in US time zones it surfaces the evening before.

No review is raised when:

- You ticked **don't know** for the last-billed date, or never set one.
- The billing cycle is set to none (**Prepaid** in the catalogue picker, **Once** in + Custom tool). A prepaid wallet has no recurring charge.
- The subscription is ended.

If the renewal date moves (you edit the plan, restate it, a scheduled change lands, you reactivate), reviews already raised for the old date are retired on the next refresh. No mark, no banner. Reviews for a date that has already arrived are never retired; they stay and read **to decide**.

### Where the mark shows up

One orange Tokenburn flame mark per subscription, in the same shape everywhere. Two reviews for one charge still produce one mark; the more urgent one wins.

| Surface | What you see | Click does |
| --- | --- | --- |
| Ultra dial | Flame mark at the bottom-right of the dial | Opens Settings with that subscription's drawer, on the Plan tab |
| Ultra pool ring | Same mark, bottom-right of the ring | Same |
| Credit rail | Smaller mark on the corner of the tool's icon; only the first row of a tool wears it | Same |
| Settings row | Mark beside the tool icon in the row hero; the hero also prints "renews Sep 30" | Opens the drawer on the Plan tab |
| Menu-bar strip | Small flame pinned inside the bottom-right corner of the tool's logo | Left-clicking anywhere on the strip opens the popover; clicking again closes it. The flame is not its own target: the whole strip is a single image, so there is nothing to aim at |

On the strip, if the tool has no logo showing (you hid it in settings, or it did not fit the bar), the flame rides on its own at the right-hand end. A display preference cannot hide a renewal that is due.

The strip flame for a renewal does **not** blink. A flashing Tokenburn mark that has replaced a tool's logo is the overflow alert, a different thing meaning a capped allowance while a paid wallet is draining.

Overdue looks identical on the strip. In the app, the mark's tooltip reads "overdue" instead of "due", and the decision block turns purple and adds **to decide**.

### The macOS notification

The menu-bar side of the app runs from launch whether or not you have opened the popover, and it posts the banners.

- **Title**: the plan, the date, the price. For example `Claude Max 20x renews Sep 10 · $200.00`.
- **Body**: `Decide in Tokenburn. Nothing is sent to <provider>.` The provider is whoever is recorded as billing that subscription, so a Claude plan reads "Nothing is sent to Anthropic." For a tool you added yourself, it is the name you typed under **Who bills you**. With no provider recorded it falls back to "the provider".
- **Once per review.** Two reviews per renewal means at most two banners: one a week out, one the day before. Posting is recorded in the database, so restarting the app never re-posts one you have already had.
- The first due review raises macOS's one-time request to allow notifications from Tokenburn. Its banner waits for your answer: choose Allow and it appears within about 15 seconds. Choose Don't Allow and you get no banners; the marks still appear, and due reviews post if you later turn Tokenburn's notifications on in System Settings.
- Clicking the banner is not promised to open anything. Open Tokenburn yourself.
- If the app is closed when a review comes due, the banner fires on the next launch. Several waiting reviews post oldest-first.

### What clears a mark, and what does not

**Clears it:** recording a decision. That is the only thing you do that clears it.

**Also clears it:** the renewal date moving, so the review no longer belongs to any upcoming charge. That is automatic and future-dated only.

**Does not clear it:**

- Opening the popover, the drawer, or the Plan tab.
- Receiving or dismissing the macOS banner.
- The renewal date passing. The mark stays and the review reads **to decide** until you answer it.
- Quitting and relaunching.
- Ending the plan with **Cancel → End it** on the Plan band. That closes the charge but records no decision, so a mark already up stays up. The **Cancel** button inside the renewal block does both.

### The decisions

When a review is due, a **Renewal to decide** block heads that subscription's Plan tab. It shows the price, the renewal date and days remaining, a verdict pill, and plus/minus signals drawn from your measured use (hours, active days, credit you bought on top of the plan, quieter plans you pay for alongside it). With too little measured use behind the plan, it says so rather than arguing either way. Then four buttons.

| Button | What it records | What else happens |
| --- | --- | --- |
| **Keep** (**Renew** on the Plan band) | keep | When the renewal date actually arrives, the last-billed date rolls forward one cycle and the next pair of reviews is raised |
| **Upgrade** | upgrade | On the next refresh a restate step appears under the plan band, asking for plan, name, cycle, price and effective date |
| **Downgrade** | downgrade | Same restate step, defaulting to the next cheaper plan in the catalogue |
| **Cancel** | cancel | Asks you to confirm with **End it**; that ends the plan in Tokenburn from today and closes its period. Nothing is deleted and **Reactivate** undoes it |

**Upgrade** lives only in the renewal block. The Plan band below it carries **Renew**, **Downgrade** and **Cancel**. Renew and Downgrade there are greyed out when the charge has no renewal date set, because there is no review to record against.

Answering once answers both reviews for that renewal, so the 1-day review never asks a question you already settled. The Plan band then shows the record, for example `Sep 30 renewal: renew recorded`.

The restate step after an upgrade or downgrade writes Tokenburn's own ledger so your cost history stops charging the old price. A future effective date schedules the change and the ledger rolls on that day. **Later** keeps the decision and leaves the restatement for the Plan tab whenever you get to it.

### Tokenburn never contacts the provider

Recording a decision does nothing to your subscription. No cancellation, no plan change, no message, no charge. Every confirmation in the app names the provider and says so: a recorded keep reads "Nothing was sent to Anthropic; you still have to action it." You still make the change yourself.

The block tells you where:

- Billed through Apple: **iOS Settings → Subscriptions**.
- Otherwise, when Tokenburn knows a site for that tool, it links it.
- When it knows no site (anything you added with **+ Custom tool**), it says to manage it with that provider directly.

### Plans billed through the App Store

If Apple bills the subscription, the renewal date and the cancel button live in **iOS Settings → Subscriptions**, not on the provider's website. The block says so instead of linking the site.

Tell Tokenburn which it is:

- When adding a tool from the catalogue picker: **Billed through** (`Provider`, `Apple App Store`, `Google Play`, `Work / expensed`).
- Afterwards: the drawer's Plan tab, the **via** field (`Provider`, `Apple App Store`, `Google Play`, `Work / expensed`).

The **+ Custom tool** form has no such control. Anything added there starts as Provider, so set the **via** field on its Plan tab if Apple bills it.

That field is the only thing deciding where a renewal sends you, so set it correctly for anything you bought on an iPhone or iPad.

---

## What does not work yet

- **Gemini, Google Flow, and HeyGen** have been verified on live signed-in pages in the Chrome extension (`app.heygen.com` also verified with **Capture this page**). **Agent Opus** has not yet been watched filling from a logged-in page.
- **API pollers** for DeepSeek, Runway, Mistral, Grok, Kling (fal.ai), Cursor, and GitHub Copilot are tested against documented reply fixtures, not live keys yet.
