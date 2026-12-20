//! Talks to Ollama (https://ollama.com) on 127.0.0.1:11434. The player installs Ollama;
//! the app checks it is running, pulls models through it (Ollama checks every layer's
//! SHA-256 itself and resumes interrupted pulls), and sends the basic tier's chats to it.
//! The calls go through Rust so the webview's origin never hits Ollama's CORS rules.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

const BASE: &str = "http://127.0.0.1:11434";
const NOT_RUNNING: &str = "Ollama is not running on this PC. Start the Ollama app (or install it from ollama.com/download) and try again.";

#[derive(Default)]
pub struct Pulls(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Serialize)]
pub struct OllamaStatus {
    pub running: bool,
    pub version: Option<String>,
    /// Installed model tags, e.g. "gemma3:12b".
    pub models: Vec<String>,
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    received: u64,
    total: Option<u64>,
    stage: &'a str,
    status: &'a str,
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    // No proxy: Ollama is on localhost, and a system proxy would only get in the way.
    reqwest::Client::builder().no_proxy().timeout(timeout).build().map_err(|e| e.to_string())
}

fn conn_err(e: reqwest::Error) -> String {
    if e.is_connect() { NOT_RUNNING.into() } else if e.is_timeout() { format!("timeout: Ollama took too long to answer ({e}).") } else { format!("Ollama request failed: {e}") }
}

async fn error_text(res: reqwest::Response) -> String {
    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    let msg = serde_json::from_str::<Value>(&body).ok().and_then(|v| v["error"].as_str().map(String::from)).unwrap_or(body);
    format!("Ollama error ({status}): {msg}")
}

/// Embedding models (nomic-embed-text, bge, ...) answer "does not support chat", so they are
/// never offered as the model that plays the game.
pub(crate) fn can_chat(m: &Value) -> bool {
    let name = m["name"].as_str().unwrap_or("").to_lowercase();
    let details = &m["details"];
    let mut families: Vec<String> = details["families"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(str::to_lowercase)).collect()).unwrap_or_default();
    if let Some(f) = details["family"].as_str() {
        families.push(f.to_lowercase());
    }
    !(name.contains("embed") || name.starts_with("bge") || name.contains("/bge") || families.iter().any(|f| f.contains("bert")))
}

#[tauri::command]
pub async fn ollama_status() -> OllamaStatus {
    let Ok(c) = client(Duration::from_secs(3)) else { return OllamaStatus { running: false, version: None, models: vec![] } };
    let version = match c.get(format!("{BASE}/api/version")).send().await {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.ok().and_then(|v| v["version"].as_str().map(String::from)),
        _ => return OllamaStatus { running: false, version: None, models: vec![] },
    };
    let models = match c.get(format!("{BASE}/api/tags")).send().await {
        Ok(r) => r
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| v["models"].as_array().map(|a| a.iter().filter(|m| can_chat(m)).filter_map(|m| m["name"].as_str().map(String::from)).collect()))
            .unwrap_or_default(),
        Err(_) => vec![],
    };
    OllamaStatus { running: true, version, models }
}

/// Starts `ollama serve` when Ollama is installed but not running. Returns once it answers.
#[tauri::command]
pub async fn ollama_start() -> Result<OllamaStatus, String> {
    if ollama_status().await.running {
        return Ok(ollama_status().await);
    }
    #[allow(unused_mut)]
    let mut candidates = vec![std::path::PathBuf::from("ollama")];
    #[cfg(windows)]
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        candidates.insert(0, std::path::Path::new(&local).join("Programs").join("Ollama").join("ollama.exe"));
    }
    #[cfg(target_os = "macos")]
    candidates.insert(0, "/Applications/Ollama.app/Contents/Resources/ollama".into());
    let mut started = false;
    for exe in candidates {
        let mut cmd = Command::new(&exe);
        cmd.arg("serve").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        if cmd.spawn().is_ok() {
            started = true;
            break;
        }
    }
    if !started {
        return Err("Ollama is not installed. Get it from ollama.com/download, then press Check again.".into());
    }
    for _ in 0..20 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let s = ollama_status().await;
        if s.running {
            return Ok(s);
        }
    }
    Err("Ollama was started but did not answer within 10 seconds.".into())
}

