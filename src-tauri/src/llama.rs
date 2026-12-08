//! Runs the bundled llama-server (llama.cpp) on 127.0.0.1 with a GGUF model the player
//! downloaded. The build is pinned and ships inside the app folder (`llama/` beside the
//! exe), so nothing is fetched from GitHub at runtime: that download is what broke on
//! 2026-11-04. Tested on an RTX 3060 (12 GB) with llama.cpp b13075 and Gemma 4 12B QAT:
//! 49/49 layers on the GPU, 16k context with a q8_0 KV cache in about 7.7 GB.
//!
//! The server starts on the first chat and stays up (the model takes seconds to load);
//! it is stopped when the player switches models or the app exits.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// The llama.cpp release the app ships with (see .github/workflows/desktop-portable.yml).
pub const LLAMA_TAG: &str = "b13075";

#[derive(Default)]
pub struct LlamaState {
    running: tokio::sync::Mutex<Option<Running>>,
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

struct Running {
    child: Child,
    port: u16,
    file: String,
    context: u32,
}

#[derive(Serialize)]
pub struct LlamaInfo {
    /// True when llama-server is in the app folder.
    available: bool,
    tag: &'static str,
    /// GGUF files already downloaded, with their sizes in bytes.
    models: Vec<(String, u64)>,
    /// The file the server has loaded now, if it is running.
    loaded: Option<String>,
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    received: u64,
    total: Option<u64>,
    stage: &'a str,
    status: &'a str,
}

fn server_exe() -> &'static str {
    if cfg!(windows) { "llama-server.exe" } else { "llama-server" }
}

/// Where llama-server is: ZEROROLL_LLAMA_DIR (for development), `llama/` beside the exe
/// (the portable zip), or `llama/` in the app's resources (an installer).
fn llama_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = vec![];
    if let Ok(d) = std::env::var("ZEROROLL_LLAMA_DIR") {
        dirs.push(PathBuf::from(d));
    }
    if let Some(exe_dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
        dirs.push(exe_dir.join("llama"));
    }
    if let Ok(res) = app.path().resource_dir() {
        dirs.push(res.join("llama"));
    }
    dirs.into_iter().find(|d| d.join(server_exe()).is_file())
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create the models folder: {e}"))?;
    Ok(dir)
}

/// A model file name the app may read or write: a plain *.gguf name, no folders.
fn checked_file(file: &str) -> Result<&str, String> {
    let ok = file.ends_with(".gguf") && !file.contains(['/', '\\', ':']) && !file.starts_with('.') && file.len() < 200;
    if ok { Ok(file) } else { Err(format!("Not a model file name: {file}")) }
}

fn free_port() -> Result<u16, String> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder().no_proxy().timeout(timeout).build().map_err(|e| e.to_string())
}

/// The flags tested on the player's PC. `--reasoning off` matters: without it Gemma 4
/// spends its whole token budget thinking and the reply comes back empty.
pub fn server_args(model: &str, port: u16, context: u32) -> Vec<String> {
    [
        "--host", "127.0.0.1",
        "--port", &port.to_string(),
        "-m", model,
        "-c", &context.to_string(),
        "-ngl", "99",
        "--flash-attn", "on",
        "-ctk", "q8_0",
        "-ctv", "q8_0",
        "--jinja",
        "--reasoning", "off",
        // One player, one conversation: one slot gets the whole context.
        "--parallel", "1",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

#[tauri::command]
pub async fn llama_info(app: AppHandle, state: State<'_, LlamaState>) -> Result<LlamaInfo, String> {
    let mut models = vec![];
    if let Ok(dir) = models_dir(&app) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.ends_with(".gguf") {
                    models.push((name, e.metadata().map(|m| m.len()).unwrap_or(0)));
                }
            }
        }
    }
    let loaded = state.running.lock().await.as_ref().map(|r| r.file.clone());
    Ok(LlamaInfo { available: llama_dir(&app).is_some(), tag: LLAMA_TAG, models, loaded })
}

