// Tokenburn desktop shell — windowed dashboard + menu-bar strip.
//
// The popover webview (compact.html) does all the thinking: it watches the
// local store, renders the menu-bar strip to a PNG, and hands it here.
// Rust stays a thin platform layer: one tray, a dozen commands, click-to-toggle,
// and the strip's 1 Hz flash beat (TT-053), which lives here only because a
// hidden webview cannot keep time.
//
// NOTE on identity: macOS keys the WKWebView's storage (localStorage: hidden
// cards, row order, preferences) to the bundle identifier. The identifier was
// com.seanjosephs.tokentool until macOS 26 poisoned that ID's menu-bar state
// on a real machine: Control Center stopped hosting any status item for it,
// through reinstalls, reboots and the Allow in the Menu Bar switch, while any
// other ID showed at once. It is now com.seanjosephs.tokenburn, and
// carry_webkit_storage() copies the old storage across on first launch so
// nobody's settings are lost in the move.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_positioner::{Position, WindowExt};

// Suppress the click-toggle race: clicking the tray while the popover has
// focus fires blur-hide first, then the click would instantly re-show it.
struct HideStamp(Mutex<Option<Instant>>);

// Pin state for the popover: while pinned it is an always-present mini dials
// window — blur-hide is skipped and the header becomes a drag region (JS side).
struct Pinned(AtomicBool);

/// The local store process, when THIS app started it. Stays None if something was
/// already serving the port — we only ever shut down what we launched.
struct LocalServer(Mutex<Option<std::process::Child>>);

/// Both strip frames from the popover, decoded once per push (TT-053). The
/// flash thread reads them; set_tray_frames replaces them. Never hold this
/// lock across a tray call: set_icon waits on the main thread, and a push
/// running there would then wait on the lock.
struct TrayFrames(Mutex<Option<(Image<'static>, Image<'static>)>>);

/// Whether the flash thread should alternate frames. The popover decides
/// (layoutStrip's `flashing`, true while any tool overflows); Rust keeps time.
struct Flashing(AtomicBool);

/// Which frame the tray shows right now: false = rest, true = lit. Every push
/// resets it to rest so a re-push mid-flash does not stutter.
struct LitPhase(AtomicBool);

/// Bumped by every set_tray_frames push, last, once the new pair is stored and
/// the phase is reset. The flash thread reads it on both sides of a set_icon:
/// a swap already queued on the main thread when a push lands would otherwise
/// paint the previous push's lit frame over the new rest and leave it up for
/// half a period, which is the stutter design doc 2026-09-12 line 79 rules
/// out. Seeing the bump, the thread settles on the current rest instead.
struct FrameGen(AtomicU64);

/// Half a flash cycle: 500ms on, 500ms off. Adjustable here; not a ruling
/// (design doc 2026-09-12, Open Questions).
const FLASH_HALF_PERIOD: std::time::Duration = std::time::Duration::from_millis(500);

/// Menu-bar strip image from the popover (data:image/png;base64,...).
/// Colored, variable-width; template mode is off on purpose.
#[tauri::command]
fn set_tray_image(app: AppHandle, png: String) -> Result<(), String> {
    let b64 = png.strip_prefix("data:image/png;base64,").unwrap_or(&png);
    let bytes = base64_decode(b64).ok_or("bad base64 png")?;
    let img = Image::from_bytes(&bytes).map_err(|e| e.to_string())?;
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_icon(Some(img)).map_err(|e| e.to_string())?;
        let _ = tray.set_icon_as_template(false);
        // image carries the info; empty string (not None) actually clears on macOS
        let _ = tray.set_title(Some(""));
    }
    Ok(())
}

/// One strip PNG from the popover (data:image/png;base64,...) as a tray image.
fn decode_strip_png(png: &str) -> Result<Image<'static>, String> {
    let b64 = png.strip_prefix("data:image/png;base64,").unwrap_or(png);
    let bytes = base64_decode(b64).ok_or("bad base64 png")?;
    Image::from_bytes(&bytes).map_err(|e| e.to_string())
}

/// Both strip frames from the popover plus whether they should alternate
/// (TT-053). `rest` is the everyday strip; `lit` differs only in the opacity of
/// an overflow mark, so width never changes between them. Stores both for the
/// flash thread, applies `rest` at once with the same template-off and
/// title-clear as set_tray_image, resets the phase so a re-push mid-flash
/// lands on the calm frame instead of stuttering, and bumps FrameGen last so
/// a swap caught in flight can tell. set_tray_image stays for the popover's
/// fallback path and for tests.
#[tauri::command]
fn set_tray_frames(app: AppHandle, rest: String, lit: String, flashing: bool) -> Result<(), String> {
    let rest_img = decode_strip_png(&rest)?;
    let lit_img = decode_strip_png(&lit)?;
    if let Ok(mut slot) = app.state::<TrayFrames>().0.lock() {
        *slot = Some((rest_img.clone(), lit_img));
    }
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_icon(Some(rest_img)).map_err(|e| e.to_string())?;
        let _ = tray.set_icon_as_template(false);
        // image carries the info; empty string (not None) actually clears on macOS
        let _ = tray.set_title(Some(""));
    }
    app.state::<LitPhase>().0.store(false, Ordering::Relaxed);
    app.state::<Flashing>().0.store(flashing, Ordering::Relaxed);
    // Last on purpose: a swap that cloned the old pair must see the bump only
    // once the new pair and the rest phase are both in place.
    app.state::<FrameGen>().0.fetch_add(1, Ordering::AcqRel);
    Ok(())
}

