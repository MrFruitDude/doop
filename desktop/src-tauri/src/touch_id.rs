//! Touch ID sign-in (shared/touchId.ts has the whole flow, server/touchId.ts the server).
//!
//! Turning it on, the page hands the shell a one-minute enrollment ticket; the shell checks
//! Touch ID and trades the ticket for a device secret, which it keeps in a keychain item of
//! its own (service `design.doop.desktop.touch-id`, one per server origin). Signing in, the
//! shell checks Touch ID, trades the secret for a one-minute sign-in ticket and gives the page
//! only that ticket. The secret never reaches the page.
//!
//! The item is a login-keychain item this app made, so the app reads it without a password
//! prompt; Touch ID is the app's own check before it uses the item (LocalAuthentication), not
//! a lock on the item itself, which would need the data-protection keychain and a
//! provisioning profile. Every command acts for the server this launch opened, the only one
//! whose pages reach the shell's IPC. Shells advertise this with `__DOOP_TOUCH_ID__`.
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;


const ENROLL_PATH: &str = "/desktop/touch-id/enroll";
const TICKET_PATH: &str = "/desktop/touch-id/ticket";
const FORGET_PATH: &str = "/desktop/touch-id/forget";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// Debug builds keep their own items, as they keep their own server choice.
fn keychain_service() -> &'static str {
    if cfg!(debug_assertions) {
        "design.doop.desktop.touch-id-dev"
    } else {
        "design.doop.desktop.touch-id"
    }
}

#[derive(Serialize)]
pub struct Status {
    /// this Mac has Touch ID set up and the app may use it
    available: bool,
    /// Touch ID sign-in is on for this server on this Mac
    enabled: bool,
}

/// Whether this Mac can sign in with Touch ID, and whether it is on for this server.
#[tauri::command]
pub fn touch_id_status(app: AppHandle, webview: tauri::Webview) -> Status {
    let key = crate::sessions::account_key(&app, webview.label());
    Status {
        available: native::available(),
        enabled: native::read_secret(keychain_service(), &key).is_some(),
    }
}

/// Turns Touch ID sign-in on for this server: Touch ID, then the enrollment ticket the
/// signed-in page asked for is traded for this Mac's device secret.
#[tauri::command]
pub async fn touch_id_enable(app: AppHandle, webview: tauri::Webview, ticket: String) -> Result<(), String> {
    let server = crate::sessions::server_of(&app, webview.label());
    let key = crate::sessions::account_key(&app, webview.label());
    authenticate(format!("turn on Touch ID sign-in for {}", host(&server))).await?;
    let body = json!({ "ticket": ticket, "name": native::computer_name() });
    let answer = request(&server, ENROLL_PATH, None, &body).await?;
    let secret = answer["secret"]
        .as_str()
        .filter(|secret| secret.starts_with("dts_"))
        .ok_or("The server did not answer with a Touch ID key. Try again.")?;
    native::write_secret(keychain_service(), &key, secret)
}

/// Signs in with Touch ID: answers a one-minute sign-in ticket for the page to open
/// `/desktop/touch-id/sign-in` with.
#[tauri::command]
pub async fn touch_id_sign_in(app: AppHandle, webview: tauri::Webview) -> Result<String, String> {
    let server = crate::sessions::server_of(&app, webview.label());
    let key = crate::sessions::account_key(&app, webview.label());
    let secret = native::read_secret(keychain_service(), &key)
        .ok_or("Touch ID sign-in is not on for this server. Sign in with your password.")?;
    authenticate(format!("sign in to {}", host(&server))).await?;
    match request(&server, TICKET_PATH, Some(&secret), &json!({})).await {
        Ok(answer) => answer["ticket"]
            .as_str()
            .map(str::to_string)
            .ok_or_else(|| {
                "The server did not answer with a sign-in ticket. Try again.".to_string()
            }),
        Err(error) => {
            if error == REVOKED {
                native::delete_secret(keychain_service(), &key);
            }
            Err(error)
        }
    }
}

/// Turns Touch ID sign-in off for this server: tells the server (best effort, so a server
/// that is down cannot keep the key here) and deletes the key.
#[tauri::command]
pub async fn touch_id_disable(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    let server = crate::sessions::server_of(&app, webview.label());
    let key = crate::sessions::account_key(&app, webview.label());
    if let Some(secret) = native::read_secret(keychain_service(), &key) {
        let _ = request(&server, FORGET_PATH, Some(&secret), &json!({})).await;
    }
    native::delete_secret(keychain_service(), &key);
    Ok(())
}

const REVOKED: &str = "Touch ID sign-in was turned off for this Mac. Sign in with your password.";

fn host(server: &str) -> String {
    tauri::Url::parse(server)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_else(|| server.to_string())
}

