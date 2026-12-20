# `desktop/` : macOS desktop shell (Tauri v2)

Thin native wrapper (`src-tauri/src/lib.rs`) around the exact same `local/` store and `dashboard/` web files. No separate frontend and no web bundler.

## What the Rust shell owns

- **Local store lifecycle**: launches `node local/src/server.mjs` on `127.0.0.1:6601` if nothing is already serving it, and waits without a hard timeout while the process is alive (showing `cannot-start.html` only if it exits or Node is missing; switching automatically once `/healthz` answers).
- **Menu-bar strip**: receives 2x PNG frames from `compact.html` via `set_tray_frames` and alternates `rest`/`lit` at 1 Hz when an overflow alert is active (because macOS throttles hidden webview timers).
- **Popover window**: clicking (left or right) the tray icon toggles `compact.html` directly on the active Desktop Space (no native `NSMenu` is attached, so AppKit never intercepts clicks before the popover opens). `dashboard →`, `kiosk`, and `quit` live in the popover footer; tray prefs live under its gear icon.
- **Renewal banners**: posts native macOS notifications through `UNUserNotificationCenter` (`notify`) and reports `posted`, `asking`, or `denied` back so the store only marks `notified_at` after macOS accepts a banner.
- **User files**: publishes the bundled `extension/` directory and `local-config.example.json` into `~/Library/Application Support/Tokenburn/` on startup (`local/src/user-files.mjs`).

## Fresh-clone prerequisites

`cargo tauri dev` and `cargo test` require `local/node_modules` and the staged bundle inside `desktop/src-tauri/resources/` first:

```bash
cd local && npm install && cd ..
sh desktop/src-tauri/stage-resources.sh
```

`stage-resources.sh` mirrors the repo layout (`local/`, `dashboard/`, `db/`, `helper/`, `extension/`) into `desktop/src-tauri/resources/` so `server.mjs` and `db.mjs` resolve siblings identically inside the `.app` bundle.

## Commands

Run from the repo root:

```bash
# Rust unit tests
cargo test --manifest-path desktop/src-tauri/Cargo.toml

# Development loop (after staging resources once)
cd desktop && cargo tauri dev

# Build an ad-hoc signed .app bundle
cd desktop && cargo tauri build --bundles app
```

To build a shareable DMG from the repository root, use `release/build-dmg.sh` (documented in [release/README.md](../release/README.md)).

## Important notes

- **Adding a Tauri command**: every new `#[tauri::command]` invoked from `http://127.0.0.1:6601` must be granted in `desktop/src-tauri/permissions/app-commands.toml` (and referenced in `capabilities/`).
- **Keep one `.app` on disk**: delete the build copy under `desktop/src-tauri/target/release/bundle/macos/` after installing to `/Applications/Tokenburn.app`, and recreate `desktop/src-tauri/target/.metadata_never_index` after `cargo clean` so Spotlight never indexes an old binary.
- **Bundle identifier**: `com.seanjosephs.tokenburn`. macOS keys WebKit `localStorage` and notification permissions to this ID.
