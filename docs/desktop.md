# ZeroRoll PC app (Tauri)

The PC app is the same web app in a native window (`src-tauri/`, Tauri 2) plus a local
model, so quick replies (and every turn, if the player picks the local model) are free,
private and work offline. Two engines:

- **Built-in (llama.cpp)**: the portable zip ships a pinned llama-server in `llama/` beside
  `ZeroRoll.exe` (llama.cpp b13075, CUDA 12.4; built by `.github/workflows/desktop-portable.yml`).
  Nothing is downloaded from GitHub at runtime. The player downloads a GGUF from Hugging Face
  in Settings > Local model; it goes to the app data folder's `models/`. The server starts on
  the first chat with `-ngl 99 -c <context> --flash-attn on -ctk q8_0 -ctv q8_0 --jinja
  --reasoning off --parallel 1` and stops when the app exits (`src-tauri/src/llama.rs`).
  `--reasoning off` matters: without it Gemma 4 spends every token thinking and replies empty.
  Model ids for this engine look like `gguf:<file>`.
- **Ollama**, installed by the player, for any other model (below).

Tested 2026-12-08 on an RTX 3060 (12 GB): Gemma 4 12B QAT Q4_0, 49/49 layers on the GPU,
16k context in about 7.7 GB, about 42 tokens a second, JSON-schema replies and prompt
caching working.

To move to a newer llama.cpp: change the tag and sizes in the portable workflow and
`LLAMA_TAG` in `llama.rs`, then test on a real GPU first.

## Build and run

Prerequisites: Node 22, Rust (stable), and the Tauri system libraries for your OS
(https://v2.tauri.app/start/prerequisites/). Then:

```
npm ci
npm run desktop:dev     # dev window against the Vite dev server
npm run desktop:build   # installers in src-tauri/target/release/bundle
```

## Local model flow (Settings > Local model)

1. The player installs Ollama from https://ollama.com/download (the app has a **Get
   Ollama** button that opens that page).
2. **Check this PC** runs `system_check` (Rust): GPUs and VRAM (nvidia-smi, the Windows
   registry, AMD sysfs on Linux) and RAM. It then asks Ollama on `127.0.0.1:11434` for its
   version and installed models, and runs `ollama serve` if Ollama is installed but not
   running.
3. The VRAM band picks one regular model from `src/desktop/recommendations.json`, and one
   uncensored model as well when **Mature content** is on. Each pick is an Ollama tag
   (library tags, or `hf.co/<repo>:<quant>` for Hugging Face GGUFs).
4. **Download** pulls the tag through Ollama (`ollama_pull`, streaming progress). Ollama
   checks each layer's SHA-256 and resumes an interrupted pull, so **Pause** just stops
   the stream.
5. The router then sends basic-tier calls to `ollama_chat`, which forwards them to
   Ollama's `/api/chat` with the pick's context size. The calls go through Rust so the
   webview's origin is never subject to Ollama's CORS rules. If Ollama is not running,
   the call fails as a network error and the router steps on to the player's provider.

## Not yet verified

The recommendation list is marked `verified: false`: each entry still needs one real
pull and play-through on a machine with that much VRAM (Phase 1 gate: start the app,
detect the GPU, pull one 12B model, answer a prompt from localhost).
