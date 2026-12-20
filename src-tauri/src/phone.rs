//! "Play on your phone": a small web server on the home network. The phone scans a QR
//! code, gets the same web app this window runs (served from the app's own embedded
//! files), and its AI turns come back here to the PC's local model. Off until the player
//! turns it on in Settings; the chat endpoint needs the pairing code from the QR.

use axum::{
    body::Body,
    extract::State as AxState,
    http::{header, HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Runtime};
use tokio::sync::oneshot;

/// Ports tried in order, so a phone's bookmark keeps working across restarts.
const PORTS: [u16; 6] = [7878, 7879, 7880, 7881, 7882, 0];

/// What the phone's turns run on, set by the PC's Settings (the web side owns these).
#[derive(Deserialize, Serialize, Clone, Default)]
pub struct PhoneModel {
    /// Ollama tag; None when the PC has no local model turned on.
    pub model: Option<String>,
    pub name: Option<String>,
    pub context: Option<u32>,
    pub prompt_format: Option<String>,
}

struct Running {
    port: u16,
    stop: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct Phone {
    running: Mutex<Option<Running>>,
    shared: Arc<Shared>,
}

#[derive(Default)]
struct Shared {
    token: Mutex<String>,
    model: Mutex<PhoneModel>,
}

#[derive(Serialize)]
pub struct PhoneStatus {
    pub running: bool,
    pub port: Option<u16>,
    /// Home-network addresses of this PC, best first; the QR uses the first.
    pub addresses: Vec<String>,
}

/// Private IPv4 addresses (home Wi-Fi or Ethernet), the default route's first.
fn lan_addresses() -> Vec<String> {
    let mut out: Vec<String> = vec![];
    if let Ok(IpAddr::V4(ip)) = local_ip_address::local_ip() {
        if ip.is_private() {
            out.push(ip.to_string());
        }
    }
    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (_, ip) in list {
            if let IpAddr::V4(v4) = ip {
                let s = v4.to_string();
                if v4.is_private() && !out.contains(&s) {
                    out.push(s);
                }
            }
        }
    }
    out
}

fn status(port: Option<u16>) -> PhoneStatus {
    PhoneStatus { running: port.is_some(), port, addresses: lan_addresses() }
}

#[tauri::command]
pub fn phone_status(state: tauri::State<'_, Phone>) -> PhoneStatus {
    status(state.running.lock().unwrap().as_ref().map(|r| r.port))
}

/// Updates the model the phone's turns use, without restarting the server.
#[tauri::command]
pub fn phone_set_model(state: tauri::State<'_, Phone>, model: PhoneModel) {
    *state.shared.model.lock().unwrap() = model;
}

#[tauri::command]
pub async fn phone_start<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, Phone>, token: String, model: PhoneModel) -> Result<PhoneStatus, String> {
    if token.len() < 16 {
        return Err("The pairing code is too short.".into());
    }
    *state.shared.token.lock().unwrap() = token;
    *state.shared.model.lock().unwrap() = model;
    if let Some(r) = state.running.lock().unwrap().as_ref() {
        return Ok(status(Some(r.port)));
    }
    let mut listener = None;
    let mut last_err = String::new();
    for p in PORTS {
        match tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), p)).await {
            Ok(l) => {
                listener = Some(l);
                break;
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    let listener = listener.ok_or_else(|| format!("Could not open a port for the phone: {last_err}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let ctx = Ctx { shared: state.shared.clone(), app: app.clone() };
    let router = routes(ctx);
    let (stop, stopped) = oneshot::channel::<()>();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).with_graceful_shutdown(async { let _ = stopped.await; }).await;
    });
    *state.running.lock().unwrap() = Some(Running { port, stop });
    Ok(status(Some(port)))
}

#[tauri::command]
pub fn phone_stop(state: tauri::State<'_, Phone>) -> PhoneStatus {
    if let Some(r) = state.running.lock().unwrap().take() {
        let _ = r.stop.send(());
    }
    status(None)
}

struct Ctx<R: Runtime> {
    shared: Arc<Shared>,
    app: AppHandle<R>,
}

impl<R: Runtime> Clone for Ctx<R> {
    fn clone(&self) -> Self {
        Ctx { shared: self.shared.clone(), app: self.app.clone() }
    }
}

fn routes<R: Runtime>(ctx: Ctx<R>) -> Router {
    Router::new()
        .route("/api/phone/hello", get(hello::<R>))
        .route("/api/phone/chat", post(chat::<R>))
        .fallback(get(asset::<R>))
        .with_state(ctx)
}

/// Constant-time compare, so the pairing code can't be guessed a character at a time.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn authorized(shared: &Shared, headers: &HeaderMap) -> bool {
    let want = shared.token.lock().unwrap().clone();
    let got = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    !want.is_empty() && same(got, &want)
}

