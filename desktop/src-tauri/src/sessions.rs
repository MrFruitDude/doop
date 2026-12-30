//! Several Doop servers and accounts open in the one window, side by side.
//!
//! A session is one server signed in as one account. Each one is a webview
//! of its own, a child of the main window: only the active one shows, and
//! the others stay loaded underneath, so switching is instant, a canvas keeps
//! its place and its realtime room, and nobody is signed out. Nothing
//! restarts.
//!
//! Cookies and storage belong to an origin, so sessions on different servers
//! share the window's one browser store, and the first session on a server
//! is signed in as the app always was there. A second account on a server
//! the window already has needs a store of its own: that session's webview
//! gets a `data_directory` (`Session-<id>`: directly inside CEF's root cache
//! path, the only place Chromium makes a profile; under `sessions/` in the
//! app's local data directory elsewhere), deleted when the session closes.
//!
//! The tab strip stays the page's (src/components/DesktopTabs.tsx), and
//! every page draws every session's tabs: a page reports its own
//! (`sessions_report`), the shell keeps them in `sessions.json` beside the
//! open sessions, and sends the list to every loaded page as a
//! `doop-sessions` DOM event (`Webview::eval`: a Tauri event reaches every
//! page that listens, so it cannot be sent to one). A tab of another session
//! activates that session at that tab (`sessions_activate`). A session is
//! loaded the first time it is shown, so a relaunch with five sessions open
//! loads one page.
//!
//! Each page knows which session it is (`window.__DOOP_SESSION__`, set
//! before it loads) and whether it is the active one (`active` in the
//! event), and leaves window-wide keys, menus and doop:// links to the
//! active page. Shells advertise this with `__DOOP_SESSIONS__`.
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewUrl};

use crate::server;

/// The main window: every session's webview is its child.
pub const WINDOW: &str = "main";
const LABEL_PREFIX: &str = "s-";
/// The most sessions one window keeps open.
const MAX_SESSIONS: usize = 12;
/// The most tabs a page may report for its session.
const MAX_TABS: usize = 60;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Account {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub email: String,
    /// an absolute URL on the session's own server
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Tab {
    pub id: String,
    pub name: String,
    /// the team its canvas lives in; none for a personal canvas or one not
    /// opened yet
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
}

/// A canvas in the session account's personal space, as its page reports it:
/// every account's personal canvases show together, as one Personal.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalCanvas {
    pub id: String,
    pub name: String,
    /// milliseconds since the epoch, as the server answers them
    #[serde(default)]
    pub created_at: f64,
    #[serde(default)]
    pub updated_at: f64,
    #[serde(default)]
    pub frame_count: u32,
    /// on the list because someone invited the account to it
    #[serde(default)]
    pub shared: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_frame_id: Option<String>,
}

/// A team the session's account is in, as its page reports it: to the person
/// every team is one list, whichever server it lives on.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Team {
    pub id: String,
    pub name: String,
    /// an absolute URL on the session's own server
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    /// the server's origin
    pub server: String,
    /// a browser store of its own, for a second account on a server
    #[serde(default)]
    pub own_store: bool,
    /// the team name the server's page reports
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// who is signed in, as the page last said; none while signed out
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<Account>,
    #[serde(default)]
    pub tabs: Vec<Tab>,
    #[serde(default)]
    pub teams: Vec<Team>,
    #[serde(default)]
    pub personal: Vec<PersonalCanvas>,
    /// where the page was, for the next load
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
struct Saved {
    active: String,
    sessions: Vec<Session>,
    /// the window's appearance, kept here so every session's page shares it
    #[serde(default)]
    appearance: Appearance,
}

/// How the app looks: theme, colour scheme and canvas panel layout. These are
/// the device's, not a server's, but each page keeps them in its server's
/// browser storage, which is per server; so the shell keeps one copy for the
/// whole window and hands it to every page, and switching teams changes
/// nothing. The values are the page's own words (`dark`, `papyrus`, `docked`):
/// the shell only checks their shape, so a new scheme needs no desktop release.
/// Shells from 0.24 and 0.25 also kept a `shared` flag ("Only here"); a file
/// that has one still loads, and the flag is dropped.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panels: Option<String>,
    /// counts every change, so a page reloading with the value its webview
    /// was built with can tell it is older than the one it last applied
    #[serde(default)]
    pub rev: u64,
}

/// A change a page asks for: only the parts it names. `seed` fills only the
/// parts the window has no value for yet: a page starting up offers its own
/// look, and never undoes one another page set meanwhile.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceReport {
    #[serde(default)]
    seed: bool,
    #[serde(default)]
    theme: Option<String>,
    #[serde(default)]
    scheme: Option<String>,
    #[serde(default)]
    panels: Option<String>,
}

