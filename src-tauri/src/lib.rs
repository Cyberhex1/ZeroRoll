//! ZeroRoll PC app. The web app runs unchanged in the window; this side adds what a
//! browser cannot do: look at the machine and run a local model, either with the bundled
//! llama-server (llama.cpp) or through Ollama on localhost.

mod llama;
mod ollama;
mod system;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ollama::Pulls::default())
        .manage(llama::LlamaState::default())
        .invoke_handler(tauri::generate_handler![
            system::system_check,
            ollama::ollama_status,
            ollama::ollama_start,
            ollama::open_ollama_download,
            ollama::ollama_pull,
            ollama::cancel_pull,
            ollama::ollama_chat,
            llama::llama_info,
            llama::gguf_download,
            llama::cancel_download,
            llama::llama_chat,
            llama::llama_tokenize,
            llama::stop_llama,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ZeroRoll")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                llama::stop_now(app);
            }
        });
}
