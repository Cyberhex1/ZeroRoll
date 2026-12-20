# ZeroRoll PC app (Tauri)

The PC app is the same web app in a native window (`src-tauri/`, Tauri 2) plus a local
model run by [Ollama](https://ollama.com), so quick replies (the router's basic tier) are
free, private and work offline. Story turns keep using the player's chosen provider.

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

## Play on your phone

Settings > Play on your phone (PC app only) turns on a small web server on the home
network (`src-tauri/src/phone.rs`, port 7878, or the next free one up to 7882). It serves the
app's own built files, so the phone gets the same version as the PC, plus two endpoints:

- `GET /api/phone/hello`: the PC's local model (name, context).
- `POST /api/phone/chat`: one turn. The PC fills in the model, context and prompt format, then
  runs it through the same `ollama_chat` the PC uses.

Both need `Authorization: Bearer <pairing code>`. The code is random, kept in the PC's
localStorage, and goes in the QR link (`http://<pc>:7878/?pair=<code>`). "New pairing code"
unpairs every phone. The server is off until the player ticks the box, and comes back at
start-up if they left it on.

On the phone (`src/desktop/phoneClient.ts`) the code is saved and removed from the address bar.
The pairing only counts on the page the PC served (same origin), so the phone's normal
zeroroll.pages.dev copy is unaffected. While paired, every AI call goes to the PC first: the
router's local step (`localBasicTier`, every turn) and `executeUniversalPrompt` (D&D turns,
story rolls). A phone key, if any, answers only when the PC can't be reached.

Limits: the page is plain http on the LAN, so browser features that need a secure context
(WebGPU for the Kokoro voice) are off there; saves on the phone belong to that address, so a
new PC address means a fresh save list (use Backup to move campaigns); Google sign-in does not
work on a LAN address. Windows asks to allow ZeroRoll through the firewall the first time.

Hands-on check without a PC: build `dist`, run a stand-in for Ollama on 127.0.0.1:11434, then
`PHONE_SERVE_SECS=600 cargo test serve_for_phone_check -- --ignored` in `src-tauri` and open
`http://<container ip>:7878/?pair=test-pairing-code-0001` with a phone emulator.