/// One native macOS banner (TT-053), posted through UNUserNotificationCenter
/// so the popover is told what actually happened (TT-095):
///   "posted"  macOS accepted the banner
///   "asking"  Tokenburn's notifications were never decided; macOS's one-time
///             request is up and nothing was sent
///   "denied"  notifications are off for Tokenburn; nothing was sent
/// and Err when macOS refused the post or did not answer, which the popover
/// retries on its next tick. It stamps notified_at only on "posted", so the
/// first review on a new install posts on the tick after Allow, and one held
/// by a denial posts if notifications are turned back on.
///
/// Why not tauri-plugin-notification: its desktop permission calls answer
/// Granted without asking macOS, and it posts through the legacy
/// NSUserNotificationCenter and discards the result. On a new install that
/// first send only raised macOS's request, and the review was stamped
/// regardless. Reading the setting needs UNUserNotificationCenter, and once a
/// process has used it, usernoted refuses that process's legacy posts ("You
/// can't mix modern clients with legacy clients", seen on macOS 26.6.2), so
/// the post moved too. The plugin stays for a binary outside a .app bundle
/// (`tauri dev`), where UNUserNotificationCenter cannot be used at all.
///
/// Click-to-open is not promised; the banner names the app, which is enough.
#[tauri::command]
async fn notify(app: AppHandle, title: String, body: String) -> Result<&'static str, String> {
    let permission = banner_permission()?;
    if permission == BannerPermission::Unbundled {
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map_err(|e| e.to_string())?;
        return Ok("posted");
    }
    let gate = banner_gate(permission);
    if gate == "asking" && !app.state::<PermissionAsked>().0.swap(true, Ordering::AcqRel) {
        request_banner_permission();
    }
    if gate == "posted" {
        post_banner(&title, &body)?;
    }
    Ok(gate)
}

/// macOS's notification setting for this app.
#[derive(Clone, Copy, Debug, PartialEq)]
enum BannerPermission {
    Granted,
    Denied,
    NotDetermined,
    /// Not a bundled macOS app: no setting to read, the plugin posts.
    Unbundled,
}

/// What `notify` answers for each setting.
fn banner_gate(permission: BannerPermission) -> &'static str {
    match permission {
        BannerPermission::Granted | BannerPermission::Unbundled => "posted",
        BannerPermission::NotDetermined => "asking",
        BannerPermission::Denied => "denied",
    }
}

/// Whether macOS's notification request has been raised in this process.
/// Asked once per launch: the request stays on screen as a notification of
/// its own, and every 15s tick re-asking would only stack copies of it.
/// A request dismissed without a choice is asked again on the next launch.
struct PermissionAsked(AtomicBool);

/// How long to wait on usernoted for a settings read or a post.
#[cfg(target_os = "macos")]
const USERNOTED_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

#[cfg(target_os = "macos")]
fn in_app_bundle() -> bool {
    // UNUserNotificationCenter raises (bundleProxyForCurrentProcess is nil)
    // when the process is not a bundled app, which is what `tauri dev` runs.
    let bundle = objc2_foundation::NSBundle::mainBundle();
    bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
}

#[cfg(target_os = "macos")]
fn banner_permission() -> Result<BannerPermission, String> {
    use block2::RcBlock;
    use objc2_user_notifications::{UNAuthorizationStatus, UNNotificationSettings, UNUserNotificationCenter};
    use std::ptr::NonNull;

    if !in_app_bundle() {
        return Ok(BannerPermission::Unbundled);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        let status = unsafe { settings.as_ref() }.authorizationStatus();
        let _ = tx.try_send(status);
    });
    UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&done);
    match rx.recv_timeout(USERNOTED_WAIT) {
        Ok(UNAuthorizationStatus::NotDetermined) => Ok(BannerPermission::NotDetermined),
        Ok(UNAuthorizationStatus::Denied) => Ok(BannerPermission::Denied),
        // Authorized, Provisional and Ephemeral all deliver.
        Ok(_) => Ok(BannerPermission::Granted),
        Err(_) => Err("macOS did not answer for the notification setting".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn banner_permission() -> Result<BannerPermission, String> {
    Ok(BannerPermission::Unbundled)
}

/// Raises macOS's one-time request. The answer is not awaited: the next
/// tick's banner_permission reads it.
#[cfg(target_os = "macos")]
fn request_banner_permission() {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::NSError;
    use objc2_user_notifications::{UNAuthorizationOptions, UNUserNotificationCenter};

    let done = RcBlock::new(|_granted: Bool, _error: *mut NSError| {});
    UNUserNotificationCenter::currentNotificationCenter().requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
        &done,
    );
}

#[cfg(not(target_os = "macos"))]
fn request_banner_permission() {}

#[cfg(target_os = "macos")]
mod banner_delegate {
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::{define_class, msg_send, AllocAnyThread};
    use objc2_foundation::{NSObject, NSObjectProtocol};
    use objc2_user_notifications::{
        UNNotification, UNNotificationPresentationOptions, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };

    define_class!(
        // SAFETY: NSObject has no subclassing requirements, and this class
        // has no ivars and no Drop.
        #[unsafe(super = NSObject)]
        #[name = "TokenburnBannerDelegate"]
        struct BannerDelegate;

        unsafe impl NSObjectProtocol for BannerDelegate {}

        unsafe impl UNUserNotificationCenterDelegate for BannerDelegate {
            // Without this, macOS drops a banner posted while Tokenburn is the
            // frontmost app instead of showing it or listing it.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }
        }
    );

    /// The center holds its delegate weakly, so this one is kept for the life
    /// of the process. Installed once, before the first post.
    pub fn install() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            let delegate: Retained<BannerDelegate> = unsafe { msg_send![BannerDelegate::alloc(), init] };
            UNUserNotificationCenter::currentNotificationCenter()
                .setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            std::mem::forget(delegate);
        });
    }
}

