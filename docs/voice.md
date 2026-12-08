# Read-aloud voice

Settings > Voice turns on a narrator that reads Game Master replies (and book-mode pages) aloud.
Off by default, because the first use downloads a voice model.

- Modes: read every reply (each new reply once it has finished arriving), only when I press play
  (a Read aloud button under each reply), off.
- Voices: the free list ohnna picked on 2026-12-06 ("Free Voiceover Voices" doc). Kokoro (Heart,
  Bella, Sarah, Emma, Michael, George) through `kokoro-js`, and Phonon (Everly, Hadley, Bryony,
  Juniper, Fairy Godmother, Master Aldric) through `phonon-tts`. Default narrator: Phonon Everly (ohnna, 2026-12-07), because Kokoro on a processor makes speech
  slower than it plays (6 to 9 s for a 3 s sentence on a 2-core machine). Kokoro uses the graphics
  card (WebGPU, fp32, about 330 MB) when the browser has one, and is marked "(slower)" otherwise.
  Piper is left out: it needs a server and the site is static.
- Both run in the browser, in workers, with no key and no cost. Models come from Hugging Face on
  first use (Kokoro q8 about 90 MB, Phonon 31m about 40 MB) and the browser keeps them.
- Once voice is on, the chosen narrator downloads and warms up in the background (`warmVoice`).
  The first piece of a reply is kept short so the first sound comes sooner.
- Music drops to a third while the narrator speaks (`audioManager.setNarrationDuck`).
- A failure shows under the reply with Retry. There is no fallback to another voice.

Code: `src/voice/voices.ts` (list and settings), `src/voice/engine.ts` (playback),
`src/voice/kokoroWorker.ts`, `src/voice/text.ts` (markdown to speakable text), `src/voice/ui/`.
`.npmrc` skips onnxruntime-node's CUDA download (it comes with kokoro-js but the site never uses it).
Check: the "Voice smoke test" workflow makes each engine speak in headless Chromium.