/// Touch ID, off the main thread: the system sheet answers on a queue of its own.
async fn authenticate(reason: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || native::authenticate(&reason))
        .await
        .map_err(|error| error.to_string())?
}

/// POSTs `body` to `server` + `path`, with the device secret as a Bearer token when given.
async fn request(
    server: &str,
    path: &str,
    secret: Option<&str>,
    body: &Value,
) -> Result<Value, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?;
    let mut call = client.post(format!("{server}{path}")).json(body);
    if let Some(secret) = secret {
        call = call.bearer_auth(secret);
    }
    let response = call.send().await.map_err(|_| {
        format!(
            "{} did not answer. Check your connection and try again.",
            host(server)
        )
    })?;
    let status = response.status();
    if status.as_u16() == 204 {
        return Ok(Value::Null);
    }
    let answer: Value = response.json().await.unwrap_or(Value::Null);
    if status.as_u16() == 401 {
        return Err(REVOKED.to_string());
    }
    if !status.is_success() {
        return Err(answer["error"]
            .as_str()
            .map(capitalized)
            .unwrap_or_else(|| format!("{} answered {status}. Try again.", host(server))));
    }
    Ok(answer)
}

fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

#[cfg(target_os = "macos")]
mod native {
    use std::sync::mpsc;

    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use security_framework::passwords;

    /// LAError.userCancel, systemCancel and appCancel: the person closed the sheet.
    const CANCELLED: [isize; 3] = [-2, -4, -9];

    pub fn available() -> bool {
        let context = unsafe { LAContext::new() };
        unsafe {
            context.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics)
        }
        .is_ok()
    }

    /// Asks for Touch ID; the reason finishes the system's "doop is trying to …".
    pub fn authenticate(reason: &str) -> Result<(), String> {
        let context = unsafe { LAContext::new() };
        // no "Enter Password" button: the password sign-in is on the page already
        unsafe { context.setLocalizedFallbackTitle(Some(&NSString::from_str(""))) };
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let reply = RcBlock::new(move |ok: Bool, error: *mut NSError| {
            let outcome = if ok.as_bool() {
                Ok(())
            } else {
                match unsafe { error.as_ref() } {
                    Some(error) if CANCELLED.contains(&error.code()) => {
                        Err("cancelled".to_string())
                    }
                    Some(error) => Err(error.localizedDescription().to_string()),
                    None => Err("Touch ID did not recognise you. Try again.".to_string()),
                }
            };
            let _ = tx.send(outcome);
        });
        unsafe {
            context.evaluatePolicy_localizedReason_reply(
                LAPolicy::DeviceOwnerAuthenticationWithBiometrics,
                &NSString::from_str(reason),
                &reply,
            )
        };
        rx.recv()
            .map_err(|_| "Touch ID did not answer. Try again.".to_string())?
    }

    pub fn read_secret(service: &str, server: &str) -> Option<String> {
        let bytes = passwords::get_generic_password(service, server).ok()?;
        String::from_utf8(bytes).ok()
    }

    pub fn write_secret(service: &str, server: &str, secret: &str) -> Result<(), String> {
        passwords::set_generic_password(service, server, secret.as_bytes())
            .map_err(|error| format!("Couldn’t save the Touch ID key in your keychain: {error}"))
    }

    pub fn delete_secret(service: &str, server: &str) {
        let _ = passwords::delete_generic_password(service, server);
    }

    /// The Mac's name as Sharing settings shows it, for the server's list of Macs.
    pub fn computer_name() -> String {
        std::process::Command::new("/usr/sbin/scutil")
            .args(["--get", "ComputerName"])
            .output()
            .ok()
            .and_then(|output| String::from_utf8(output.stdout).ok())
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "Mac".to_string())
    }
}

/// Touch ID is macOS only: elsewhere the commands say it is not available.
#[cfg(not(target_os = "macos"))]
mod native {
    pub fn available() -> bool {
        false
    }
    pub fn authenticate(_reason: &str) -> Result<(), String> {
        Err("Touch ID is only available on a Mac.".to_string())
    }
    pub fn read_secret(_service: &str, _server: &str) -> Option<String> {
        None
    }
    pub fn write_secret(_service: &str, _server: &str, _secret: &str) -> Result<(), String> {
        Err("Touch ID is only available on a Mac.".to_string())
    }
    pub fn delete_secret(_service: &str, _server: &str) {}
    pub fn computer_name() -> String {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_server_by_its_host() {
        assert_eq!(host("https://doop.lumomeals.com"), "doop.lumomeals.com");
        assert_eq!(host("http://localhost:4300"), "localhost");
    }

    #[test]
    fn capitalizes_server_errors() {
        assert_eq!(capitalized("account suspended"), "Account suspended");
        assert_eq!(capitalized(""), "");
    }
}