/// Downloads a GGUF from Hugging Face into the models folder, resuming a `.part` file
/// left by an earlier try. `bytes` (the size Hugging Face lists) is checked at the end.
#[tauri::command]
pub async fn gguf_download(app: AppHandle, state: State<'_, LlamaState>, id: String, url: String, file: String, bytes: Option<u64>) -> Result<(), String> {
    let file = checked_file(&file)?.to_string();
    if !url.starts_with("https://huggingface.co/") {
        return Err("Models are only downloaded from huggingface.co.".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().unwrap().insert(id.clone(), cancel.clone());
    let result = async {
        let dir = models_dir(&app)?;
        let done = dir.join(&file);
        if done.is_file() && bytes.map_or(true, |b| done.metadata().map(|m| m.len() == b).unwrap_or(false)) {
            return Ok(());
        }
        let part = dir.join(format!("{file}.part"));
        let have = part.metadata().map(|m| m.len()).unwrap_or(0);
        // Hugging Face redirects to its CDN; reqwest follows redirects.
        let c = reqwest::Client::builder().timeout(Duration::from_secs(60 * 60 * 6)).build().map_err(|e| e.to_string())?;
        let mut req = c.get(&url);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let res = req.send().await.map_err(|e| format!("Download failed: {e}"))?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("Hugging Face answered {status} for {file}."));
        }
        let resumed = status.as_u16() == 206;
        let start = if resumed { have } else { 0 };
        let total = res.content_length().map(|n| n + start).or(bytes);
        let mut out = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(resumed)
            .truncate(!resumed)
            .open(&part)
            .map_err(|e| format!("Could not write {file}: {e}"))?;
        let mut received = start;
        let mut last_emit = 0u64;
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            let chunk = chunk.map_err(|e| format!("Download interrupted: {e}. Press Download again to resume."))?;
            out.write_all(&chunk).map_err(|e| format!("Could not write {file}: {e}"))?;
            received += chunk.len() as u64;
            if received - last_emit > 8 * 1024 * 1024 {
                last_emit = received;
                app.emit("download-progress", Progress { id: &id, received, total, stage: "downloading", status: "" }).ok();
            }
        }
        out.flush().ok();
        drop(out);
        if let Some(b) = bytes {
            if received != b {
                return Err(format!("{file} came out at {received} bytes, not {b}. Press Download again to resume."));
            }
        }
        std::fs::rename(&part, &done).map_err(|e| format!("Could not finish {file}: {e}"))?;
        app.emit("download-progress", Progress { id: &id, received, total, stage: "done", status: "" }).ok();
        Ok(())
    }
    .await;
    state.downloads.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub fn cancel_download(state: State<'_, LlamaState>, id: String) -> bool {
    match state.downloads.lock().unwrap().get(&id) {
        Some(flag) => {
            flag.store(true, Ordering::Relaxed);
            true
        }
        None => false,
    }
}

/// Starts llama-server with `file` unless it already runs with it, and returns its port.
async fn ensure(app: &AppHandle, state: &LlamaState, file: &str, context: u32) -> Result<u16, String> {
    let file = checked_file(file)?;
    let mut guard = state.running.lock().await;
    if let Some(r) = guard.as_mut() {
        let alive = matches!(r.child.try_wait(), Ok(None));
        if alive && r.file == file && r.context == context {
            return Ok(r.port);
        }
        r.child.kill().ok();
        r.child.wait().ok();
        *guard = None;
    }
    let dir = llama_dir(app).ok_or("llama-server is missing from the app folder. Use the full ZeroRoll PC zip, or pick an Ollama model instead.")?;
    let model = models_dir(app)?.join(file);
    if !model.is_file() {
        return Err(format!("{file} is not downloaded yet."));
    }
    let port = free_port()?;
    let mut cmd = Command::new(dir.join(server_exe()));
    cmd.args(server_args(&model.to_string_lossy(), port, context))
        .current_dir(&dir) // CUDA builds load their DLLs from beside the binary.
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start llama-server: {e}"))?;
    let health = format!("http://127.0.0.1:{port}/health");
    let c = client(Duration::from_secs(2))?;
    // Loading a 12B model from disk can take a minute on a slow drive.
    for _ in 0..240 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if let Ok(Some(code)) = child.try_wait() {
            return Err(format!("llama-server stopped while loading {file} ({code}). The model may not fit this GPU; try a smaller one."));
        }
        if let Ok(res) = c.get(&health).send().await {
            if res.status().is_success() {
                *guard = Some(Running { child, port, file: file.to_string(), context });
                return Ok(port);
            }
        }
    }
    child.kill().ok();
    child.wait().ok();
    Err(format!("llama-server did not finish loading {file} within 2 minutes."))
}

#[derive(Deserialize)]
pub struct LlamaChat {
    file: String,
    context: Option<u32>,
    system: Option<String>,
    messages: Vec<Value>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    /// Ask for a JSON object. With `schema`, the reply is constrained to that JSON schema.
    json: Option<bool>,
    schema: Option<Value>,
    /// Sampler preset (src/ai/samplers.ts).
    sampler: Option<Value>,
    timeout_ms: Option<u64>,
}

#[derive(Serialize)]
pub struct ChatReply {
    text: String,
    truncated: bool,
}

/// The request body for /v1/chat/completions. Pure, so it is unit tested.
pub fn chat_body(req: &LlamaChat) -> Value {
    let mut messages = vec![];
    if let Some(s) = req.system.as_ref().filter(|s| !s.is_empty()) {
        messages.push(json!({ "role": "system", "content": s }));
    }
    messages.extend(req.messages.iter().cloned());
    let mut body = json!({
        "messages": messages,
        "temperature": req.temperature.unwrap_or(0.8),
        "max_tokens": req.max_tokens.unwrap_or(1024),
        "stream": false,
        // Reuse the unchanged start of the prompt (the app orders prompts for this).
        "cache_prompt": true,
        // Belt and braces with --reasoning off: no hidden thinking eats the reply.
        "chat_template_kwargs": { "enable_thinking": false },
    });
    if let Some(Value::Object(s)) = &req.sampler {
        for key in ["top_p", "top_k", "min_p", "repeat_penalty", "dry_multiplier", "dry_base", "dry_allowed_length", "dry_penalty_last_n"] {
            if let Some(v) = s.get(key).filter(|v| v.is_number()) {
                body[key] = v.clone();
            }
        }
    }
    if let Some(schema) = req.schema.as_ref().filter(|s| s.is_object()) {
        body["response_format"] = json!({ "type": "json_schema", "json_schema": { "name": "reply", "schema": schema } });
    } else if req.json.unwrap_or(false) {
        body["response_format"] = json!({ "type": "json_object" });
    }
    body
}