/// An appearance value as the app writes them: a short lowercase word.
fn plain_word(value: &str) -> bool {
    !value.is_empty() && value.len() <= 24 && value.chars().all(|c| c.is_ascii_lowercase() || c == '-')
}

/// Applies a page's appearance change; true when anything changed.
fn apply_appearance(appearance: &mut Appearance, report: AppearanceReport) -> bool {
    let before = appearance.clone();
    for (slot, value) in [
        (&mut appearance.theme, report.theme),
        (&mut appearance.scheme, report.scheme),
        (&mut appearance.panels, report.panels),
    ] {
        if report.seed && slot.is_some() {
            continue;
        }
        if let Some(value) = value.filter(|v| plain_word(v)) {
            *slot = Some(value);
        }
    }
    let changed = *appearance != before;
    if changed {
        appearance.rev = before.rev + 1;
    }
    changed
}

#[derive(Default)]
pub struct Sessions {
    inner: Mutex<State>,
}

#[derive(Default)]
struct State {
    saved: Saved,
    /// sessions whose webview exists
    loaded: HashSet<String>,
    /// origins already granted the shell's IPC this run
    granted: HashSet<String>,
    /// the session the WebKit migration lands in (macOS, first Chromium launch)
    migrating: Option<String>,
}

pub fn label(id: &str) -> String {
    format!("{LABEL_PREFIX}{id}")
}

fn id_of(label: &str) -> Option<&str> {
    label.strip_prefix(LABEL_PREFIX)
}