/// Hands one banner to usernoted and waits for its answer.
#[cfg(target_os = "macos")]
fn post_banner(title: &str, body: &str) -> Result<(), String> {
    use block2::RcBlock;
    use objc2_foundation::{NSError, NSString};
    use objc2_user_notifications::{
        UNMutableNotificationContent, UNNotificationRequest, UNNotificationSound, UNUserNotificationCenter,
    };

    banner_delegate::install();
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let id = NSString::from_str(&format!("tokenburn-banner-{stamp}"));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let done = RcBlock::new(move |error: *mut NSError| {
        let refused = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
        let _ = tx.try_send(refused);
    });
    UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, Some(&done));
    match rx.recv_timeout(USERNOTED_WAIT) {
        Ok(None) => Ok(()),
        Ok(Some(refused)) => Err(format!("macOS refused the banner: {refused}")),
        Err(_) => Err("macOS did not answer for the banner".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn post_banner(_title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}

/// Text fallback (e.g. "tb stale") for when no strip image is available.
#[tauri::command]
fn set_tray_title(app: AppHandle, title: Option<String>) {
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_title(title.as_deref());
    }
}

/// Pin/unpin the popover. Pinned = stays visible on focus loss (a floating
/// mini dials window the user can drag around); unpinned = classic popover
/// that blur-hides. Unpinning does NOT hide immediately — the next focus
/// loss does, which is what "turn it back into a popover" should feel like.
#[tauri::command]
fn set_popover_pinned(app: AppHandle, pinned: bool) {
    app.state::<Pinned>().0.store(pinned, Ordering::Relaxed);
}

/// Refresh-button kick: run the local helper once so Codex/Claude re-read now.
/// Looks for the helper via TOKENTOOL_HELPER (file path) or the conventional
/// clone location; silently absent otherwise — the LaunchAgent still runs on
/// schedule regardless, and the button's store re-query already happened.
#[tauri::command]
fn run_helper(app: AppHandle) -> Result<(), String> {
    let Some(path) = bundled_or_checkout(&app, "TOKENTOOL_HELPER", "helper/src/index.mjs") else {
        return Err("helper not found (set TOKENTOOL_HELPER)".into());
    };
    let Some(node) = node_binary() else {
        return Err("node not found — set TOKENBURN_NODE to its path".into());
    };
    std::process::Command::new(node)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Locate a file the app ships with. Order matters: an explicit env override
/// wins (for development), then the copy inside the bundle, then, in a debug
/// build only, the checkout this binary was compiled from. A release build
/// carries no path to anyone's checkout. TT-066.
fn bundled_or_checkout(app: &AppHandle, env_key: &str, rel: &str) -> Option<String> {
    #[cfg(debug_assertions)]
    let checkout = Some(format!("{}/../../{rel}", env!("CARGO_MANIFEST_DIR")));
    #[cfg(not(debug_assertions))]
    let checkout: Option<String> = None;
    std::env::var(env_key)
        .ok()
        .into_iter()
        .chain(
            app.path()
                .resource_dir()
                .ok()
                .map(|d| d.join("resources").join(rel).to_string_lossy().into_owned()),
        )
        .chain(checkout)
        .find(|p| std::path::Path::new(p).exists())
}

/// Find node. A GUI-launched macOS app inherits launchd's PATH, not a login
/// shell's, so `Command::new("node")` fails for anyone using fnm, nvm, asdf or
/// volta even though node works fine in their terminal. Check the usual install
/// locations and the version-manager layouts directly, then fall back to asking
/// a login shell — which is correct but slow, so it goes last. TT-066.
fn node_binary() -> Option<std::ffi::OsString> {
    use std::path::PathBuf;
    if let Ok(explicit) = std::env::var("TOKENBURN_NODE") {
        if PathBuf::from(&explicit).exists() {
            return Some(explicit.into());
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let fixed = [
        "/opt/homebrew/bin/node",  // Apple silicon Homebrew
        "/usr/local/bin/node",     // Intel Homebrew, and node's own installer
        "/usr/bin/node",
        "/opt/local/bin/node",     // MacPorts
    ];
    if let Some(hit) = fixed.iter().find(|p| PathBuf::from(p).exists()) {
        return Some((*hit).into());
    }
    // Version managers keep node under a per-version directory. Take the newest
    // by name — an imperfect proxy for newest version, but every candidate here
    // is a real node the user installed, so any of them beats failing.
    let managed = [
        format!("{home}/.local/state/fnm_multishells"),
        format!("{home}/.fnm/node-versions"),
        format!("{home}/.nvm/versions/node"),
        format!("{home}/.asdf/installs/nodejs"),
        format!("{home}/.volta/tools/image/node"),
    ];
    for root in managed {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        let mut versions: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        versions.sort();
        for dir in versions.into_iter().rev() {
            for candidate in [dir.join("bin/node"), dir.join("installation/bin/node")] {
                if candidate.exists() {
                    return Some(candidate.into_os_string());
                }
            }
        }
    }
    // Last resort: a login shell knows what the user's PATH really is.
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let out = std::process::Command::new(shell)
        .args(["-lc", "command -v node"])
        .output()
        .ok()?;
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!path.is_empty() && PathBuf::from(&path).exists()).then(|| path.into())
}

/// Why the store is not running, for the window to say so.
struct StartProblem {
    reason: &'static str,
    node: String,
    path: String,
}
static START_PROBLEM: std::sync::OnceLock<StartProblem> = std::sync::OnceLock::new();
static NODE_FOUND: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn store_log_path() -> Option<std::path::PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let dir = std::path::PathBuf::from(home).join("Library/Logs");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("Tokenburn-store.log"))
}

/// Percent-encode a query value. Only what a path or a version string can hold.
fn query_escape(v: &str) -> String {
    v.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// The embedded page that explains a store that is not running. It comes from
/// the app's own files (frontendDist), because the store is what is missing.
fn cannot_start_url(p: &StartProblem) -> String {
    format!(
        "tauri://localhost/cannot-start.html?reason={}&node={}&path={}&log={}",
        p.reason,
        query_escape(&p.node),
        query_escape(&p.path),
        query_escape("~/Library/Logs/Tokenburn-store.log"),
    )
}

fn show_cannot_start(handle: &AppHandle, p: &StartProblem) {
    if let Some(win) = handle.get_webview_window("main") {
        if let Ok(url) = cannot_start_url(p).parse() {
            let _ = win.navigate(url);
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// The local store's HTTP port. The app owns this process: Tokenburn is a
/// standalone application, so launching it must be the only step.
const LOCAL_PORT: u16 = 6601;

fn local_server_up() -> bool {
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    let addr: SocketAddr = ([127, 0, 0, 1], LOCAL_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

/// Where the store this app spawned stands (TT-097).
#[derive(Clone, Copy, Debug, PartialEq)]
enum StoreChild {
    Running,
    Exited,
    /// This app spawned nothing: something else was already serving, or the
    /// spawn itself failed.
    None,
}

fn store_child(app: &AppHandle) -> StoreChild {
    let state = app.state::<LocalServer>();
    let Ok(mut slot) = state.0.lock() else { return StoreChild::Running };
    match slot.as_mut() {
        None => StoreChild::None,
        Some(child) => match child.try_wait() {
            Ok(Some(_)) => StoreChild::Exited,
            _ => StoreChild::Running,
        },
    }
}

/// What a window waiting on the store should do now (TT-097).
#[derive(Clone, Copy, Debug, PartialEq)]
enum StoreWait {
    Ready,
    Waiting,
    /// Still starting after STORE_SLOW_AFTER: say so, and keep watching.
    Slow,
    /// It is not going to answer: the process ended, or none was started.
    Failed,
}

/// A store this app started is waited on as long as it is alive. A fixed 30s
/// deadline turned a slow start (41s, a macOS 26 VM logging in after a hard
/// stop) into "did not start" for good: the window stopped watching and the
/// popover loaded against a dead port, so the menu bar stayed blank until a
/// relaunch. 30s is still when the window says something, but what it says is
/// "still starting", and it keeps watching. A dead process is reported at once.
const STORE_SLOW_AFTER: std::time::Duration = std::time::Duration::from_secs(30);
/// With no process of ours starting it, the port is all there is to wait on.
const STORE_UNOWNED_WAIT: std::time::Duration = std::time::Duration::from_secs(30);

fn store_wait(up: bool, child: StoreChild, elapsed: std::time::Duration) -> StoreWait {
    if up {
        return StoreWait::Ready;
    }
    match child {
        StoreChild::Exited => StoreWait::Failed,
        StoreChild::None if elapsed >= STORE_UNOWNED_WAIT => StoreWait::Failed,
        StoreChild::None => StoreWait::Waiting,
        StoreChild::Running if elapsed >= STORE_SLOW_AFTER => StoreWait::Slow,
        StoreChild::Running => StoreWait::Waiting,
    }
}

/// The node and its version, for the window that explains a store problem.
fn store_problem(reason: &'static str) -> StartProblem {
    let path = NODE_FOUND.get().cloned().unwrap_or_default();
    let node = std::process::Command::new(&path)
        .arg("--version")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    StartProblem { reason, node, path }
}

fn local_server_entry(app: &AppHandle) -> Option<String> {
    bundled_or_checkout(app, "TOKENBURN_SERVER", "local/src/server.mjs")
}

/// Start the local store if nothing is already serving it. Spawning returns at
/// once — a cold PGlite boot takes ~1s and the dashboard retries its first
/// connect, so nothing here blocks the window.
fn ensure_local_server(app: &AppHandle, state: &LocalServer) {
    if local_server_up() {
        return; // already serving: not ours to manage, and not ours to kill
    }
    let Some(path) = local_server_entry(app) else {
        return; // no store to run: an externally configured backend still works
    };
    let Some(node) = node_binary() else {
        // Nothing to run it with. The window says so (cannot-start.html) rather
        // than sitting blank: stderr from a double-clicked app goes nowhere.
        eprintln!("[store] no node runtime found; set TOKENBURN_NODE to its path");
        let _ = START_PROBLEM.set(StartProblem { reason: "no-node", node: String::new(), path: String::new() });
        return;
    };
    let _ = NODE_FOUND.set(node.to_string_lossy().into_owned());
    // --exit-with-parent: macOS reparents orphans to launchd instead of signalling
    // them, so a crash or force-quit would strand the store. The child watches for
    // us disappearing and exits on its own.
    // The store's own output used to go nowhere. It is the only place a failed
    // start explains itself, so it is kept, one run at a time.
    let mut cmd = std::process::Command::new(node);
    cmd.arg(path).arg("--exit-with-parent");
    if let Some(log) = store_log_path() {
        if let Ok(out) = std::fs::File::create(&log) {
            if let Ok(err) = out.try_clone() {
                cmd.stdout(out).stderr(err);
            }
        }
    }
    if let Ok(child) = cmd.spawn() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
        }
    }
}

/// Stop the store on the way out. Without this the child is reparented to launchd
/// and a Postgres keeps running — and keeps the data directory open — long after
/// the app is gone.
fn stop_local_server(state: &LocalServer) {
    if let Ok(mut slot) = state.0.lock() {
        if let Some(mut child) = slot.take() {
            // Ask first. Child::kill() is SIGKILL, which runs no handler: the
            // store never closed its listener gracefully and, since the store
            // began recording which process holds its data directory, never
            // cleared that record either. A stale record is safe — the reader
            // checks whether the pid is alive — but it is a lie on disk, and a
            // reused pid would make it a blocking one.
            let pid = child.id();
            let _ = std::process::Command::new("/bin/kill")
                .arg("-TERM")
                .arg(pid.to_string())
                .status();
            // Give it a moment to go on its own, then insist. try_wait() so a
            // store that ignores SIGTERM cannot hang the app's own exit.
            for _ in 0..20 {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
                    Err(_) => break,
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Whether the local store is reachable — the popover shows this rather than
/// leaving a dead dial unexplained.
#[tauri::command]
fn local_store_ready() -> bool {
    local_server_up()
}

/// Open a tool's site in the system browser (stale-row click in the popover:
/// a logged-in visit re-feeds the dial via the extension). https only, and the
/// URL is built by our own code from the derive maps — never user input.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only https urls".into());
    }
    std::process::Command::new("open")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Show one of Tokenburn's own folders in Finder. The page names a folder, never
/// a path: "extension" is the copy Chrome loads, "support" is where the helper's
/// config lives. Both sit in Application Support, which Finder hides by default,
/// and that is the whole reason this exists.
#[tauri::command]
fn reveal_folder(which: String) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|_| "no home directory".to_string())?;
    let support = std::path::PathBuf::from(home).join("Library/Application Support/Tokenburn");
    let target = match which.as_str() {
        "extension" => support.join("extension"),
        "support" => support,
        _ => return Err("unknown folder".into()),
    };
    if !target.is_dir() {
        return Err("that folder does not exist yet".into());
    }
    std::process::Command::new("open")
        .arg("-R")
        .arg(&target)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Size the popover to its content height (the webview measures scrollHeight
/// and calls this after each render). Width fixed; height clamped so it opens
/// only as far as there is content and never taller than the screen allows.
#[tauri::command]
fn set_popover_size(app: AppHandle, height: f64) {
    if let Some(win) = app.get_webview_window("popover") {
        let h = height.clamp(120.0, 680.0);
        // A borderless window is created non-resizable so the user can't drag
        // its edges — but that also makes macOS ignore a programmatic set_size.
        // Briefly re-enable resizing so the resize actually applies, then lock
        // it again. (Decorations are off, so no resize handles ever show.)
        let _ = win.set_resizable(true);
        let _ = win.set_size(tauri::LogicalSize::new(380.0, h));
        let _ = win.set_resizable(false);
    }
}

/// Reset the popover when the user escapes Kiosk mode (fullscreen).
/// This hides the window, re-anchors it to the tray, and drops the ?kiosk flag.
#[tauri::command]
fn exit_kiosk(app: AppHandle) {
    if let Some(win) = app.get_webview_window("popover") {
        let _ = win.set_fullscreen(false);
        let _ = win.set_visible_on_all_workspaces(true);
        let _ = win.hide();
        anchor_popover(&app, &win);
        let _ = win.eval("location.search=''");
    }
}

/// Bring the main windowed dashboard (Ultra / Settings) forward from the popover.
#[tauri::command]
fn open_dashboard(app: AppHandle) {
    if !app.state::<Pinned>().0.load(Ordering::Relaxed) {
        if let Some(pop) = app.get_webview_window("popover") {
            let _ = pop.hide();
        }
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Throw the popover into fullscreen kiosk mode (?kiosk=1).
#[tauri::command]
fn enter_kiosk(app: AppHandle) {
    if let Some(w) = app.get_webview_window("popover") {
        let _ = w.set_visible_on_all_workspaces(false);
        let _ = w.eval("location.search='?kiosk=1'");
        let _ = w.set_fullscreen(true);
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Quit Tokenburn cleanly from the popover footer, stopping our local store first.
#[tauri::command]
fn quit_app(app: AppHandle) {
    stop_local_server(&app.state::<LocalServer>());
    app.exit(0);
}

/// Force restart the entire Tokenburn application.
#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

/// Size the MAIN windowed dashboard to its content height (Available Now /
/// Value tabs have very different natural heights). The JS side measures its
/// root wrapper's actual content extent via ResizeObserver and calls this on
/// every content change — tab switch, Value's internal view switch, data
/// load — so the window never shows trailing blank space and never needs a
/// scrollbar for normal content. Width is preserved (the layout is centered
/// within a fixed max-width, so only height tracks content); the window stays
/// resizable (unlike the popover) so the user can still widen it if they want.
#[tauri::command]
fn set_main_window_size(app: AppHandle, height: f64) {
    if let Some(win) = app.get_webview_window("main") {
        let scale = win.scale_factor().unwrap_or(1.0);
        let width = win
            .inner_size()
            .map(|s| s.width as f64 / scale)
            .unwrap_or(1240.0);
        // Leave headroom below the menu bar / dock so a tall Value report
        // still lands fully on screen instead of clamping to an arbitrary cap.
        let max_h = win
            .current_monitor()
            .ok()
            .flatten()
            .map(|m| (m.size().height as f64 / m.scale_factor()) - 80.0)
            .filter(|h| *h > 480.0)
            .unwrap_or(1200.0);
        let h = height.clamp(480.0, max_h);
        #[cfg(debug_assertions)]
        eprintln!("[main] set_main_window_size requested_h={height} scale={scale} width={width} max_h={max_h} applied_h={h}");
        let _ = win.set_size(tauri::LogicalSize::new(width, h));
        #[cfg(debug_assertions)]
        if let Ok(sz) = win.inner_size() {
            eprintln!("[main] post-resize inner_size physical={:?} logical=({}, {})", sz, sz.width as f64/scale, sz.height as f64/scale);
        }
    }
}

/// Anchor the popover under the tray icon. Primary path is the positioner
/// (fed by on_tray_event, so it tracks whichever display's tray copy was
/// clicked). If that errors — e.g. no tray mouse event recorded yet — fall
/// back to computing TrayBottomCenter by hand from the tray's own rect,
/// instead of silently showing the window at its default mid-screen spot
/// (the "detached floating window" bug).
fn anchor_popover(app: &AppHandle, win: &WebviewWindow) {
    let moved = win.move_window(Position::TrayBottomCenter);
    #[cfg(debug_assertions)]
    eprintln!("[popover] move_window -> {moved:?}");
    if moved.is_ok() {
        return;
    }
    let Some(rect) = app.tray_by_id("main").and_then(|t| t.rect().ok().flatten()) else {
        return; // no tray rect at all; better centered than not shown
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = rect.position.to_physical::<i32>(scale);
    let size = rect.size.to_physical::<i32>(scale);
    let win_w = win.outer_size().map(|s| s.width as i32).unwrap_or(0);
    let anchored = tauri::PhysicalPosition::new(pos.x + (size.width - win_w) / 2, pos.y + size.height);
    #[cfg(debug_assertions)]
    eprintln!("[popover] fallback anchor from tray.rect() -> {anchored:?}");
    let _ = win.set_position(anchored);
}

fn toggle_popover(app: &AppHandle) {
    let Some(win) = app.get_webview_window("popover") else { return };
    let recently_hidden = app
        .state::<HideStamp>()
        .0
        .lock()
        .ok()
        .and_then(|g| *g)
        .map(|t| t.elapsed().as_millis() < 250)
        .unwrap_or(false);
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
    } else if !recently_hidden {
        anchor_popover(app, &win);
        let _ = win.show();
        let _ = win.set_focus();
        // macOS can deny activation while another app is frontmost; the window
        // then shows without ever becoming key, Focused(false) never fires, and
        // click-away can't hide it. One deferred retry reliably lands key focus
        // once the window is ordered in.
        if !win.is_focused().unwrap_or(false) {
            let w = win.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(80));
                if !w.is_focused().unwrap_or(false) {
                    let _ = w.set_focus();
                }
            });
        }
    }
}

const PREVIOUS_APP_ID: &str = "com.seanjosephs.tokentool";
const APP_ID: &str = "com.seanjosephs.tokenburn";

// First launch under APP_ID: copy the WebKit storage (localStorage and the
// salt its folder names are derived from) from the previous identifier, so
// settings survive the rename. A copy, not a move: the old folder stays as a
// fallback. It must run before any webview exists, and the main window is
// created from tauri.conf.json while the setup hook is still running, so it
// runs first thing in run(). A failed copy is removed so the next launch retries.
fn carry_webkit_storage() {
    let Some(home) = std::env::var_os("HOME") else { return };
    let base = std::path::PathBuf::from(home).join("Library").join("WebKit");
    let (old, new) = (base.join(PREVIOUS_APP_ID), base.join(APP_ID));
    if new.exists() || !old.is_dir() {
        return;
    }
    fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let dest = to.join(entry.file_name());
            if entry.file_type()?.is_dir() {
                copy_dir(&entry.path(), &dest)?;
            } else {
                std::fs::copy(entry.path(), &dest)?;
            }
        }
        Ok(())
    }
    if copy_dir(&old, &new).is_err() {
        let _ = std::fs::remove_dir_all(&new);
    }
}

#[cfg(test)]
mod identity_tests {
    #[test]
    fn app_id_matches_the_bundle_identifier() {
        let conf = include_str!("../tauri.conf.json");
        assert!(conf.contains(&format!("\"identifier\": \"{}\"", super::APP_ID)),
            "APP_ID must equal tauri.conf.json's identifier, or the storage lands where nothing reads it");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    carry_webkit_storage();
    tauri::Builder::default()
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_notification::init())
        .manage(HideStamp(Mutex::new(None)))
        .manage(Pinned(AtomicBool::new(false)))
        .manage(LocalServer(Mutex::new(None)))
        .manage(TrayFrames(Mutex::new(None)))
        .manage(Flashing(AtomicBool::new(false)))
        .manage(LitPhase(AtomicBool::new(false)))
        .manage(FrameGen(AtomicU64::new(0)))
        .manage(PermissionAsked(AtomicBool::new(false)))
        .invoke_handler(tauri::generate_handler![
            set_tray_image,
            set_tray_frames,
            set_tray_title,
            set_popover_pinned,
            set_popover_size,
            set_main_window_size,
            run_helper,
            open_url,
            reveal_folder,
            exit_kiosk,
            open_dashboard,
            enter_kiosk,
            quit_app,
            restart_app,
            local_store_ready,
            notify
        ])
        .setup(|app| {
            // Own the backend: start the local store before anything renders.
            ensure_local_server(&app.handle().clone(), &app.state::<LocalServer>());

            // ...but "before anything renders" is a lie on a cold start. The main
            // window is created from tauri.conf.json and begins loading
            // http://127.0.0.1:6601 while this hook is still running; the store
            // needs ~2s to spawn plus PGlite's own boot. The window loses that
            // race, WKWebView reports a connection failure, and nothing in the
            // page survives to retry — the window is simply blank forever.
            // So watch for the store and navigate once it answers. Cheap when
            // the store was already up: the first probe succeeds and the reload
            // is a no-op against a page that already loaded.
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    if let Some(problem) = START_PROBLEM.get() {
                        // Known before the wait starts: there is no node to run it.
                        std::thread::sleep(std::time::Duration::from_millis(600));
                        show_cannot_start(&handle, problem);
                        return;
                    }
                    // TT-097: no deadline while our store lives. A slow one gets a
                    // "still starting" page after STORE_SLOW_AFTER and this loop
                    // keeps watching, so the dashboard replaces it on its own.
                    let started = std::time::Instant::now();
                    let mut said_slow = false;
                    loop {
                        match store_wait(local_server_up(), store_child(&handle), started.elapsed()) {
                            StoreWait::Ready => {
                                if let Some(win) = handle.get_webview_window("main") {
                                    if let Ok(url) = format!("http://127.0.0.1:{LOCAL_PORT}").parse() {
                                        let _ = win.navigate(url);
                                    }
                                }
                                return;
                            }
                            StoreWait::Failed => {
                                eprintln!("[store] never came up on {LOCAL_PORT}");
                                show_cannot_start(&handle, &store_problem("no-start"));
                                return;
                            }
                            StoreWait::Slow if !said_slow => {
                                said_slow = true;
                                eprintln!("[store] still starting after {}s", STORE_SLOW_AFTER.as_secs());
                                show_cannot_start(&handle, &store_problem("slow"));
                            }
                            StoreWait::Slow | StoreWait::Waiting => {}
                        }
                        std::thread::sleep(std::time::Duration::from_millis(250));
                    }
                });
            }

            // WKWebView can reuse an older embedded JS module after an update.
            // Evict cache data once for this asset revision, then reload from
            // origin. Cookies, localStorage and IndexedDB stay untouched. The
            // marker avoids paying this cost every launch.
            #[cfg(target_os = "macos")]
            if let Ok(app_data) = app.path().app_data_dir() {
                let cache_marker = app_data.join(".asset_cache_evicted_tt052_three_panel");
                if !cache_marker.exists() {
                    let _ = std::fs::create_dir_all(&app_data);
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.with_webview(move |webview| unsafe {
                            use block2::RcBlock;
                            use objc2::rc::Retained;
                            use objc2_foundation::{NSDate, NSSet};
                            use objc2_web_kit::{
                                WKWebView, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeFetchCache,
                                WKWebsiteDataTypeMemoryCache,
                            };

                            let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
                            let config = view.configuration();
                            let store = config.websiteDataStore();
                            let cache_types = NSSet::from_slice(&[
                                WKWebsiteDataTypeDiskCache,
                                WKWebsiteDataTypeMemoryCache,
                                WKWebsiteDataTypeFetchCache,
                            ]);
                            let since = NSDate::dateWithTimeIntervalSince1970(0.0);
                            let retained_view =
                                Retained::<WKWebView>::retain(webview.inner().cast())
                                    .expect("WKWebView must stay alive while its cache clears");
                            let finished = RcBlock::new(move || {
                                let _ = std::fs::write(&cache_marker, b"tt052-three-panel\n");
                                let _ = retained_view.reloadFromOrigin();
                            });
                            store.removeDataOfTypes_modifiedSince_completionHandler(
                                &cache_types,
                                &since,
                                &finished,
                            );
                        });
                    }
                }
            }

            // Do not attach a native NSMenu to the status item: in tray-icon
            // 0.24.1, create() calls ns_status_item.setMenu() unconditionally,
            // and AppKit intercepts clicks before on_tray_icon_event ever fires.
            // Open dashboard, Kiosk, and Quit live in the popover footer instead.
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().cloned().expect("bundle icon"))
                .icon_as_template(false)
                .title("tb —") // replaced by the strip image on first data load
                .tooltip("tokenburn — click for dials")
                .on_tray_icon_event(|tray, event| {
                    // required for Position::Tray* to know where the icon is
                    tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left | MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_popover(tray.app_handle());
                    }
                })
                .build(app)?;

            // The strip's flash beat (TT-053). The popover renders two frames,
            // rest and lit, and this thread alternates them at 1 Hz while
            // Flashing is set. It lives in Rust for the same reason the
            // __tokenburnTick timer below does: macOS throttles a hidden
            // webview's timers to a crawl, so a JS interval cannot hold a
            // steady cadence while the popover is closed. The frame is cloned
            // out from under the lock before set_icon, which blocks on the
            // main thread, so a set_tray_frames push never deadlocks against
            // a swap in flight. That same queueing means a push can run on the
            // main thread while a swap sits queued behind it; FrameGen is read
            // around the set_icon so the swap notices and settles on the new
            // rest rather than leaving the old lit frame up (design doc
            // 2026-09-12 line 79). The 15s tick re-pushes frames, so the flash
            // stops within one tick of the cap resetting: "stops on its own".
            let beat = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(FLASH_HALF_PERIOD);
                let flashing = beat.state::<Flashing>().0.load(Ordering::Relaxed);
                let lit_now = beat.state::<LitPhase>().0.load(Ordering::Relaxed);
                // Flashing: swap every tick. Idle: settle on rest once, then
                // do nothing until the next push.
                let want_lit = flashing && !lit_now;
                if want_lit == lit_now {
                    continue;
                }
                let gen = beat.state::<FrameGen>().0.load(Ordering::Acquire);
                let frame = beat.state::<TrayFrames>().0.lock().ok().and_then(|g| {
                    g.as_ref()
                        .map(|(rest, lit)| if want_lit { lit.clone() } else { rest.clone() })
                });
                let Some(frame) = frame else { continue };
                // No tray for a moment around setup or teardown: skip the tick.
                let Some(tray) = beat.tray_by_id("main") else { continue };
                if tray.set_icon(Some(frame)).is_err() {
                    continue;
                }
                if beat.state::<FrameGen>().0.load(Ordering::Acquire) == gen {
                    beat.state::<LitPhase>().0.store(want_lit, Ordering::Relaxed);
                    continue;
                }
                // A push landed while that set_icon waited in the main
                // thread's queue: it stored a new pair, painted its rest and
                // reset the phase, and the frame just applied belongs to the
                // previous push. Settle on the current rest so the old strip
                // is never shown lit for half a period (design doc 2026-09-12
                // line 79: a re-push mid-flash does not stutter). The lock is
                // released before set_icon here as well.
                let rest = beat.state::<TrayFrames>().0.lock().ok()
                    .and_then(|g| g.as_ref().map(|(rest, _)| rest.clone()));
                if let Some(rest) = rest {
                    let _ = tray.set_icon(Some(rest));
                }
                beat.state::<LitPhase>().0.store(false, Ordering::Relaxed);
            });

            // The popover webview is created LAZILY, ~800ms after launch: creating
            // both webviews simultaneously at startup intermittently left the MAIN
            // window painted black on macOS (WKWebView init race — observed twice
            // in release builds, once in dev, unreproducible after sequencing).
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(800));
                // ...and 800ms is not enough on a cold start. The popover loads from
                // the store like the main window does, but the store takes ~2s to
                // spawn plus PGlite's boot, so a fixed delay builds a webview against
                // a dead port. The popover is what draws the menu-bar icon (it calls
                // set_tray_frames from dashboard/src/compact.js), so losing this race
                // costs the whole tray, silently: the window is hidden, so there is no
                // blank page to notice. Wait for the store instead of guessing.
                // TT-097: as long as the store is alive, however slow. A 30s cap
                // built the popover against a dead port and left the menu bar
                // blank until a relaunch.
                let started = std::time::Instant::now();
                while matches!(
                    store_wait(local_server_up(), store_child(&handle), started.elapsed()),
                    StoreWait::Waiting | StoreWait::Slow
                ) {
                    std::thread::sleep(std::time::Duration::from_millis(250));
                }
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    // Load the popover from the local store's own origin, not the
                    // embedded tauri:// scheme. WKWebView treats tauri://localhost as a
                    // secure context and silently refuses cleartext http:// fetches from
                    // it — no socket is ever opened, and the dashboard surfaces it only
                    // as "TypeError: Load failed". Serving both webviews from the store
                    // makes page and API same-origin plain http, which is the whole fix.
                    // Falls back to the embedded asset if the URL somehow won't parse.
                    let popover_url = tauri::Url::parse(&format!("http://127.0.0.1:{LOCAL_PORT}/compact.html"))
                        .map(WebviewUrl::External)
                        .unwrap_or_else(|_| WebviewUrl::App("compact.html".into()));
                    let built = WebviewWindowBuilder::new(&h, "popover", popover_url)
                        .title("tokenburn")
                        .inner_size(380.0, 480.0)
                        .visible(false)
                        .decorations(false)
                        .resizable(false)
                        .always_on_top(true)
                        .visible_on_all_workspaces(true)
                        .skip_taskbar(true)
                        // TT-098: the popover is never the active window when it
                        // opens, and macOS spends the first click on an inactive
                        // window activating it. Measured on macOS 26.6.2: the first
                        // click on a row icon opened nothing, the second opened
                        // the page. The popover's clicks all mean something, so
                        // the first one goes through.
                        .accept_first_mouse(true)
                        .build();
                    #[cfg(debug_assertions)]
                    eprintln!("[popover] lazy build -> {:?}", built.as_ref().map(|_| "ok").map_err(|e| e.to_string()));
                    if let Ok(win) = built {
                        // click-away: hide when focus leaves (skip fullscreen kiosk
                        // and the pinned mini-window mode)
                        let h2 = h.clone();
                        win.clone().on_window_event(move |e| {
                            #[cfg(debug_assertions)]
                            if let WindowEvent::Focused(f) = e {
                                eprintln!("[popover] focused({f})");
                            }
                            if let WindowEvent::Focused(false) = e {
                                if h2.state::<Pinned>().0.load(Ordering::Relaxed) {
                                    return;
                                }
                                if let Some(w) = h2.get_webview_window("popover") {
                                    if !w.is_fullscreen().unwrap_or(false) {
                                        let _ = w.hide();
                                        if let Ok(mut g) = h2.state::<HideStamp>().0.lock() {
                                            *g = Some(Instant::now());
                                        }
                                    }
                                }
                            }
                        });
                    }
                });
            });

            // Un-throttled strip refresh. A hidden macOS webview throttles its
            // own JS timers to a crawl, so the popover's 30s poll stalls while
            // hidden and the menu-bar strip goes stale. This Rust timer isn't
            // throttled: it evals __tokenburnTick() (host-driven eval runs even
            // in a hidden webview), forcing a fresh fetch + strip re-render on a
            // reliable cadence. Starts after the popover exists.
            let ticker = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                loop {
                    let t = ticker.clone();
                    let _ = ticker.run_on_main_thread(move || {
                        if let Some(w) = t.get_webview_window("popover") {
                            let _ = w.eval("window.__tokenburnTick && window.__tokenburnTick()");
                        }
                    });
                    std::thread::sleep(std::time::Duration::from_secs(15));
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tokenburn")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                stop_local_server(&app.state::<LocalServer>());
            }
        });
}