/// Opens Ollama's download page in the default browser.
#[tauri::command]
pub fn open_ollama_download() -> Result<(), String> {
    let url = "https://ollama.com/download";
    #[cfg(windows)]
    let r = {
        use std::os::windows::process::CommandExt;
        Command::new("cmd").args(["/C", "start", "", url]).creation_flags(0x0800_0000).spawn()
    };
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = Command::new("xdg-open").arg(url).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// Pulls a model, emitting `download-progress` events with the given `id`. Pausing stops
/// the stream; Ollama keeps the layers it has and resumes them on the next pull.
#[tauri::command]
pub async fn ollama_pull(app: AppHandle, pulls: State<'_, Pulls>, id: String, model: String) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    pulls.0.lock().unwrap().insert(id.clone(), cancel.clone());
    let result = async {
        let c = client(Duration::from_secs(60 * 60 * 6))?;
        let res = c.post(format!("{BASE}/api/pull")).json(&json!({ "model": model, "stream": true })).send().await.map_err(conn_err)?;
        if !res.status().is_success() {
            return Err(error_text(res).await);
        }
        let mut stream = res.bytes_stream();
        let mut buf: Vec<u8> = vec![];
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            buf.extend_from_slice(&chunk.map_err(|e| format!("Download interrupted: {e}"))?);
            while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                let line: Vec<u8> = buf.drain(..=pos).collect();
                let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
                if let Some(err) = v["error"].as_str() {
                    return Err(format!("Ollama could not download {model}: {err}"));
                }
                let status = v["status"].as_str().unwrap_or("");
                let stage = if status == "success" { "done" } else if status.starts_with("verifying") || status.starts_with("writing") { "verifying" } else { "downloading" };
                app.emit(
                    "download-progress",
                    Progress { id: &id, received: v["completed"].as_u64().unwrap_or(0), total: v["total"].as_u64(), stage, status },
                )
                .ok();
                if status == "success" {
                    return Ok(());
                }
            }
        }
        Err(format!("Ollama stopped before {model} finished downloading. Press Download again to resume."))
    }
    .await;
    pulls.0.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub fn cancel_pull(pulls: State<'_, Pulls>, id: String) -> bool {
    if let Some(flag) = pulls.0.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
        return true;
    }
    false
}

#[derive(Deserialize)]
pub struct ChatRequest {
    model: String,
    system: Option<String>,
    messages: Vec<Value>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    num_ctx: Option<u32>,
    json: Option<bool>,
    timeout_ms: Option<u64>,
    /// Set for models whose GGUF has no chat template Ollama understands (some hf.co
    /// pulls): "mistral" or "gemma". The prompt is then built here and sent raw.
    prompt_format: Option<String>,
}

#[derive(Serialize)]
pub struct ChatReply {
    pub text: String,
    pub truncated: bool,
}

