//! Which Doop server the shell opens. Official builds open doop.design (or
//! the `DOOP_APP_URL` they were built with); the sign-in screen's server
//! settings (src/components/ServerSettings.tsx) let a person point the same
//! build at a self-hosted instance instead, through `server_choose`.
//!
//! The choice is the server's origin in `server.json` in the app's data
//! directory (`server-dev.json` for debug builds, which otherwise open the
//! local dev server). It is read once at launch: the navigation allowlist,
//! the remote IPC grant and the first page all follow it, so changing it
//! restarts the app.
//!
//! The IPC grant is capabilities/default.json with its remote URLs swapped
//! for the chosen origin, added at runtime: that file is the one list of
//! what a page may ask the shell for, and a chosen server gets exactly that.
//! It is also why a change needs the person's say-so in a native dialog. The
//! asking page is the current server's, and the next one can run Claude Code
//! on this computer, read fonts the person picks and write their Codex and
//! Claude settings.
//!
//! A server that never loads leaves no page to change it from. So at launch
//! the shell checks a chosen server answers and, when it does not, asks in a
//! native dialog whether to try again or go back to doop.design (every
//! platform: Windows and Linux have no menu bar), and on macOS the app menu
//! also has "Use doop.design…" while another server is chosen.
//!
//! Every server the app opens is remembered in `servers.json` beside it
//! (`servers-dev.json` for debug builds), newest first, with the team name its
//! page reports (`servers_name`). The account menu lists them (`servers_list`,
//! src/lib/teamServers.ts), and switching back to one asks a plain "Switch to
//! …?" instead of the trust warning, which the person already answered for it.
//! Shells advertise this with `__DOOP_SERVERS__`.
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url};

const CAPABILITY: &str = include_str!("../capabilities/default.json");
const CONNECT: &str = "Connect";
const SWITCH: &str = "Switch";
const CANCEL: &str = "Cancel";
const RETRY: &str = "Try Again";
/// How long a server gets to answer the check before it counts as absent.
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);

static ACTIVE: OnceLock<String> = OnceLock::new();

/// The server the shell opens with nothing chosen.
pub fn default_url() -> String {
    let url = if cfg!(debug_assertions) {
        // A second worktree runs its dev pair on other ports (vite.config.ts);
        // DOOP_DEV_URL points a dev shell at it. Keep tauri.conf.json's devUrl
        // in step so IPC keeps treating the pages as local.
        option_env!("DOOP_DEV_URL").unwrap_or("http://localhost:4300")
    } else {
        crate::APP_URL
    };
    url.trim_end_matches('/').to_string()
}

/// The server this launch opens, without a trailing slash. Read from disk on
/// the first call (the menu or setup, both before any page loads).
pub fn active(app: &AppHandle) -> &'static str {
    ACTIVE.get_or_init(|| chosen(app).unwrap_or_else(default_url))
}

/// The server this launch opens, for code with no app handle; only valid
/// once the app is running.
pub fn active_url() -> String {
    ACTIVE.get().cloned().unwrap_or_else(default_url)
}

pub fn is_custom(app: &AppHandle) -> bool {
    !same_server(active(app), &default_url())
}

fn config_file(app: &AppHandle) -> Option<PathBuf> {
    let name = if cfg!(debug_assertions) {
        "server-dev.json"
    } else {
        "server.json"
    };
    app.path().app_data_dir().ok().map(|dir| dir.join(name))
}

fn chosen(app: &AppHandle) -> Option<String> {
    let text = std::fs::read_to_string(config_file(app)?).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    normalize(value.get("url")?.as_str()?).ok()
}

fn save(app: &AppHandle, url: Option<&str>) -> Result<(), String> {
    let file = config_file(app).ok_or("Could not find the app's data folder.")?;
    match url {
        None => match std::fs::remove_file(&file) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                Err("Could not reset the server setting.".into())
            }
            _ => Ok(()),
        },
        Some(url) => {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)
                    .map_err(|_| "Could not create the app's data folder.")?;
            }
            std::fs::write(&file, json!({ "url": url }).to_string())
                .map_err(|_| "Could not save the server setting.".into())
        }
    }
}

/// How many servers the list keeps; the oldest drop off.
const MAX_SAVED: usize = 20;
/// The longest team name a page may give its server.
const MAX_NAME: usize = 60;

/// A server this app has opened, as `servers.json` keeps it.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SavedServer {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

