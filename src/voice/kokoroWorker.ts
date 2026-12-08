/// <reference lib="webworker" />
/**
 * Kokoro runs here, off the page's main thread, so the story stays smooth while a piece is
 * being made. Messages: load (download and warm up), speak (one audio chunk back per piece),
 * cancel.
 */
import type { KokoroTTS } from 'kokoro-js';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export type KokoroDtype = 'q8' | 'fp16' | 'fp32' | 'q4';
export type KokoroDevice = 'wasm' | 'webgpu';

type InMsg =
  | { type: 'load'; dtype: KokoroDtype; device: KokoroDevice; voice?: string }
  | { type: 'speak'; id: number; pieces: string[]; voice: string; speed: number; dtype: KokoroDtype; device: KokoroDevice }
  | { type: 'cancel'; id: number };

let tts: Promise<KokoroTTS> | null = null;
let loadedAs = '';
const warmVoices = new Set<string>();
const cancelled = new Set<number>();
/** One generation at a time: a warm-up and a play can overlap, and the model runs one call at once. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => {});
  return next;
}
const post = (msg: unknown, transfer?: Transferable[]) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer ?? []);

function load(dtype: KokoroDtype, device: KokoroDevice): Promise<KokoroTTS> {
  const as = `${dtype}/${device}`;
  if (!tts || loadedAs !== as) {
    loadedAs = as;
    warmVoices.clear();
    const t0 = performance.now();
    tts = (async () => {
      const { KokoroTTS } = await import('kokoro-js');
      const files = new Map<string, { loaded: number; total: number }>();
      const model = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype,
        device,
        progress_callback: (p: any) => {
          if (p?.status === 'progress' && p.file) {
            files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
            let loaded = 0;
            let total = 0;
            files.forEach((f) => {
              loaded += f.loaded;
              total += f.total;
            });
            post({ type: 'progress', loaded, total });
          }
        }
      });
      post({ type: 'timing', phase: 'load', ms: Math.round(performance.now() - t0), as });
      return model;
    })();
    tts.catch(() => {
      tts = null;
    });
  }
  return tts;
}

/** The first run of a voice is slow (session set-up, voice file download); pay it early. */
async function warm(model: KokoroTTS, voice: string): Promise<void> {
  if (warmVoices.has(voice)) return;
  const t0 = performance.now();
  await serial(() => model.generate('Hi.', { voice: voice as any }));
  warmVoices.add(voice);
  post({ type: 'timing', phase: 'warm', ms: Math.round(performance.now() - t0), voice });
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.id);
    return;
  }
  if (msg.type === 'load') {
    try {
      const model = await load(msg.dtype, msg.device);
      post({ type: 'loaded' });
      if (msg.voice) await warm(model, msg.voice);
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  const { id, pieces, voice, speed } = msg;
  try {
    const model = await load(msg.dtype, msg.device);
    post({ type: 'loaded' });
    for (const piece of pieces) {
      if (cancelled.has(id)) break;
      const t0 = performance.now();
      const audio = await serial(() => model.generate(piece, { voice: voice as any, speed }));
      warmVoices.add(voice);
      if (cancelled.has(id)) break;
      const pcm = audio.audio as Float32Array;
      post({ type: 'chunk', id, pcm, sampleRate: audio.sampling_rate, genMs: Math.round(performance.now() - t0), chars: piece.length }, [pcm.buffer]);
    }
    post({ type: 'done', id });
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(id);
  }
};
