//! Google sign-in for the PC app. Google and Firebase refuse sign-in pop-ups inside the app's
//! window (its address, http://tauri.localhost, is not a website they accept), so the app opens
//! the ZeroRoll website's /desktop-signin page in the player's normal browser. That page signs in
//! with Google and sends the Google tokens back to a one-time listener on 127.0.0.1; the app then
//! signs in to Firebase with them.

use std::collections::HashMap;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>ZeroRoll</title><body style=\"font-family:system-ui;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1>You're signed in</h1><p>Close this tab and go back to the ZeroRoll app.</p></div>";

pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = if b[i] == b'%' && i + 2 < b.len() {
            std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())
        } else {
            None
        };
        match (b[i], hex) {
            (_, Some(v)) => {
                out.push(v);
                i += 3;
                continue;
            }
            (b'+', _) => out.push(b' '),
            (c, _) => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The query of a request line like "GET /callback?a=1&b=2 HTTP/1.1", when the path is /callback.
pub(crate) fn callback_query(head: &str) -> Option<HashMap<String, String>> {
    let target = head.lines().next()?.split_whitespace().nth(1)?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/callback" {
        return None;
    }
    Some(
        query
            .split('&')
            .filter(|p| !p.is_empty())
            .map(|p| {
                let (k, v) = p.split_once('=').unwrap_or((p, ""));
                (percent_decode(k), percent_decode(v))
            })
            .collect(),
    )
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let r = {
        use std::os::windows::process::CommandExt;
        // rundll32 passes the URL through untouched; `cmd /C start` would split it at each '&'.
        std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", url]).creation_flags(0x0800_0000).spawn()
    };
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.map(|_| ()).map_err(|e| format!("Could not open your browser: {e}"))
}

/// Opens `{site}/desktop-signin` in the default browser and waits (up to 5 minutes) for it to
/// call back with `state` matching. Returns the callback's query (id_token, access_token or error).
#[tauri::command]
pub async fn google_signin(site: String, state: String) -> Result<HashMap<String, String>, String> {
    if !(site.starts_with("https://") || site.starts_with("http://localhost")) || state.len() < 16 {
        return Err("Bad sign-in request.".into());
    }
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| format!("Could not start sign-in: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    open_browser(&format!("{}/desktop-signin?port={port}&state={state}", site.trim_end_matches('/')))?;
    let wait = async {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else { continue };
            let mut buf = vec![0u8; 16 * 1024];
            let mut len = 0;
            // Read until the end of the request head (tokens are a few KB, all in the URL).
            while len < buf.len() {
                match tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf[len..])).await {
                    Ok(Ok(0)) | Err(_) | Ok(Err(_)) => break,
                    Ok(Ok(n)) => {
                        len += n;
                        if buf[..len].windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }
                }
            }
            let head = String::from_utf8_lossy(&buf[..len]).into_owned();
            match callback_query(&head) {
                Some(q) if q.get("state") == Some(&state) => {
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{DONE_PAGE}", DONE_PAGE.len());
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                    return q;
                }
                _ => {
                    let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                }
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(300), wait)
        .await
        .map_err(|_| "Sign-in timed out. Press Continue with Google to try again.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_callback_query() {
        let q = callback_query("GET /callback?state=abc&id_token=ey.J%2Bx&access_token=ya29.a-b_c HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        assert_eq!(q["state"], "abc");
        assert_eq!(q["id_token"], "ey.J+x");
        assert_eq!(q["access_token"], "ya29.a-b_c");
        assert!(callback_query("GET /favicon.ico HTTP/1.1\r\n").is_none());
    }

    #[test]
    fn decodes_percent_escapes() {
        assert_eq!(percent_decode("a%20b%3D%25"), "a b=%");
        assert_eq!(percent_decode("bad%zz%"), "bad%zz%");
    }
}