fn refuse() -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "error": "This phone isn't paired with the PC. Scan the QR code in the PC app's Settings again." }))).into_response()
}

async fn hello<R: Runtime>(AxState(ctx): AxState<Ctx<R>>, headers: HeaderMap) -> Response {
    if !authorized(&ctx.shared, &headers) {
        return refuse();
    }
    let m = ctx.shared.model.lock().unwrap().clone();
    Json(json!({ "app": "zeroroll", "model": m.model, "name": m.name, "context": m.context })).into_response()
}

/// The phone sends the turn; the PC decides the model, context and prompt format.
async fn chat<R: Runtime>(AxState(ctx): AxState<Ctx<R>>, headers: HeaderMap, Json(mut body): Json<Value>) -> Response {
    if !authorized(&ctx.shared, &headers) {
        return refuse();
    }
    let m = ctx.shared.model.lock().unwrap().clone();
    let Some(model) = m.model else {
        return (StatusCode::CONFLICT, Json(json!({ "error": "The PC has no local model turned on. Pick one in the PC app's Settings > Local model." }))).into_response();
    };
    body["model"] = json!(model);
    body["num_ctx"] = json!(m.context.unwrap_or(8192));
    body["prompt_format"] = json!(m.prompt_format);
    let req: crate::ollama::ChatRequest = match serde_json::from_value(body) {
        Ok(r) => r,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("Bad request: {e}") }))).into_response(),
    };
    match crate::ollama::ollama_chat(req).await {
        Ok(reply) => Json(json!({ "text": reply.text, "truncated": reply.truncated })).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

/// The app's own built files; any path that isn't a file gets index.html (the app's routes).
async fn asset<R: Runtime>(AxState(ctx): AxState<Ctx<R>>, uri: Uri) -> Response {
    let path = uri.path();
    let resolver = ctx.app.asset_resolver();
    let found = resolver.get(path.to_string()).filter(|_| path != "/").or_else(|| resolver.get("/index.html".into()));
    match found {
        Some(a) => {
            let cache = if path.starts_with("/assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
            Response::builder()
                .header(header::CONTENT_TYPE, a.mime_type.clone())
                .header(header::CACHE_CONTROL, cache)
                .body(Body::from(a.bytes.clone()))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        None => (StatusCode::NOT_FOUND, "The PC app has no built web files (dev build?).").into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_compares_whole_strings() {
        assert!(same("abcdef0123456789", "abcdef0123456789"));
        assert!(!same("abcdef0123456789", "abcdef012345678"));
        assert!(!same("abcdef0123456789", "abcdef0123456780"));
    }

    #[test]
    fn auth_needs_the_bearer_code() {
        let s = Shared::default();
        *s.token.lock().unwrap() = "pair-0123456789abcdef".into();
        let mut h = HeaderMap::new();
        assert!(!authorized(&s, &h));
        h.insert(header::AUTHORIZATION, "Bearer wrong".parse().unwrap());
        assert!(!authorized(&s, &h));
        h.insert(header::AUTHORIZATION, "Bearer pair-0123456789abcdef".parse().unwrap());
        assert!(authorized(&s, &h));
    }

    /// Serves the real built app (../dist) with the phone routes for a hands-on check from a
    /// browser: `PHONE_SERVE_SECS=600 PHONE_TOKEN=<code> cargo test serve_for_phone_check -- --ignored`.
    /// Turns go to whatever answers on 127.0.0.1:11434 as Ollama.
    #[test]
    #[ignore]
    fn serve_for_phone_check() {
        let secs: u64 = std::env::var("PHONE_SERVE_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(60);
        let app = tauri::test::mock_builder().build(tauri::generate_context!()).expect("app");
        let shared = Arc::new(Shared::default());
        *shared.token.lock().unwrap() = std::env::var("PHONE_TOKEN").unwrap_or_else(|_| "test-pairing-code-0001".into());
        *shared.model.lock().unwrap() = PhoneModel { model: Some("pc-test-model".into()), name: Some("PC test model".into()), context: Some(8192), prompt_format: None };
        let router = routes(Ctx { shared, app: app.handle().clone() });
        tauri::async_runtime::block_on(async move {
            let l = tokio::net::TcpListener::bind("0.0.0.0:7878").await.expect("port 7878");
            let _ = tokio::time::timeout(std::time::Duration::from_secs(secs), axum::serve(l, router)).await;
        });
    }

    #[test]
    fn empty_token_never_authorizes() {
        let s = Shared::default();
        let mut h = HeaderMap::new();
        h.insert(header::AUTHORIZATION, "Bearer ".parse().unwrap());
        assert!(!authorized(&s, &h));
    }
}