fn servers_file(app: &AppHandle) -> Option<PathBuf> {
    let name = if cfg!(debug_assertions) {
        "servers-dev.json"
    } else {
        "servers.json"
    };
    app.path().app_data_dir().ok().map(|dir| dir.join(name))
}

/// The saved list; a missing or unreadable file is an empty one, and entries
/// that are no longer acceptable origins are dropped.
fn read_saved(app: &AppHandle) -> Vec<SavedServer> {
    let Some(text) = servers_file(app).and_then(|file| std::fs::read_to_string(file).ok()) else {
        return Vec::new();
    };
    parse_saved(&text)
}

fn parse_saved(text: &str) -> Vec<SavedServer> {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    // Entry by entry, so one entry that is not a server never loses the rest.
    let list: Vec<SavedServer> = value
        .get("servers")
        .and_then(Value::as_array)
        .map(|servers| {
            servers
                .iter()
                .filter_map(|server| serde_json::from_value(server.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let mut kept: Vec<SavedServer> = Vec::new();
    for server in list {
        if let Ok(url) = normalize(&server.url) {
            if !kept.iter().any(|k| same_server(&k.url, &url)) {
                kept.push(SavedServer {
                    url,
                    name: server.name.as_deref().and_then(clean_name),
                });
            }
        }
    }
    kept.truncate(MAX_SAVED);
    kept
}

fn write_saved(app: &AppHandle, servers: &[SavedServer]) -> Result<(), String> {
    let file = servers_file(app).ok_or("Could not find the app's data folder.")?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Could not create the app's data folder.")?;
    }
    std::fs::write(&file, json!({ "servers": servers }).to_string())
        .map_err(|_| "Could not save the list of servers.".into())
}

/// `server` moved to the front of `list`, keeping the name it had.
fn with_front(mut list: Vec<SavedServer>, server: &str) -> Vec<SavedServer> {
    let name = list
        .iter()
        .find(|s| same_server(&s.url, server))
        .and_then(|s| s.name.clone());
    list.retain(|s| !same_server(&s.url, server));
    list.insert(
        0,
        SavedServer {
            url: server.to_string(),
            name,
        },
    );
    list.truncate(MAX_SAVED);
    list
}

/// A team name as a page gave it: trimmed, one line, at most `MAX_NAME`
/// characters; None for nothing left.
fn clean_name(name: &str) -> Option<String> {
    let line: String = name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let line: String = line.chars().take(MAX_NAME).collect();
    (!line.is_empty()).then_some(line)
}

/// Puts the server this launch opens at the front of the list. Called once at
/// launch, so a server chosen by an older version is listed too.
pub fn remember_active(app: &AppHandle) {
    let list = with_front(read_saved(app), active(app));
    if let Err(error) = write_saved(app, &list) {
        eprintln!("{error}");
    }
}

fn is_saved(app: &AppHandle, server: &str) -> bool {
    read_saved(app).iter().any(|s| same_server(&s.url, server))
}

/// A typed address as the origin it names: `doop.example.com`,
/// `https://doop.example.com/c/abc` and `HTTPS://Doop.Example.com/` are all
/// `https://doop.example.com`. Only a server it is safe to hand the shell's
/// IPC to: https, or http on this computer (see `secure`).
pub fn normalize(input: &str) -> Result<String, String> {
    let origin = parse_origin(input)?;
    secure(&origin)?;
    Ok(origin.origin().ascii_serialization())
}

/// Plain http is only for this computer. Anyone on the path of an http
/// connection to another machine can replace its pages, and a page from the
/// chosen server gets the shell's IPC (Claude Code, the Codex and Claude
/// settings) with no further question.
fn secure(url: &Url) -> Result<(), String> {
    let host = url.host_str().unwrap_or_default();
    let loopback = host == "localhost"
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if url.scheme() == "https" || loopback {
        Ok(())
    } else {
        Err(format!(
            "{} is not secure. Use an https:// address; plain http:// only works for a server on this computer.",
            url.origin().ascii_serialization()
        ))
    }
}

/// The typed address as a parsed http(s) URL with a host and no
/// credentials; whether it is safe to use is `secure`'s call.
fn parse_origin(input: &str) -> Result<Url, String> {
    let input = input.trim();
    if input.is_empty() {
        return Err("Enter the address of a Doop server.".into());
    }
    let with_scheme = if input.contains("://") {
        input.to_string()
    } else {
        format!("https://{input}")
    };
    let url = Url::parse(&with_scheme).map_err(|_| format!("“{input}” is not a web address."))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("The address must start with https:// or http://.".into());
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(format!("“{input}” is not a web address."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("The address must not contain a user name or password.".into());
    }
    Ok(url)
}

/// doop.design and www.doop.design are one server.
fn same_server(a: &str, b: &str) -> bool {
    let bare = |url: &str| url.trim_end_matches('/').replacen("://www.", "://", 1);
    bare(a) == bare(b)
}

/// Hosts whose pages stay in the window: the server's, with and without
/// `www.`, and local addresses (the dev server, a local self-host).
pub fn app_hosts(server: &str) -> Vec<String> {
    let mut hosts: Vec<String> = vec!["localhost".into(), "127.0.0.1".into()];
    if let Some(host) = Url::parse(server).ok().as_ref().and_then(Url::host_str) {
        hosts.push(host.to_string());
        hosts.push(match host.strip_prefix("www.") {
            Some(bare) => bare.to_string(),
            None => format!("www.{host}"),
        });
    }
    hosts
}

/// The shell capability, granted to `server` instead of doop.design.
fn capability_for(server: &str) -> Result<String, String> {
    let mut capability: Value =
        serde_json::from_str(CAPABILITY).map_err(|error| error.to_string())?;
    capability["identifier"] = json!("shell-chosen-server");
    capability["description"] =
        json!("capabilities/default.json, for the server picked in the app");
    capability["remote"] = json!({ "urls": [server] });
    Ok(capability.to_string())
}

/// Whether capabilities/default.json already lists `server` as a remote URL.
fn bundled_covers(server: &str) -> bool {
    let Ok(capability) = serde_json::from_str::<Value>(CAPABILITY) else {
        return false;
    };
    capability["remote"]["urls"].as_array().is_some_and(|urls| {
        urls.iter()
            .filter_map(Value::as_str)
            .any(|url| same_server(url, server))
    })
}

/// Lets the active server's pages use the shell's IPC. The bundled capability
/// covers doop.design and dev builds' local pages; anything else, a server
/// picked in the app or a build's own `DOOP_APP_URL`, gets it here.
pub fn grant(app: &AppHandle) -> Result<(), String> {
    let server = active(app);
    if bundled_covers(server) || (cfg!(debug_assertions) && !is_custom(app)) {
        return Ok(());
    }
    let capability = capability_for(server)?;
    app.add_capability(capability)
        .map_err(|error| error.to_string())
}

/// Every Doop server answers this public route, so a typo or another site
/// is caught before the app restarts onto it. Resolves to the origin that
/// answered: an address that redirects (http to https, the bare host to
/// `www.`) is saved and granted as where the pages actually load, and that
/// one has to be secure too.
async fn probe(server: &str) -> Result<String, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let unreachable =
        || format!("No Doop server answered at {server}. Check the address and try again.");
    let client = reqwest::Client::builder()
        .timeout(PROBE_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(format!("{server}/api/locale-config"))
        .send()
        .await
        .map_err(|_| unreachable())?;
    if !response.status().is_success() {
        return Err(unreachable());
    }
    let answered = response.url().clone();
    let body: Value = response.json().await.map_err(|_| unreachable())?;
    if !matches!(body.get("defaultLocale"), Some(Value::String(_))) {
        return Err(unreachable());
    }
    secure(&answered)?;
    Ok(answered.origin().ascii_serialization())
}

/// Windows shows custom labels only with comctl v6 and otherwise answers
/// with plain OK / Cancel, so OK counts as the custom confirm.
fn accepted(choice: &MessageDialogResult, confirm: &str) -> bool {
    match choice {
        MessageDialogResult::Ok => true,
        MessageDialogResult::Custom(label) => label == confirm,
        _ => false,
    }
}

fn dialog(app: &AppHandle, title: &str, description: &str) -> AsyncMessageDialog {
    let dialog = AsyncMessageDialog::new()
        .set_title(title)
        .set_description(description);
    match app.get_webview_window("main") {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    }
}

fn display(server: &str) -> String {
    Url::parse(server)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_else(|| server.to_string())
}

/// Asks, saves and restarts; false when the person said no. Going back to
/// the default needs no warning, since the bundled grant already covers it,
/// and nor does a server this app has opened before: the person answered the
/// warning for it then.
async fn switch(app: &AppHandle, server: String) -> Result<bool, String> {
    let to_default = same_server(&server, &default_url());
    let known = to_default || is_saved(app, &server);
    let choice = if known {
        dialog(
            app,
            &format!("Switch back to {}?", display(&server)),
            "doop will restart and open it.",
        )
        .set_buttons(MessageButtons::OkCancelCustom(SWITCH.into(), CANCEL.into()))
        .show()
        .await
    } else {
        dialog(
            app,
            &format!("Connect doop to {}?", display(&server)),
            &format!(
                "doop will restart and open {server}.\n\nThe server you connect to can use this app's access to your computer: it can run Claude Code here, read fonts you pick and add itself to your Codex and Claude settings. Only connect to a server you trust."
            ),
        )
        .set_level(MessageLevel::Warning)
        .set_buttons(MessageButtons::OkCancelCustom(CONNECT.into(), CANCEL.into()))
        .show()
        .await
    };
    if !accepted(&choice, if known { SWITCH } else { CONNECT }) {
        return Ok(false);
    }
    save(app, if to_default { None } else { Some(&server) })?;
    app.request_restart();
    Ok(true)
}

/// The chosen server's launch check: nothing for the default server, which
/// the app menu and the bundled grant already cover, and nothing while the
/// chosen one answers. Otherwise the window shows the webview's error page,
/// so ask until the person goes back to the default or the server answers,
/// and then load `entry` again. Closing the dialog leaves the window as it is.
pub fn check_on_launch(app: &AppHandle, entry: Url) {
    if !is_custom(app) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let server = active(&app);
        let mut failed = false;
        while let Err(error) = probe(server).await {
            failed = true;
            let back = format!("Use {}", display(&default_url()));
            let choice = dialog(&app, &format!("Can’t reach {}", display(server)), &error)
                .set_level(MessageLevel::Warning)
                .set_buttons(MessageButtons::OkCancelCustom(RETRY.into(), back.clone()))
                .show()
                .await;
            match launch_choice(&choice, &back) {
                LaunchChoice::Retry => continue,
                LaunchChoice::Default => {
                    if let Err(error) = save(&app, None) {
                        dialog(&app, "Couldn’t switch servers", &error)
                            .set_level(MessageLevel::Error)
                            .show()
                            .await;
                        return;
                    }
                    app.request_restart();
                    return;
                }
                LaunchChoice::Dismissed => return,
            }
        }
        if failed {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.navigate(entry);
            }
        }
    });
}

#[derive(Debug, PartialEq)]
enum LaunchChoice {
    Retry,
    Default,
    Dismissed,
}

/// Windows without comctl v6 shows plain OK / Cancel: OK is the retry, and
/// Cancel there cannot be told from closing the dialog, so it does nothing.
fn launch_choice(choice: &MessageDialogResult, back: &str) -> LaunchChoice {
    match choice {
        MessageDialogResult::Ok => LaunchChoice::Retry,
        MessageDialogResult::Custom(label) if label == RETRY => LaunchChoice::Retry,
        MessageDialogResult::Custom(label) if label == back => LaunchChoice::Default,
        _ => LaunchChoice::Dismissed,
    }
}

#[tauri::command]
pub fn server_status(app: AppHandle) -> Value {
    json!({
        "url": active(&app),
        "defaultUrl": default_url(),
        "custom": is_custom(&app),
    })
}

/// The servers this app has opened, newest first, the one open now included.
#[tauri::command]
pub fn servers_list(app: AppHandle) -> Vec<SavedServer> {
    read_saved(&app)
}

/// The open server's page names its team, so the list can show it. A page
/// can only name its own server.
#[tauri::command]
pub fn servers_name(app: AppHandle, name: String) -> Result<(), String> {
    let name = clean_name(&name).ok_or("Give the team a name.")?;
    let server = active(&app);
    let mut list = with_front(read_saved(&app), server);
    if let Some(entry) = list.iter_mut().find(|s| same_server(&s.url, server)) {
        if entry.name.as_deref() == Some(name.as_str()) {
            return Ok(());
        }
        entry.name = Some(name);
    }
    write_saved(&app, &list)
}

/// Point the app at `url` (the default server's address resets the choice).
/// Resolves false when nothing changed: the same server, or a cancel.
#[tauri::command]
pub async fn server_choose(app: AppHandle, url: String) -> Result<bool, String> {
    // the default needs no check: the bundled grant already covers it
    let typed = parse_origin(&url)?.origin().ascii_serialization();
    let server = if same_server(&typed, &default_url()) {
        default_url()
    } else {
        probe(&normalize(&url)?).await?
    };
    if same_server(&server, active(&app)) {
        return Ok(false);
    }
    switch(&app, server).await
}

/// The app menu's way back while another server is chosen, for a server
/// that no longer loads.
#[cfg(target_os = "macos")]
pub mod menu {
    use super::*;
    use tauri::menu::MenuItem;

    pub const MENU_ID: &str = "server-reset";

    /// None while the default server is open.
    pub fn item(app: &AppHandle) -> tauri::Result<Option<MenuItem<crate::ShellRuntime>>> {
        if !is_custom(app) {
            return Ok(None);
        }
        let label = format!("Use {}…", display(&default_url()));
        MenuItem::with_id(app, MENU_ID, label, true, None::<&str>).map(Some)
    }

    pub fn reset(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = switch(&app, default_url()).await {
                dialog(&app, "Couldn’t switch servers", &error)
                    .set_level(MessageLevel::Error)
                    .show()
                    .await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundled_capability_covers_doop_design_alone() {
        assert!(bundled_covers("https://doop.design"));
        assert!(bundled_covers("https://www.doop.design/"));
        assert!(!bundled_covers("https://doop.example.com"));
        assert!(!bundled_covers("http://localhost:4300"));
    }

    #[test]
    fn normalizes_typed_addresses_to_origins() {
        assert_eq!(
            normalize("doop.example.com").unwrap(),
            "https://doop.example.com"
        );
        assert_eq!(
            normalize(" HTTPS://Doop.Example.com/c/abc?x=1#y ").unwrap(),
            "https://doop.example.com"
        );
        assert_eq!(
            normalize("http://localhost:4400/").unwrap(),
            "http://localhost:4400"
        );
        assert_eq!(
            normalize("http://127.0.0.1:4400").unwrap(),
            "http://127.0.0.1:4400"
        );
        assert_eq!(normalize("http://[::1]:4400").unwrap(), "http://[::1]:4400");
        assert_eq!(
            normalize("https://doop.example.com:443").unwrap(),
            "https://doop.example.com"
        );
    }

    #[test]
    fn refuses_what_is_not_a_web_server() {
        assert!(normalize("").is_err());
        assert!(normalize("file:///etc/passwd").is_err());
        assert!(normalize("javascript://alert(1)").is_err());
        assert!(normalize("https://user:pass@doop.example.com").is_err());
        assert!(normalize("https://").is_err());
    }

    #[test]
    fn keeps_plain_http_to_this_computer() {
        for remote in [
            "http://doop.example.com",
            "http://192.168.1.20:4400",
            "http://localhost.example.com",
        ] {
            assert!(
                normalize(remote).unwrap_err().contains("not secure"),
                "{remote}"
            );
        }
    }

    /// Answers every request on a loopback port with `response`, once per
    /// connection, until the test ends.
    fn serve(response: String) -> u16 {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut request = [0u8; 2048];
                let _ = stream.read(&mut request);
                let _ = stream.write_all(response.as_bytes());
            }
        });
        port
    }

    fn json_response(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn saves_the_origin_a_redirect_lands_on() {
        let doop = serve(json_response(r#"{"defaultLocale":"en"}"#));
        let redirect = serve(format!(
            "HTTP/1.1 302 Found\r\nLocation: http://localhost:{doop}/api/locale-config\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ));
        let answered =
            tauri::async_runtime::block_on(probe(&format!("http://127.0.0.1:{redirect}")));
        assert_eq!(answered.unwrap(), format!("http://localhost:{doop}"));
    }

    #[test]
    fn refuses_a_server_that_is_not_doop() {
        let other = serve(json_response(r#"{"hello":"world"}"#));
        let answered = tauri::async_runtime::block_on(probe(&format!("http://127.0.0.1:{other}")));
        assert!(answered.unwrap_err().contains("No Doop server answered"));
    }

    #[test]
    fn www_and_bare_hosts_are_one_server() {
        assert!(same_server(
            "https://www.doop.design",
            "https://doop.design/"
        ));
        assert!(!same_server(
            "https://doop.example.com",
            "https://doop.design"
        ));
    }

    #[test]
    fn keeps_the_chosen_hosts_in_the_window() {
        let hosts = app_hosts("https://doop.example.com");
        assert!(hosts.contains(&"doop.example.com".to_string()));
        assert!(hosts.contains(&"www.doop.example.com".to_string()));
        assert!(hosts.contains(&"localhost".to_string()));
        assert!(!hosts.contains(&"doop.design".to_string()));
    }

    #[test]
    fn grants_the_bundled_permissions_to_the_chosen_origin() {
        let capability: Value =
            serde_json::from_str(&capability_for("https://doop.example.com").unwrap()).unwrap();
        let bundled: Value = serde_json::from_str(CAPABILITY).unwrap();
        assert_eq!(
            capability["remote"]["urls"],
            json!(["https://doop.example.com"])
        );
        assert_eq!(capability["permissions"], bundled["permissions"]);
        assert_eq!(capability["windows"], bundled["windows"]);
        assert_ne!(capability["identifier"], bundled["identifier"]);
        // the runtime accepts it as a capability file
        assert!(capability_for("https://doop.example.com")
            .unwrap()
            .parse::<tauri::utils::acl::capability::CapabilityFile>()
            .is_ok());
    }

    #[test]
    fn reads_the_launch_dialog_by_its_buttons() {
        let back = "Use doop.design";
        let custom = |label: &str| MessageDialogResult::Custom(label.into());
        assert_eq!(launch_choice(&custom(RETRY), back), LaunchChoice::Retry);
        assert_eq!(
            launch_choice(&MessageDialogResult::Ok, back),
            LaunchChoice::Retry
        );
        assert_eq!(launch_choice(&custom(back), back), LaunchChoice::Default);
        assert_eq!(
            launch_choice(&MessageDialogResult::Cancel, back),
            LaunchChoice::Dismissed
        );
    }

    #[test]
    fn reads_the_saved_list_forgivingly() {
        let text = r#"{"servers":[
            {"url":"https://doop.lumomeals.com","name":"  Lumo\n team "},
            {"url":"HTTPS://Doop.LumoMeals.com/c/1"},
            {"url":"http://doop.example.com"},
            {"url":"https://doop.frontlineiq.com","name":""},
            {"nope":1}
        ]}"#;
        assert_eq!(
            parse_saved(text),
            vec![
                SavedServer {
                    url: "https://doop.lumomeals.com".into(),
                    name: Some("Lumo team".into())
                },
                SavedServer {
                    url: "https://doop.frontlineiq.com".into(),
                    name: None
                },
            ]
        );
        assert!(parse_saved("not json").is_empty());
        assert!(parse_saved("{}").is_empty());
    }

    #[test]
    fn moves_the_open_server_to_the_front_with_its_name() {
        let lumo = SavedServer {
            url: "https://doop.lumomeals.com".into(),
            name: Some("Lumo".into()),
        };
        let fiq = SavedServer {
            url: "https://doop.frontlineiq.com".into(),
            name: None,
        };
        let list = with_front(
            vec![fiq.clone(), lumo.clone()],
            "https://doop.lumomeals.com",
        );
        assert_eq!(list, vec![lumo.clone(), fiq.clone()]);
        let list = with_front(list, "https://doop.design");
        assert_eq!(list[0].url, "https://doop.design");
        assert_eq!(list.len(), 3);
        let many = (0..30).fold(Vec::new(), |list, i| {
            with_front(list, &format!("https://s{i}.example.com"))
        });
        assert_eq!(many.len(), MAX_SAVED);
        assert_eq!(many[0].url, "https://s29.example.com");
    }

    #[test]
    fn keeps_team_names_to_one_short_line() {
        assert_eq!(
            clean_name(" Lumo\u{0007}\tDesign "),
            Some("Lumo Design".into())
        );
        assert_eq!(clean_name(" \n "), None);
        assert_eq!(
            clean_name(&"x".repeat(200)).unwrap().chars().count(),
            MAX_NAME
        );
    }

    #[test]
    fn restarts_only_on_the_confirm_button() {
        assert!(accepted(
            &MessageDialogResult::Custom(CONNECT.into()),
            CONNECT
        ));
        assert!(accepted(&MessageDialogResult::Ok, CONNECT));
        assert!(!accepted(
            &MessageDialogResult::Custom(CANCEL.into()),
            CONNECT
        ));
        assert!(!accepted(&MessageDialogResult::Cancel, CONNECT));
    }
}
