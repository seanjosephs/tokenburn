# Clean-machine install test

Everything in `release/EVIDENCE.md` above the last section is a clean export with
an empty data directory. That is not the same as a clean *machine*. A developer's
Mac has Node, has a helper LaunchAgent, has a store with history — so it can
never show what someone else's first run looks like, and it cannot show the app's
"no Node" screen at all.

This drives a throwaway macOS VM instead.

## Why it does not use SSH

It would, if it could. On the machine this was built for, host-to-guest traffic
over tart's vmnet bridge returns `EHOSTUNREACH` no matter what the guest is
configured to allow — ARP resolves, the route is valid, and nothing crosses.
Both documented workarounds want root: `--net-softnet` needs passwordless sudo,
and `tart exec` needs a guest agent the vanilla images do not run.

What is reachable is the guest's own framebuffer. `tart run --vnc-experimental`
publishes it on the **host's loopback**, which no bridge touches. So the host
types into the guest over VNC, and the guest reports back through a shared
folder. Nothing depends on reading pixels: the screenshot is for the one thing
that is genuinely visual, the cannot-start screen.

## Setup

Requires `tart` (2.32.1 is known good; 2.37.0 would not boot a guest on
macOS 26.6) and a pulled base image.

```sh
export TART_HOME=/path/with/room          # the image is ~30 GB
tart clone ghcr.io/cirruslabs/macos-sequoia-base:latest tokenburn-clean
```

Cloning is a copy-on-write operation on APFS: it takes under a second and
costs almost no space, so a fresh VM per test run is reasonable.

## Run

```sh
SHARE=/tmp/tb-share && mkdir -p "$SHARE"
cp release/vm-test/*.sh "$SHARE"/
cp desktop/src-tauri/target/release/bundle/dmg/Tokenburn_*.dmg "$SHARE/Tokenburn.dmg"

tart run tokenburn-clean --vnc-experimental --dir="share:$SHARE" &
# tart prints: vnc://:PASSWORD@127.0.0.1:PORT
```

Then, with that PORT and PASSWORD:

```sh
V=release/vm-test/vnc.py
python3 $V PORT PASS shot /tmp/before.png                 # see where the guest is
python3 $V PORT PASS run 858 736 'bash "/Volumes/My Shared Files/share/clean-install.sh"'
cat "$SHARE/report.txt"
```

`run X Y CMD` clicks to focus, then types. **The coordinate matters, and it
moves**, so know which one you want:

| State of the guest | Terminal's Dock icon |
|---|---|
| pristine clone, Tokenburn not running | **858, 736** |
| Tokenburn running (its icon joins the Dock) | **822, 736** |

There is no open-an-app-by-name shortcut, and not for want of trying: Command
shortcuts do not reach this VNC server. `Cmd+Space` was tried with `Meta_L`
(0xffe7), `Super_L` (0xffeb) and `Alt_L` (0xffe9) and Spotlight never opened for
any of them. Raising a window here means clicking it.

Once Terminal is open you can click the window itself instead of the Dock,
which sidesteps the reflow entirely.

To see the no-Node screen:

```sh
python3 $V PORT PASS run 822 736 'bash "/Volumes/My Shared Files/share/no-node.sh"'
cat "$SHARE/no-node.txt"
python3 $V PORT PASS shot /tmp/no-node.png                # the screen itself
python3 $V PORT PASS run 822 736 'bash "/Volumes/My Shared Files/share/restore-node.sh"'
```

The app window is 1600px wide on a 1024px display, so it hangs off the left.
`python3 $V PORT PASS drag 400 38 980 38` slides it back into view.

## Typing

Shifted characters are sent with the shift modifier held, which is not optional:
a VNC server maps the keycode, so sending the shifted keysym alone delivers the
**unshifted** character. Before that was fixed every command this harness typed
arrived lowercased — unnoticed only because macOS paths are case-insensitive, so
`/Volumes/My Shared Files` still resolved. A command containing `$` or `"` did
not survive at all.

## What each script reports