/// A short id nothing else in the file has.
fn new_id(taken: &[Session]) -> String {
    let mut seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    loop {
        // splitmix-style scramble, so ids made a nanosecond apart differ in every digit
        seed = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = seed as u64;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        let id = format!("{:08x}", (z ^ (z >> 31)) as u32);
        if !taken.iter().any(|s| s.id == id) {
            return id;
        }
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    let name = if cfg!(debug_assertions) {
        "sessions-dev.json"
    } else {
        "sessions.json"
    };
    app.path().app_config_dir().ok().map(|dir| dir.join(name))
}

/// The saved sessions, forgivingly: an entry that does not read, or whose
/// server is not one the app may open, is dropped.
fn parse(text: &str) -> Saved {
    let mut saved: Saved = serde_json::from_str(text).unwrap_or_default();
    saved.sessions.retain(|s| server::normalize(&s.server).is_ok() && !s.id.is_empty());
    saved.sessions.truncate(MAX_SESSIONS);
    if !saved.sessions.iter().any(|s| s.id == saved.active) {
        saved.active = saved.sessions.first().map(|s| s.id.clone()).unwrap_or_default();
    }
    saved
}

fn read(app: &AppHandle) -> Saved {
    file(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .map(|text| parse(&text))
        .unwrap_or_default()
}

fn write(app: &AppHandle, saved: &Saved) {
    let Some(path) = file(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    match serde_json::to_string_pretty(saved) {
        Ok(text) => {
            let temp = path.with_extension("json.tmp");
            if std::fs::write(&temp, text).is_ok() {
                let _ = std::fs::rename(temp, path);
            }
        }
        Err(error) => eprintln!("Saving the open sessions failed: {error}"),
    }
}

/// The folder name of a session's own store. Chromium makes a profile only
/// directly inside its root cache path (a nested folder fails, and CEF then
/// falls back to a store in memory that forgets the sign-in), so on CEF it
/// is a direct child of that root; the system webviews keep theirs under
/// `sessions/` in the app's local data directory.
const STORE_PREFIX: &str = "Session-";

fn store_name(id: &str) -> String {
    format!("{STORE_PREFIX}{id}")
}

/// Where a session with a store of its own keeps it. CEF takes a path
/// relative to its root cache path; the system webviews an absolute one.
fn store_dir(app: &AppHandle, id: &str) -> Option<PathBuf> {
    #[cfg(chromium)]
    {
        let _ = app;
        Some(PathBuf::from(store_name(id)))
    }
    #[cfg(not(chromium))]
    {
        stores_root(app).map(|root| root.join(store_name(id)))
    }
}

/// The folder every session's own store sits in.
fn stores_root(app: &AppHandle) -> Option<PathBuf> {
    #[cfg(chromium)]
    {
        let _ = app;
        crate::chromium_profile_dir()
    }
    #[cfg(not(chromium))]
    {
        app.path().app_local_data_dir().ok().map(|dir| dir.join("sessions"))
    }
}

/// The same folder as an absolute path, to delete it.
fn store_path(app: &AppHandle, id: &str) -> Option<PathBuf> {
    stores_root(app).map(|root| root.join(store_name(id)))
}

/// Deletes the stores no open session uses: a session closed while its
/// webview still held the folder, or one closed by a crash.
fn sweep_stores(app: &AppHandle, saved: &Saved) {
    let Some(root) = stores_root(app) else { return };
    let Ok(entries) = std::fs::read_dir(&root) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(id) = name.strip_prefix(STORE_PREFIX) else { continue };
        let used = saved.sessions.iter().any(|s| s.own_store && s.id == id);
        if !used {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// The session a webview shows.
pub fn session_of(app: &AppHandle, webview_label: &str) -> Option<Session> {
    let id = id_of(webview_label)?;
    let sessions = app.state::<Sessions>();
    let state = sessions.inner.lock().ok()?;
    state.saved.sessions.iter().find(|s| s.id == id).cloned()
}

/// The server a webview's page belongs to: its session's, else the server
/// the app launched with (a page in a window this module did not make).
pub fn server_of(app: &AppHandle, webview_label: &str) -> String {
    session_of(app, webview_label)
        .map(|s| s.server)
        .unwrap_or_else(|| server::active(app).to_string())
}

/// What the keychain files a session's per-account secrets under: the
/// server for the first account there, the server and session for another.
pub fn account_key(app: &AppHandle, webview_label: &str) -> String {
    match session_of(app, webview_label) {
        Some(s) if s.own_store => format!("{}#{}", s.server, s.id),
        Some(s) => s.server,
        None => server::active(app).to_string(),
    }
}

pub fn active_label(app: &AppHandle) -> Option<String> {
    let sessions = app.state::<Sessions>();
    let state = sessions.inner.lock().ok()?;
    Some(label(&state.saved.active))
}

/// The list as pages read it: the sessions in strip order, the active one's id.
fn view(state: &State) -> Value {
    json!({
        "active": state.saved.active,
        "appearance": state.saved.appearance,
        "sessions": state.saved.sessions.iter().map(|s| json!({
            "id": s.id,
            "server": s.server,
            "ownStore": s.own_store,
            "name": s.name,
            "account": s.account,
            "tabs": s.tabs,
            "teams": s.teams,
            "personal": s.personal,
            "loaded": state.loaded.contains(&s.id),
        })).collect::<Vec<_>>(),
    })
}

/// Sends the list to every loaded page.
fn broadcast(app: &AppHandle) {
    let Some(window) = app.get_window(WINDOW) else { return };
    let (payload, loaded) = {
        let sessions = app.state::<Sessions>();
        let Ok(state) = sessions.inner.lock() else { return };
        (view(&state), state.loaded.clone())
    };
    let script = format!(
        "window.dispatchEvent(new CustomEvent('doop-sessions', {{ detail: {payload} }}))"
    );
    for webview in window.webviews() {
        if id_of(webview.label()).is_some_and(|id| loaded.contains(id)) {
            let _ = webview.eval(&script);
        }
    }
}

/// Hands one page a path to open in place, without a load.
fn send_path(app: &AppHandle, id: &str, path: &str) {
    if let Some(webview) = app.get_webview(&label(id)) {
        let detail = json!({ "path": path });
        let _ = webview.eval(&format!(
            "window.dispatchEvent(new CustomEvent('doop-session-open', {{ detail: {detail} }}))"
        ));
    }
}

/// Lets `server`'s pages use the shell's IPC, once per origin and run.
fn grant(app: &AppHandle, origin: &str) -> Result<(), String> {
    {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        if state.granted.contains(origin) {
            return Ok(());
        }
    }
    let count = {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        state.granted.len()
    };
    server::grant_origin(app, origin, count)?;
    let sessions = app.state::<Sessions>();
    let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
    state.granted.insert(origin.to_string());
    Ok(())
}

/// A path the app opens, kept to the page's own: never a scheme or host.
fn clean_path(path: &str) -> Option<String> {
    let path = path.trim();
    if !path.starts_with('/') || path.starts_with("//") || path.len() > 2048 {
        return None;
    }
    if path.chars().any(|c| c.is_control() || c == '\\') {
        return None;
    }
    Some(path.to_string())
}

fn entry_url(session: &Session, path: Option<&str>) -> Result<Url, String> {
    let path = path
        .and_then(clean_path)
        .or_else(|| session.path.as_deref().and_then(clean_path))
        .unwrap_or_else(|| "/auth".into());
    Url::parse(&format!("{}{}", session.server, path)).map_err(|e| e.to_string())
}

/// Builds a session's webview into the window, hidden unless it is to show.
fn load(app: &AppHandle, session: &Session, url: Url, visible: bool, launch: bool) -> Result<(), String> {
    let window = app.get_window(WINDOW).ok_or("The window is gone.")?;
    grant(app, &session.server)?;
    let migrating = {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        state.migrating.as_deref() == Some(session.id.as_str())
    };
    let appearance = {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        serde_json::to_string(&state.saved.appearance).map_err(|e| e.to_string())?
    };
    // the launch page alone takes the doop:// link the app was opened with;
    // the appearance is there before the page's first paint (index.html)
    let marker = format!(
        "{} window.__DOOP_SESSION__ = '{}'; window.__DOOP_SESSIONS__ = true; window.__DOOP_SESSION_LAUNCH__ = {}; window.__DOOP_APPEARANCE__ = {};",
        crate::desktop_marker(app),
        session.id,
        launch,
        appearance
    );
    let store = if session.own_store {
        store_dir(app, &session.id)
    } else {
        None
    };
    let builder = crate::webview_builder(
        app,
        &label(&session.id),
        WebviewUrl::External(url),
        marker,
        server::app_hosts(&session.server),
        migrating,
        store,
    );
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    #[cfg(chromium)]
    let webview = window
        .add_child(
            builder
                .position(tauri::LogicalPosition::new(0.0, 0.0))
                .size(size)
                .auto_resize(),
        )
        .map_err(|e| e.to_string())?;
    #[cfg(not(chromium))]
    let webview = window
        .add_child(builder.auto_resize(), tauri::LogicalPosition::new(0.0, 0.0), size)
        .map_err(|e| e.to_string())?;
    #[cfg(all(chromium, target_os = "linux"))]
    crate::pinch::hear(&webview);
    if !visible {
        let _ = webview.hide();
    }
    let sessions = app.state::<Sessions>();
    let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
    state.loaded.insert(session.id.clone());
    Ok(())
}

/// Shows session `id`, loading it the first time (at `path`, else where it
/// was), and hides the one that showed. A loaded page is handed `path` to
/// open in place.
pub fn activate(app: &AppHandle, id: &str, path: Option<&str>) -> Result<(), String> {
    let (session, was, loaded) = {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let session = state
            .saved
            .sessions
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or("That session is closed.")?;
        let was = std::mem::replace(&mut state.saved.active, id.to_string());
        let loaded = state.loaded.contains(id);
        write(app, &state.saved);
        (session, was, loaded)
    };
    if loaded {
        if let Some(webview) = app.get_webview(&label(id)) {
            let _ = webview.show();
            let _ = webview.set_focus();
        }
        if let Some(path) = path.and_then(clean_path) {
            send_path(app, id, &path);
        }
    } else {
        load(app, &session, entry_url(&session, path)?, true, false)?;
        if let Some(webview) = app.get_webview(&label(id)) {
            let _ = webview.set_focus();
        }
    }
    if was != id {
        if let Some(webview) = app.get_webview(&label(&was)) {
            let _ = webview.hide();
        }
    }
    broadcast(app);
    Ok(())
}

/// Opens the window's sessions at launch: the active one loaded and shown,
/// the rest left until first shown. A first launch makes one session for the
/// server the app was pointed at.
pub fn start(app: &AppHandle, landing: Option<Url>) -> Result<(), String> {
    let mut saved = read(app);
    if saved.sessions.is_empty() {
        let id = new_id(&[]);
        saved.sessions.push(Session {
            id: id.clone(),
            server: server::active(app).to_string(),
            own_store: false,
            name: None,
            account: None,
            tabs: Vec::new(),
            teams: Vec::new(),
            personal: Vec::new(),
            path: None,
        });
        saved.active = id;
    }
    sweep_stores(app, &saved);
    write(app, &saved);
    let active = saved
        .sessions
        .iter()
        .find(|s| s.id == saved.active)
        .cloned()
        .ok_or("No session to open.")?;
    {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        state.saved = saved;
        if landing.is_some() {
            state.migrating = Some(active.id.clone());
        }
    }
    let url = match landing {
        Some(url) => url,
        None => entry_url(&active, Some("/auth"))?,
    };
    load(app, &active, url, true, true)
}

/// Shows `server`, signed in as the account the window already has there,
/// or opens it as a new session: with a store of its own when `new_account`
/// (or when the server's shared store is already some session's). A signed
/// out page asking is pointed at the server instead, so a fresh window does
/// not keep an empty session behind.
pub fn open(app: &AppHandle, from: Option<&str>, server: &str, new_account: bool, path: Option<&str>) -> Result<String, String> {
    let (existing, shared_taken, retarget) = {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let same = |s: &&Session| server::same_server(&s.server, server);
        let existing = state.saved.sessions.iter().filter(same).find(|_| !new_account).map(|s| s.id.clone());
        let shared_taken = state.saved.sessions.iter().filter(same).any(|s| !s.own_store);
        let retarget = from
            .and_then(id_of)
            .and_then(|id| state.saved.sessions.iter().find(|s| s.id == id))
            .filter(|s| s.account.is_none() && !new_account && !s.own_store)
            .map(|s| s.id.clone());
        if existing.is_none() && retarget.is_none() && state.saved.sessions.len() >= MAX_SESSIONS {
            return Err(format!("Close a session first: one window keeps {MAX_SESSIONS} at most."));
        }
        (existing, shared_taken, retarget)
    };
    if let Some(id) = existing {
        activate(app, &id, path)?;
        return Ok(id);
    }
    if let Some(id) = retarget {
        retarget_session(app, &id, server)?;
        return Ok(id);
    }
    let id = {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let id = new_id(&state.saved.sessions);
        let at = state
            .saved
            .sessions
            .iter()
            .position(|s| s.id == state.saved.active)
            .map_or(state.saved.sessions.len(), |i| i + 1);
        state.saved.sessions.insert(
            at,
            Session {
                id: id.clone(),
                server: server.to_string(),
                own_store: new_account || shared_taken,
                name: None,
                account: None,
                tabs: Vec::new(),
                teams: Vec::new(),
                personal: Vec::new(),
                path: None,
            },
        );
        id
    };
    activate(app, &id, path)?;
    Ok(id)
}

/// The page a typed address names on its server (an invite's `/join/<code>`),
/// or none for the server's front door.
fn address_path(url: &str) -> Option<String> {
    let parsed = Url::parse(url.trim()).ok()?;
    let mut path = parsed.path().to_string();
    if let Some(query) = parsed.query() {
        path.push('?');
        path.push_str(query);
    }
    clean_path(&path).filter(|p| p != "/")
}

/// Points session `id` at another server, in place: its page goes there.
pub fn retarget_session(app: &AppHandle, id: &str, server: &str) -> Result<(), String> {
    let session = {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let session = state
            .saved
            .sessions
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or("That session is closed.")?;
        session.server = server.to_string();
        session.name = None;
        session.account = None;
        session.tabs.clear();
        session.teams.clear();
        session.personal.clear();
        session.path = None;
        let session = session.clone();
        write(app, &state.saved);
        session
    };
    let loaded = {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        state.loaded.remove(id)
    };
    if loaded {
        // the navigation allowlist and the IPC grant belong to the webview,
        // so a new server gets a new one
        if let Some(webview) = app.get_webview(&label(id)) {
            let _ = webview.close();
        }
    }
    let active = active_label(app).as_deref() == Some(label(id).as_str());
    load(app, &session, entry_url(&session, Some("/auth"))?, active, false)?;
    broadcast(app);
    Ok(())
}

/// Closes session `id`: its webview, its entry and, for a second account,
/// its browser store. The last session cannot close: there would be no page.
pub fn close(app: &AppHandle, id: &str) -> Result<(), String> {
    let (next, own_store) = {
        let sessions = app.state::<Sessions>();
        let state = sessions.inner.lock().map_err(|e| e.to_string())?;
        if state.saved.sessions.len() <= 1 {
            return Err("The window needs one session.".into());
        }
        let at = state.saved.sessions.iter().position(|s| s.id == id).ok_or("That session is closed.")?;
        let next = if state.saved.active == id {
            let neighbour = state.saved.sessions.get(at + 1).or_else(|| at.checked_sub(1).and_then(|i| state.saved.sessions.get(i)));
            neighbour.map(|s| s.id.clone())
        } else {
            None
        };
        (next, state.saved.sessions[at].own_store)
    };
    if let Some(next) = next {
        activate(app, &next, None)?;
    }
    {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        state.saved.sessions.retain(|s| s.id != id);
        state.loaded.remove(id);
        write(app, &state.saved);
    }
    if let Some(webview) = app.get_webview(&label(id)) {
        let _ = webview.close();
    }
    if own_store {
        // the closing webview may still hold the folder; whatever is left
        // goes at the next launch's sweep
        let app = app.clone();
        let id = id.to_string();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(2));
            if let Some(path) = store_path(&app, &id) {
                let _ = std::fs::remove_dir_all(path);
            }
        });
    }
    broadcast(app);
    Ok(())
}

/// A report a page makes about its own session: its server's name, who is
/// signed in, the teams that account is in, its tabs and where it is.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    account: Option<Account>,
    #[serde(default)]
    signed_out: bool,
    #[serde(default)]
    tabs: Option<Vec<Tab>>,
    #[serde(default)]
    teams: Option<Vec<Team>>,
    #[serde(default)]
    personal: Option<Vec<PersonalCanvas>>,
    #[serde(default)]
    path: Option<String>,
    /// the window's appearance, not this session's: see `Appearance`
    #[serde(default)]
    appearance: Option<AppearanceReport>,
}

/// The most personal canvases a page may report for its account.
const MAX_PERSONAL: usize = 300;

/// The most teams a page may report for its account.
const MAX_TEAMS: usize = 100;

/// An id as the app writes them: a short run of letters, digits, - and _.
fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A picture URL kept only when it is on the session's own server.
fn own_image(url: Option<String>, server: &str) -> Option<String> {
    url.filter(|url| Url::parse(url).is_ok_and(|u| server::same_server(&u.origin().ascii_serialization(), server)))
}

fn clip(text: &str, max: usize) -> String {
    let line: String = text.chars().filter(|c| !c.is_control()).collect();
    line.trim().chars().take(max).collect()
}

/// Applies a report to `session`; true when anything a page shows changed.
fn apply(session: &mut Session, report: Report) -> bool {
    let before = session.clone();
    if let Some(name) = report.name.as_deref().map(|n| clip(n, 60)).filter(|n| !n.is_empty()) {
        session.name = Some(name);
    }
    if report.signed_out {
        session.account = None;
    } else if let Some(account) = report.account {
        let image = own_image(account.image, &session.server);
        session.account = Some(Account {
            name: clip(&account.name, 80),
            email: clip(&account.email, 120),
            image,
        });
    }
    if let Some(tabs) = report.tabs {
        session.tabs = tabs
            .into_iter()
            .filter(|t| plain_id(&t.id))
            .take(MAX_TABS)
            .map(|t| Tab {
                name: clip(&t.name, 120),
                team: t.team.filter(|team| plain_id(team)),
                id: t.id,
            })
            .collect();
    }
    if let Some(teams) = report.teams {
        session.teams = teams
            .into_iter()
            .filter(|t| plain_id(&t.id))
            .take(MAX_TEAMS)
            .map(|t| Team {
                name: clip(&t.name, 80),
                image: own_image(t.image, &session.server),
                id: t.id,
            })
            .collect();
    }
    if let Some(personal) = report.personal {
        session.personal = personal
            .into_iter()
            .filter(|c| plain_id(&c.id))
            .take(MAX_PERSONAL)
            .map(|c| PersonalCanvas {
                name: clip(&c.name, 120),
                created_at: if c.created_at.is_finite() { c.created_at } else { 0.0 },
                updated_at: if c.updated_at.is_finite() { c.updated_at } else { 0.0 },
                preview_frame_id: c.preview_frame_id.filter(|f| plain_id(f)),
                ..c
            })
            .collect();
    }
    if let Some(path) = report.path.as_deref().and_then(clean_path) {
        session.path = Some(path);
    }
    // where the page is changes on every click and no other page draws it
    let mut shown = session.clone();
    shown.path = before.path.clone();
    shown != before
}

#[tauri::command]
pub fn sessions_list(app: AppHandle) -> Result<Value, String> {
    let sessions = app.state::<Sessions>();
    let state = sessions.inner.lock().map_err(|e| e.to_string())?;
    Ok(view(&state))
}

#[tauri::command]
pub fn sessions_report(app: AppHandle, webview: tauri::Webview, report: Report) -> Result<(), String> {
    let id = id_of(webview.label()).ok_or("This page is not a session.")?.to_string();
    let changed = {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let mut report = report;
        let appearance = report.appearance.take();
        let session = state.saved.sessions.iter_mut().find(|s| s.id == id).ok_or("That session is closed.")?;
        let mut changed = apply(session, report);
        if let Some(appearance) = appearance {
            changed |= apply_appearance(&mut state.saved.appearance, appearance);
        }
        write(app.app_handle(), &state.saved);
        changed
    };
    if changed {
        broadcast(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn sessions_activate(app: AppHandle, id: String, path: Option<String>) -> Result<(), String> {
    activate(&app, &id, path.as_deref())
}

/// A tab of another session closed from this page's strip: the shell's
/// copy drops it at once, and that session's page, when loaded, closes it.
#[tauri::command]
pub fn sessions_close_tab(app: AppHandle, id: String, tab: String) -> Result<(), String> {
    {
        let sessions = app.state::<Sessions>();
        let mut state = sessions.inner.lock().map_err(|e| e.to_string())?;
        let session = state.saved.sessions.iter_mut().find(|s| s.id == id).ok_or("That session is closed.")?;
        session.tabs.retain(|t| t.id != tab);
        write(app.app_handle(), &state.saved);
    }
    if let Some(webview) = app.get_webview(&label(&id)) {
        let detail = json!({ "tab": tab });
        let _ = webview.eval(&format!(
            "window.dispatchEvent(new CustomEvent('doop-session-close-tab', {{ detail: {detail} }}))"
        ));
    }
    broadcast(&app);
    Ok(())
}

/// Opens `url` as a session (see `open`): checks a Doop server answers there
/// and, for a server this app has never opened, asks the person to trust it.
/// A link to a page there (a team invite) opens that page.
/// Resolves to the session's id, or null when the person said no.
#[tauri::command]
pub async fn sessions_open(app: AppHandle, webview: tauri::Webview, url: String, new_account: Option<bool>) -> Result<Option<String>, String> {
    let Some(server) = server::checked(&app, &url).await? else {
        return Ok(None);
    };
    server::remember(&app, &server);
    let path = address_path(&url);
    open(&app, Some(webview.label()), &server, new_account.unwrap_or(false), path.as_deref()).map(Some)
}

#[tauri::command]
pub fn sessions_close(app: AppHandle, id: String) -> Result<(), String> {
    close(&app, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: &str, server: &str) -> Session {
        Session {
            id: id.into(),
            server: server.into(),
            own_store: false,
            name: None,
            account: None,
            tabs: Vec::new(),
            teams: Vec::new(),
            personal: Vec::new(),
            path: None,
        }
    }

    #[test]
    fn reads_the_saved_sessions_forgivingly() {
        assert_eq!(parse("not json"), Saved::default());
        let saved = parse(
            r#"{"active":"gone","sessions":[
                {"id":"a1","server":"https://doop.design"},
                {"id":"b2","server":"ftp://nope"},
                {"id":"","server":"https://x.example"},
                {"id":"c3","server":"https://doop.lumomeals.com","ownStore":true,"tabs":[{"id":"t","name":"T"}]}
            ]}"#,
        );
        assert_eq!(saved.sessions.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["a1", "c3"]);
        // an active session that is gone falls back to the first
        assert_eq!(saved.active, "a1");
        assert!(saved.sessions[1].own_store);
        assert_eq!(saved.sessions[1].tabs.len(), 1);
    }

    #[test]
    fn a_file_from_before_the_shared_appearance_loads() {
        // written by a shell that kept no appearance: every session stays open
        let saved = parse(r#"{"active":"a1","sessions":[{"id":"a1","server":"https://doop.design"}]}"#);
        assert_eq!(saved.sessions.len(), 1);
        assert_eq!(saved.appearance, Appearance::default());
    }

    #[test]
    fn an_only_here_file_keeps_its_look_and_drops_the_flag() {
        let saved = parse(
            r#"{"active":"a1","sessions":[{"id":"a1","server":"https://doop.design"}],"appearance":{"shared":false,"theme":"dark","rev":4}}"#,
        );
        assert_eq!(saved.appearance.theme.as_deref(), Some("dark"));
        assert_eq!(saved.appearance.rev, 4);
        assert!(!serde_json::to_string(&saved.appearance).unwrap().contains("shared"));
    }

    #[test]
    fn an_appearance_change_keeps_to_plain_words_and_counts() {
        let mut look = Appearance::default();
        let changed = apply_appearance(
            &mut look,
            AppearanceReport {
                theme: Some("dark".into()),
                scheme: Some("papyrus'; alert(1); '".into()),
                panels: Some("docked".into()),
                ..Default::default()
            },
        );
        assert!(changed);
        assert_eq!(look.theme.as_deref(), Some("dark"));
        // a value that is not a plain word is dropped, never stored or sent to a page
        assert_eq!(look.scheme, None);
        assert_eq!(look.panels.as_deref(), Some("docked"));
        assert_eq!(look.rev, 1);
        // the same values again change nothing, and the count stays
        assert!(!apply_appearance(&mut look, AppearanceReport { theme: Some("dark".into()), ..Default::default() }));
        assert_eq!(look.rev, 1);
    }

    #[test]
    fn a_seed_fills_only_what_the_window_has_none_of() {
        let mut look = Appearance { theme: Some("dark".into()), rev: 3, ..Default::default() };
        let seed = |theme: &str, scheme: &str| AppearanceReport {
            seed: true,
            theme: Some(theme.into()),
            scheme: Some(scheme.into()),
            panels: None,
        };
        assert!(apply_appearance(&mut look, seed("light", "zoop")));
        assert_eq!(look.theme.as_deref(), Some("dark"));
        assert_eq!(look.scheme.as_deref(), Some("zoop"));
        assert_eq!(look.rev, 4);
        // a second page seeding a moment later changes nothing
        assert!(!apply_appearance(&mut look, seed("light", "papyrus")));
        assert_eq!(look.scheme.as_deref(), Some("zoop"));
        assert_eq!(look.rev, 4);
    }

    #[test]
    fn ids_never_repeat_one_in_the_file() {
        let mut taken = Vec::new();
        for _ in 0..200 {
            let id = new_id(&taken);
            assert_eq!(id.len(), 8);
            assert!(!taken.iter().any(|s: &Session| s.id == id));
            taken.push(session(&id, "https://doop.design"));
        }
    }

    #[test]
    fn a_store_is_named_for_its_session_alone() {
        // a direct child of the root on CEF: Chromium refuses a nested profile
        assert_eq!(store_name("ab12cd34"), "Session-ab12cd34");
        assert!(!store_name("ab12cd34").contains('/'));
    }

    #[test]
    fn labels_round_trip() {
        assert_eq!(id_of(&label("abc12345")), Some("abc12345"));
        assert_eq!(id_of("main"), None);
    }

    #[test]
    fn opens_only_paths_of_the_page_own() {
        assert_eq!(clean_path("/c/abc?frame=1").as_deref(), Some("/c/abc?frame=1"));
        assert_eq!(clean_path("//evil.example/x"), None);
        assert_eq!(clean_path("https://evil.example"), None);
        assert_eq!(clean_path("/a\\b"), None);
        assert_eq!(clean_path("/a\nb"), None);
    }

    #[test]
    fn an_invite_link_opens_its_page() {
        assert_eq!(address_path("https://team.example/join/abc123").as_deref(), Some("/join/abc123"));
        assert_eq!(address_path("https://team.example/c/x?frame=1").as_deref(), Some("/c/x?frame=1"));
        assert_eq!(address_path("https://team.example/"), None);
        assert_eq!(address_path("team.example"), None);
    }

    #[test]
    fn a_fresh_load_opens_where_the_page_was() {
        let mut s = session("a", "https://doop.design");
        assert_eq!(entry_url(&s, None).unwrap().as_str(), "https://doop.design/auth");
        s.path = Some("/c/xyz".into());
        assert_eq!(entry_url(&s, None).unwrap().as_str(), "https://doop.design/c/xyz");
        assert_eq!(entry_url(&s, Some("/c/other")).unwrap().as_str(), "https://doop.design/c/other");
        assert_eq!(entry_url(&s, Some("//x.example")).unwrap().as_str(), "https://doop.design/c/xyz");
    }

    #[test]
    fn a_report_keeps_to_its_own_server_and_shape() {
        let mut s = session("a", "https://doop.design");
        let changed = apply(
            &mut s,
            Report {
                name: Some("  Lumo\n".into()),
                account: Some(Account {
                    name: "Ana".into(),
                    email: "ana@example.com".into(),
                    image: Some("https://evil.example/a.png".into()),
                }),
                signed_out: false,
                personal: Some(vec![
                    PersonalCanvas {
                        id: "c9".into(),
                        name: "Moodboard".into(),
                        created_at: 1.0,
                        updated_at: f64::NAN,
                        frame_count: 3,
                        shared: false,
                        preview_frame_id: Some("bad frame!".into()),
                    },
                    PersonalCanvas {
                        id: "no good".into(),
                        name: "x".into(),
                        created_at: 0.0,
                        updated_at: 0.0,
                        frame_count: 0,
                        shared: false,
                        preview_frame_id: None,
                    },
                ]),
                teams: Some(vec![
                    Team { id: "ws_1".into(), name: "Kitchen ops".into(), image: Some("https://doop.design/a/k.png".into()) },
                    Team { id: "ws 2".into(), name: "bad id".into(), image: None },
                    Team { id: "ws_3".into(), name: "Elsewhere".into(), image: Some("https://evil.example/x.png".into()) },
                ]),
                tabs: Some(vec![
                    Tab { id: "abc".into(), name: "Home".into(), team: Some("ws_1".into()) },
                    Tab { id: "bad id!".into(), name: "x".into(), team: None },
                ]),
                path: Some("/c/abc".into()),
                appearance: None,
            },
        );
        assert!(changed);
        assert_eq!(s.name.as_deref(), Some("Lumo"));
        // personal canvases keep to plain ids and finite times
        assert_eq!(s.personal.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["c9"]);
        assert_eq!(s.personal[0].preview_frame_id, None);
        assert_eq!(s.personal[0].updated_at, 0.0);
        // a picture from another server is dropped
        assert_eq!(s.account.as_ref().unwrap().image, None);
        assert_eq!(s.tabs, vec![Tab { id: "abc".into(), name: "Home".into(), team: Some("ws_1".into()) }]);
        assert_eq!(s.path.as_deref(), Some("/c/abc"));
        // teams keep to plain ids, and a picture only from the session's server
        assert_eq!(
            s.teams,
            vec![
                Team { id: "ws_1".into(), name: "Kitchen ops".into(), image: Some("https://doop.design/a/k.png".into()) },
                Team { id: "ws_3".into(), name: "Elsewhere".into(), image: None },
            ]
        );

        // moving around alone changes nothing another page draws
        let moved = apply(&mut s, Report { name: None, account: None, signed_out: false, tabs: None, teams: None, personal: None, path: Some("/".into()), appearance: None });
        assert!(!moved);
        assert_eq!(s.path.as_deref(), Some("/"));

        let out = apply(&mut s, Report { name: None, account: None, signed_out: true, tabs: None, teams: None, personal: None, path: None, appearance: None });
        assert!(out);
        assert!(s.account.is_none());
    }
}