// Minimal base64 decoder (standard alphabet, padding tolerant) — avoids a
// dependency for one call site.
fn base64_decode(s: &str) -> Option<Vec<u8>> {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut idx = [255u8; 256];
    for (i, &c) in TBL.iter().enumerate() {
        idx[c as usize] = i as u8;
    }
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u8;
    for &c in s.as_bytes() {
        if c == b'=' || c == b'\n' || c == b'\r' {
            continue;
        }
        let v = idx[c as usize];
        if v == 255 {
            return None;
        }
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cannot_start_url_carries_the_reason_and_escapes_the_path() {
        let url = cannot_start_url(&StartProblem {
            reason: "no-start",
            node: "v18.20.4".into(),
            path: "/Users/some one/.nvm/versions/node/v18.20.4/bin/node".into(),
        });
        assert!(url.starts_with("tauri://localhost/cannot-start.html?reason=no-start&node=v18.20.4&path="));
        assert!(url.contains("/Users/some%20one/.nvm"));
        assert!(!url.contains(' '));
        assert!(url.parse::<tauri::Url>().is_ok());
    }

    #[test]
    fn a_live_store_is_waited_on_however_long_it_takes() {
        use std::time::Duration;
        let s = |n| Duration::from_secs(n);
        assert_eq!(store_wait(true, StoreChild::Running, s(41)), StoreWait::Ready);
        // 30s used to be the end of the wait; a live store is still waited on
        assert_eq!(store_wait(false, StoreChild::Running, s(29)), StoreWait::Waiting);
        assert_eq!(store_wait(false, StoreChild::Running, s(30)), StoreWait::Slow);
        assert_eq!(store_wait(false, StoreChild::Running, s(41)), StoreWait::Slow);
        assert_eq!(store_wait(false, StoreChild::Running, s(900)), StoreWait::Slow);
        // and it is still read as ready the moment it answers
        assert_eq!(store_wait(true, StoreChild::Running, s(900)), StoreWait::Ready);
        // a store that died is reported at once, not after a timeout
        assert_eq!(store_wait(false, StoreChild::Exited, s(1)), StoreWait::Failed);
        // nothing of ours starting it: the port alone, for 30s
        assert_eq!(store_wait(false, StoreChild::None, s(29)), StoreWait::Waiting);
        assert_eq!(store_wait(false, StoreChild::None, s(30)), StoreWait::Failed);
        assert_eq!(store_wait(true, StoreChild::None, s(0)), StoreWait::Ready);
    }

    #[test]
    fn a_banner_posts_only_when_macos_lets_it_show() {
        assert_eq!(banner_gate(BannerPermission::Granted), "posted");
        assert_eq!(banner_gate(BannerPermission::NotDetermined), "asking");
        assert_eq!(banner_gate(BannerPermission::Denied), "denied");
        // outside a .app bundle there is no setting; the plugin posts
        assert_eq!(banner_gate(BannerPermission::Unbundled), "posted");
    }

    #[test]
    fn query_escape_leaves_nothing_that_could_break_out_of_the_value() {
        assert_eq!(query_escape("a&b=c#d\"e<f>"), "a%26b%3Dc%23d%22e%3Cf%3E");
    }
}
