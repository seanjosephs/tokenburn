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