#[tauri::command]
pub async fn llama_chat(app: AppHandle, state: State<'_, LlamaState>, req: LlamaChat) -> Result<ChatReply, String> {
    let port = ensure(&app, &state, &req.file, req.context.unwrap_or(16384)).await?;
    let c = client(Duration::from_millis(req.timeout_ms.unwrap_or(120_000)))?;
    let res = c
        .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .json(&chat_body(&req))
        .send()
        .await
        .map_err(|e| if e.is_timeout() { format!("timeout: the local model took too long to answer ({e}).") } else { format!("llama-server request failed: {e}") })?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| format!("llama-server sent an unreadable reply: {e}"))?;
    if !status.is_success() {
        let msg = v["error"]["message"].as_str().map(String::from).unwrap_or_else(|| v.to_string());
        return Err(format!("llama-server error ({status}): {msg}"));
    }
    let choice = &v["choices"][0];
    Ok(ChatReply {
        text: choice["message"]["content"].as_str().unwrap_or("").to_string(),
        truncated: choice["finish_reason"].as_str() == Some("length"),
    })
}

/// Exact token count for `content` with the loaded model (the budget manager's check).
#[tauri::command]
pub async fn llama_tokenize(app: AppHandle, state: State<'_, LlamaState>, file: String, context: Option<u32>, content: String) -> Result<usize, String> {
    let port = ensure(&app, &state, &file, context.unwrap_or(16384)).await?;
    let v: Value = client(Duration::from_secs(30))?
        .post(format!("http://127.0.0.1:{port}/tokenize"))
        .json(&json!({ "content": content }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(v["tokens"].as_array().map(|a| a.len()).unwrap_or(0))
}

#[tauri::command]
pub async fn stop_llama(state: State<'_, LlamaState>) -> Result<(), String> {
    if let Some(mut r) = state.running.lock().await.take() {
        r.child.kill().ok();
        r.child.wait().ok();
    }
    Ok(())
}

/// Called when the app exits, so no llama-server is left holding the GPU.
pub fn stop_now(app: &AppHandle) {
    if let Some(state) = app.try_state::<LlamaState>() {
        if let Ok(mut guard) = state.running.try_lock() {
            if let Some(mut r) = guard.take() {
                r.child.kill().ok();
                r.child.wait().ok();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(json_mode: bool, schema: Option<Value>) -> LlamaChat {
        LlamaChat {
            file: "m.gguf".into(),
            context: None,
            system: Some("Be brief.".into()),
            messages: vec![json!({"role":"user","content":"Hi"})],
            temperature: Some(1.0),
            max_tokens: Some(50),
            json: Some(json_mode),
            schema,
            sampler: Some(json!({"top_k": 64, "min_p": 0.1, "evil": 1})),
            timeout_ms: None,
        }
    }

    #[test]
    fn body_has_system_samplers_and_no_thinking() {
        let b = chat_body(&req(false, None));
        assert_eq!(b["messages"][0]["role"], "system");
        assert_eq!(b["messages"][1]["content"], "Hi");
        assert_eq!(b["top_k"], 64);
        assert_eq!(b["min_p"], 0.1);
        assert!(b.get("evil").is_none());
        assert_eq!(b["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(b["cache_prompt"], true);
        assert!(b.get("response_format").is_none());
    }

    #[test]
    fn body_constrains_json() {
        let schema = json!({"type":"object","properties":{"action":{"type":"string"}}});
        assert_eq!(chat_body(&req(true, Some(schema.clone())))["response_format"]["json_schema"]["schema"], schema);
        assert_eq!(chat_body(&req(true, None))["response_format"]["type"], "json_object");
    }

    #[test]
    fn args_match_the_tested_flags() {
        let a = server_args("m.gguf", 8089, 16384).join(" ");
        assert!(a.contains("-c 16384"));
        assert!(a.contains("--flash-attn on -ctk q8_0 -ctv q8_0 --jinja --reasoning off"));
        assert!(a.contains("--host 127.0.0.1"));
    }

    #[test]
    fn file_names_stay_in_the_models_folder() {
        assert!(checked_file("gemma-4-12b-it-qat-q4_0.gguf").is_ok());
        assert!(checked_file("../x.gguf").is_err());
        assert!(checked_file("C:\\x.gguf").is_err());
        assert!(checked_file("x.exe").is_err());
    }
}
