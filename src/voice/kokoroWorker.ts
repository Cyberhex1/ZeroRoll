/// <reference lib="webworker" />
/**
 * Kokoro runs here, off the page's main thread, so the story stays smooth while a sentence is
 * being made. Messages: load, speak (streams one chunk per sentence back), cancel.
 */
import type { KokoroTTS } from 'kokoro-js';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

type InMsg =
  | { type: 'load' }
  | { type: 'speak'; id: number; text: string; voice: string; speed: number }
  | { type: 'cancel'; id: number };

let ttsPromise: Promise<KokoroTTS> | null = null;
const cancelled = new Set<number>();
const post = (msg: unknown, transfer?: Transferable[]) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer ?? []);

function load(): Promise<KokoroTTS> {
  if (!ttsPromise) {
    ttsPromise = (async () => {
      const { KokoroTTS } = await import('kokoro-js');
      const files = new Map<string, { loaded: number; total: number }>();
      return KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: 'q8',
        device: 'wasm',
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
    })();
    ttsPromise.catch(() => {
      ttsPromise = null;
    });
  }
  return ttsPromise;
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.id);
    return;
  }
  if (msg.type === 'load') {
    try {
      await load();
      post({ type: 'loaded' });
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  const { id, text, voice, speed } = msg;
  try {
    const tts = await load();
    post({ type: 'loaded' });
    for await (const part of tts.stream(text, { voice: voice as any, speed })) {
      if (cancelled.has(id)) break;
      const pcm = part.audio.audio as Float32Array;
      post({ type: 'chunk', id, pcm, sampleRate: part.audio.sampling_rate }, [pcm.buffer]);
    }
    post({ type: 'done', id });
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(id);
  }
};