/// Builds a raw prompt in the model's own chat format, plus the stop strings that end its turn.
/// The BOS token is left to the tokenizer, which adds it for these models.
pub(crate) fn build_prompt(format: &str, system: Option<&str>, messages: &[Value]) -> Option<(String, Vec<&'static str>)> {
    let system = system.filter(|s| !s.trim().is_empty());
    let turns: Vec<(&str, &str)> = messages.iter().map(|m| (m["role"].as_str().unwrap_or("user"), m["content"].as_str().unwrap_or(""))).collect();
    let last_user = turns.iter().rposition(|(r, _)| *r != "assistant");
    let mut out = String::new();
    match format {
        // Mistral Nemo / Tekken: the system prompt goes at the top of the last user turn.
        "mistral" => {
            for (i, (role, text)) in turns.iter().enumerate() {
                if *role == "assistant" {
                    out.push_str(text);
                    out.push_str("</s>");
                } else {
                    out.push_str("[INST]");
                    if let (Some(sys), true) = (system, Some(i) == last_user) {
                        out.push_str(sys);
                        out.push_str("\n\n");
                    }
                    out.push_str(text);
                    out.push_str("[/INST]");
                }
            }
            Some((out, vec!["</s>", "[INST]"]))
        }
        // Gemma: no system role; the system prompt opens the first user turn.
        "gemma" => {
            for (i, (role, text)) in turns.iter().enumerate() {
                let who = if *role == "assistant" { "model" } else { "user" };
                out.push_str(&format!("<start_of_turn>{who}\n"));
                if let (Some(sys), true, "user") = (system, i == 0, who) {
                    out.push_str(sys);
                    out.push_str("\n\n");
                }
                out.push_str(text);
                out.push_str("<end_of_turn>\n");
            }
            out.push_str("<start_of_turn>model\n");
            Some((out, vec!["<end_of_turn>", "<start_of_turn>"]))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::build_prompt;
    use serde_json::json;

    #[test]
    fn mistral_puts_the_system_prompt_in_the_last_user_turn() {
        let msgs = [json!({"role":"user","content":"Hi"}), json!({"role":"assistant","content":"Hello."}), json!({"role":"user","content":"Go on"})];
        let (p, stop) = build_prompt("mistral", Some("Be brief."), &msgs).unwrap();
        assert_eq!(p, "[INST]Hi[/INST]Hello.</s>[INST]Be brief.\n\nGo on[/INST]");
        assert!(stop.contains(&"[INST]"));
    }

    #[test]
    fn gemma_ends_on_an_open_model_turn() {
        let (p, _) = build_prompt("gemma", Some("Be brief."), &[json!({"role":"user","content":"Hi"})]).unwrap();
        assert_eq!(p, "<start_of_turn>user\nBe brief.\n\nHi<end_of_turn>\n<start_of_turn>model\n");
    }

    #[test]
    fn embedding_models_are_not_offered_for_chat() {
        use super::can_chat;
        assert!(!can_chat(&json!({"name":"nomic-embed-text:latest","details":{"family":"nomic-bert","families":["nomic-bert"]}})));
        assert!(!can_chat(&json!({"name":"mxbai-embed-large:latest","details":{"family":"bert"}})));
        assert!(can_chat(&json!({"name":"hf.co/TheDrummer/Rocinante-12B-v1.1-GGUF:Q4_K_M","details":{"family":"llama","families":["llama"]}})));
        assert!(can_chat(&json!({"name":"gemma3:12b","details":{"family":"gemma3"}})));
    }

    #[test]
    fn unknown_formats_use_ollamas_own_template() {
        assert!(build_prompt("chatml", None, &[]).is_none());
    }
}

/// One non-streaming chat turn: /api/chat with Ollama's template, or /api/generate with a
/// raw prompt when the model needs its format built here.
#[tauri::command]
pub async fn ollama_chat(req: ChatRequest) -> Result<ChatReply, String> {
    let c = client(Duration::from_millis(req.timeout_ms.unwrap_or(90_000)))?;
    let mut options = json!({
        "temperature": req.temperature.unwrap_or(0.8),
        "num_predict": req.max_tokens.unwrap_or(1024),
        "num_ctx": req.num_ctx.unwrap_or(8192),
        // Discourages replies that copy the previous turn word for word.
        "repeat_penalty": 1.12,
        "repeat_last_n": 256,
    });
    let raw = req.prompt_format.as_deref().and_then(|f| build_prompt(f, req.system.as_deref(), &req.messages));
    let (url, mut body) = if let Some((prompt, stop)) = raw {
        options["stop"] = json!(stop);
        (format!("{BASE}/api/generate"), json!({ "model": req.model, "prompt": prompt, "raw": true, "stream": false, "options": options }))
    } else {
        let mut messages = vec![];
        if let Some(s) = req.system.filter(|s| !s.is_empty()) {
            messages.push(json!({ "role": "system", "content": s }));
        }
        messages.extend(req.messages);
        (format!("{BASE}/api/chat"), json!({ "model": req.model, "messages": messages, "stream": false, "options": options }))
    };
    if req.json.unwrap_or(false) {
        body["format"] = json!("json");
    }
    // Keep the model loaded between turns; Ollama's 5-minute default meant a ~20 s reload
    // whenever the player paused to think.
    body["keep_alive"] = json!("30m");
    let res = c.post(url).json(&body).send().await.map_err(conn_err)?;
    if !res.status().is_success() {
        return Err(error_text(res).await);
    }
    let v: Value = res.json().await.map_err(|e| format!("Ollama sent an unreadable reply: {e}"))?;
    let text = v["message"]["content"].as_str().or_else(|| v["response"].as_str()).unwrap_or("");
    Ok(ChatReply { text: text.trim().to_string(), truncated: v["done_reason"].as_str() == Some("length") })
}
