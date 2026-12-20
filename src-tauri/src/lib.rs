//! ZeroRoll PC app. The web app runs unchanged in the window; this side adds what a
//! browser cannot do: look at the machine and talk to Ollama on localhost, so the
//! router's basic tier can use a local model, and serve the app to a phone on the same
//! Wi-Fi so it can play with that model too.

mod google_signin;
mod ollama;
mod phone;
mod system;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Updates: the installed app checks GitHub releases for a newer signed build
        // (see the desktop-release workflow) and restarts into it.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ollama::Pulls::default())
        .manage(phone::Phone::default())
        .invoke_handler(tauri::generate_handler![
            system::system_check,
            ollama::ollama_status,
            ollama::ollama_start,
            ollama::open_ollama_download,
            ollama::ollama_pull,
            ollama::cancel_pull,
            ollama::ollama_chat,
            phone::phone_status,
            phone::phone_start,
            phone::phone_stop,
            phone::phone_set_model,
            google_signin::google_signin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZeroRoll");
}