| Script | Writes | Covers |
|---|---|---|
| `clean-install.sh` | `report.txt` | whether Node exists anywhere the app searches; install from the `.dmg`; signature; bundled migration count; first launch against an empty store; `/healthz`; the store log |
| `no-node.sh` | `no-node.txt` | moves every Node aside (recording a manifest) and relaunches, so the cannot-start screen can be photographed |
| `restore-node.sh` | `restore.txt` | puts them back from the manifest — no path is reconstructed by hand |
| `prep.sh` | `prep.txt` | reads only: macOS version, Gatekeeper, SIP, quarantine default, every Node and Homebrew the app could find, shell rc lines |
| `strip.sh` | `strip.txt` | turns Gatekeeper back on, removes Homebrew and Node, then proves the login shell finds neither |
| `serve.sh` | `serve.txt` | serves the share folder on the guest's own loopback, so Safari downloads the DMG and marks it quarantined |
| `renewal-install.sh` | `renewal-install.txt` | installs the DMG, lets the app make its store, adds the demo stack, and relaunches with a renewal review due |
| `renewal-state.sh LABEL [MIN]` | `renewal-state-LABEL.txt` | the due reviews and their `notified_at`, and `usernoted`'s lines for Tokenburn: the permission request, the answer, each banner added and presented |

## macOS 26: a DMG someone sent you

The run behind *A DMG sent to a stranger on macOS 26* in `EVIDENCE.md`. Every
guest script refuses to run anywhere but the guest.

**The Cirrus base images are not a stranger's Mac, and say so only if asked.**
`macos-tahoe-base` ships with Gatekeeper assessments **disabled** (its build ran
`spctl --global-disable`), SIP disabled, passwordless sudo, and Homebrew's Node
on the path. A DMG test on it as shipped passes without Gatekeeper ever looking.
`prep.sh` records all of that; `strip.sh` turns Gatekeeper back on and removes
Homebrew and Node. SIP stays off: the image has no recovery volume to turn it
back on from.

```sh
export TART_HOME=/path/with/room
tart clone ghcr.io/cirruslabs/macos-tahoe-base:latest tokenburn-tahoe
tart set tokenburn-tahoe --display 1920x1200      # the app window is 1600 wide
SHARE=/tmp/tb26 && mkdir -p "$SHARE" && cp release/vm-test/{prep,strip,serve}.sh "$SHARE"/
cp Tokenburn_*_aarch64.dmg "$SHARE"/
tart run tokenburn-tahoe --vnc-experimental --dir="share:$SHARE" &
```

Then, in the guest's Terminal (its window starts with the title bar at 700,101):
`bash ".../prep.sh"; bash ".../strip.sh"; bash ".../serve.sh"`. From there it
is the stranger's path, driven with `vnc.py`: Safari to
`http://127.0.0.1:8765/<the dmg>`, Allow, open it from the Downloads stack,
drag to Applications (`sdrag`), double-click it in Finder (`dclick`; type the
app's name into the Finder window to scroll to it), and on through System
Settings. Positions observed at 1920x1200 on this image: Dock Safari 350,
System Settings 1404, Terminal 1503, Tokenburn 1572 once it has launched,
Downloads 1636; all at y 1152. They shift as apps join the Dock, so take a
`shot` first.

What this harness cannot do, and what was done instead:

- **Type an administrator's password.** Open Anyway ends in a password prompt.
  The agent driving this does not type passwords, even this image's public
  default, so the prompt is cancelled and the approval is finished with
  `sudo xattr -d com.apple.quarantine /Applications/Tokenburn.app`, the
  command-line equivalent. `spctl --add` answers "This operation is no longer
  supported" on macOS 26.
- **Scroll with the wheel.** Drag the scrollbar thumb with `sdrag`.
- **Rewrite a file in the share folder in place.** The guest keeps serving the
  old contents. Write every command file under a new name.

## macOS 26: the first renewal banner

The run behind *The first renewal banner on macOS 26* in `EVIDENCE.md`. It
needs a clone that has never decided Tokenburn's notifications, so clone a new
one for each answer you want to see (Allow, Don't Allow).

```sh
SHARE=/tmp/tb-banner && mkdir -p "$SHARE"
cp release/vm-test/renewal-*.sh db/examples/demo-stack.sql "$SHARE"/
cp Tokenburn_*_aarch64.dmg "$SHARE"/
tart clone ghcr.io/cirruslabs/macos-tahoe-base:latest tokenburn-banner
tart set tokenburn-banner --display 1920x1200
tart run tokenburn-banner --vnc-experimental --dir="share:$SHARE" &
```

In the guest's Terminal, `bash ".../renewal-install.sh"`, then
`bash ".../renewal-state.sh" asking`: the review is due and unmarked, and
macOS's request is in the top right. Hover it so **Options** appears (about
1848,98 at 1920x1200), choose Allow or Don't Allow, and run `renewal-state.sh`
again under a new label. The app window covers the guest's Terminal; click
Terminal's title bar where it shows above the app, or its Dock icon. Clicking
the bare wallpaper hides every window (macOS 26's "Click Wallpaper to Show
Desktop Items"); click it again to bring them back.
