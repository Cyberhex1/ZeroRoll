/**
 * The voice engine: reads text aloud in the player's browser with Kokoro or Phonon.
 *
 * One thing speaks at a time. Speaking something new stops what was playing. Audio is played
 * sentence by sentence as it is made, so long replies start quickly. Music is turned down
 * while the voice speaks. A failure is shown as a failure (no silent fallback to another voice).
 */
import type { PhononTTS } from 'phonon-tts';
import { audioManager } from '../audio/manager';
import { speakableText, speechPieces } from './text';
import type { KokoroDevice, KokoroDtype } from './kokoroWorker';
import { ENGINE_INFO, getVoiceSpeed, getVoiceVolume, phononVoiceUrl, type VoiceEngineId, type VoiceInfo } from './voices';

export type VoiceStatus = 'idle' | 'loading' | 'speaking' | 'error';

export interface VoiceState {
  status: VoiceStatus;
  /** What is being read: a log message id, or "preview:<voice id>". */
  key: string | null;
  /** Model download progress while loading, 0..1, when the size is known. */
  progress?: number;
  error?: string;
}

let state: VoiceState = { status: 'idle', key: null };
const listeners = new Set<(s: VoiceState) => void>();

export function getVoiceState(): VoiceState {
  return state;
}
export function subscribeVoiceState(fn: (s: VoiceState) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function setState(next: VoiceState): void {
  state = next;
  listeners.forEach((fn) => fn(state));
  audioManager.setNarrationDuck(next.status === 'speaking');
}

/* -------------------------------- timings ------------------------------- */

/** Where the wait goes, for the voice smoke test (window.__zrVoiceTimings). */
function timing(entry: Record<string, unknown>): void {
  const w = globalThis as any;
  (w.__zrVoiceTimings ||= []).push({ at: Math.round(performance.now()), ...entry });
}

/* ------------------------------- playback ------------------------------- */

let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
let sources: AudioBufferSourceNode[] = [];
let playhead = 0;

function audio(): { ctx: AudioContext; gain: GainNode } {
  if (!ctx || ctx.state === 'closed') {
    ctx = new AudioContext();
    gain = ctx.createGain();
    gain.connect(ctx.destination);
  }
  gain!.gain.value = getVoiceVolume();
  return { ctx, gain: gain! };
}

function schedule(pcm: Float32Array, sampleRate: number): void {
  const { ctx, gain } = audio();
  if (!pcm.length) return;
  const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
  buffer.getChannelData(0).set(pcm);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(gain);
  playhead = Math.max(playhead, ctx.currentTime + 0.05);
  src.start(playhead);
  playhead += buffer.duration;
  sources.push(src);
  src.onended = () => {
    sources = sources.filter((s) => s !== src);
  };
}

function stopAudio(): void {
  for (const s of sources) {
    try {
      s.stop();
    } catch (_) {}
  }
  sources = [];
  playhead = 0;
}

/** Resolves when everything scheduled so far has played (or the run was replaced). */
function untilPlayed(run: number): Promise<void> {
  return new Promise((resolve) => {
    const tick = () => {
      if (run !== currentRun || !ctx || ctx.currentTime >= playhead - 0.02) resolve();
      else setTimeout(tick, 100);
    };
    tick();
  });
}

/* -------------------------------- engines ------------------------------- */

interface Engine {
  /** Streams PCM chunks for `text`; stops early when `isCancelled` says so. */
  speak(text: string, voice: VoiceInfo, onChunk: (pcm: Float32Array, sampleRate: number) => void, isCancelled: () => boolean, onProgress: (p?: number) => void): Promise<void>;
  cancel(): void;
  /** Downloads the model and readies the voice ahead of time, so the first play starts sooner. */
  warm(voice: VoiceInfo): void;
}

/* Kokoro, in its own worker. */
let kokoroWorker: Worker | null = null;
let kokoroSeq = 0;
let kokoroActive = 0;

/**
 * Kokoro on the CPU (wasm, q8) makes speech slower than it plays: 6 to 9 seconds for a
 * 3-second sentence on a 2-core machine. On a graphics card (WebGPU, fp32) it is many times
 * faster, so the GPU is used when the browser has one. Override for testing with localStorage
 * zeroroll_voice_kokoro = "fp32/wasm" and so on.
 */
let gpuCheck: Promise<boolean> | null = null;
export function hasWebGpu(): Promise<boolean> {
  if (!gpuCheck) {
    const gpu = (globalThis.navigator as any)?.gpu;
    gpuCheck = gpu
      ? Promise.resolve(gpu.requestAdapter())
          .then((a: unknown) => !!a)
          .catch(() => false)
      : Promise.resolve(false);
  }
  return gpuCheck;
}

export async function kokoroConfig(): Promise<{ dtype: KokoroDtype; device: KokoroDevice }> {
  let raw = '';
  try {
    raw = localStorage.getItem('zeroroll_voice_kokoro') || '';
  } catch (_) {}
  const [dtype, device] = raw.split('/');
  if (['q8', 'fp16', 'fp32', 'q4'].includes(dtype)) {
    return { dtype: dtype as KokoroDtype, device: device === 'webgpu' ? 'webgpu' : 'wasm' };
  }
  return (await hasWebGpu()) ? { dtype: 'fp32', device: 'webgpu' } : { dtype: 'q8', device: 'wasm' };
}

function kokoroWorkerNow(): Worker {
  if (!kokoroWorker) {
    kokoroWorker = new Worker(new URL('./kokoroWorker.ts', import.meta.url), { type: 'module' });
    kokoroWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'timing') timing({ engine: 'kokoro', ...e.data });
    });
  }
  return kokoroWorker;
}

const kokoro: Engine = {
  warm(voice) {
    void kokoroConfig().then((cfg) => kokoroWorkerNow().postMessage({ type: 'load', voice: voice.engineVoice, ...cfg }));
  },
  async speak(text, voice, onChunk, isCancelled, onProgress) {
    const cfg = await kokoroConfig();
    const worker = kokoroWorkerNow();
    const id = ++kokoroSeq;
    kokoroActive = id;
    return new Promise<void>((resolve, reject) => {
      const onMessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === 'progress') onProgress(m.total ? m.loaded / m.total : undefined);
        else if (m.type === 'loaded') onProgress(1);
        else if (m.type === 'error' && m.id === undefined) finish(new Error(m.message));
        else if (m.id !== id) return;
        else if (m.type === 'chunk') {
          timing({ engine: 'kokoro', phase: 'piece', ms: m.genMs, chars: m.chars, seconds: +(m.pcm.length / m.sampleRate).toFixed(2) });
          if (!isCancelled()) onChunk(m.pcm, m.sampleRate);
        } else if (m.type === 'done') finish();
        else if (m.type === 'error') finish(new Error(m.message));
      };
      const onError = (e: ErrorEvent) => finish(new Error(e.message || 'The Kokoro voice worker failed to start.'));
      const finish = (err?: Error) => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        if (err) {
          // A worker that failed to load is replaced on the next try.
          worker.terminate();
          if (kokoroWorker === worker) kokoroWorker = null;
          reject(err);
        } else resolve();
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ type: 'speak', id, pieces: speechPieces(text), voice: voice.engineVoice, speed: getVoiceSpeed(), ...cfg });
    });
  },
  cancel() {
    if (kokoroWorker && kokoroActive) kokoroWorker.postMessage({ type: 'cancel', id: kokoroActive });
  }
};

/* Phonon, which runs its own worker. */
let phononPromise: Promise<PhononTTS> | null = null;
const phononVoices = new Map<string, Promise<void>>();
let phononAbort: AbortController | null = null;
let phononProgress: ((p?: number) => void) | null = null;

function phononModel(): Promise<PhononTTS> {
  if (!phononPromise) {
    const files = new Map<string, { loaded: number; total: number }>();
    const t0 = performance.now();
    phononPromise = import('phonon-tts')
      .then(({ PhononTTS }) =>
        PhononTTS.load({
          lang: 'en',
          onProgress: (p) => {
            files.set(p.file, { loaded: p.loaded, total: p.total ?? 0 });
            let loaded = 0;
            let total = 0;
            files.forEach((f) => {
              loaded += f.loaded;
              total += f.total;
            });
            phononProgress?.(total ? loaded / total : undefined);
          }
        })
      )
      .then((tts) => {
        timing({ engine: 'phonon', phase: 'load', ms: Math.round(performance.now() - t0), threads: tts.threads, device: tts.device });
        return tts;
      });
    phononPromise.catch(() => {
      phononPromise = null;
    });
  }
  return phononPromise;
}

async function phononWithVoice(voice: VoiceInfo): Promise<PhononTTS> {
  const tts = await phononModel();
  let added = phononVoices.get(voice.engineVoice);
  if (!added) {
    added = tts.addVoice(voice.engineVoice, phononVoiceUrl(voice));
    phononVoices.set(voice.engineVoice, added);
    added.catch(() => phononVoices.delete(voice.engineVoice));
  }
  await added;
  return tts;
}

const phonon: Engine = {
  warm(voice) {
    void phononWithVoice(voice).catch(() => {});
  },
  async speak(text, voice, onChunk, isCancelled, onProgress) {
    phononProgress = onProgress;
    const tts = await phononWithVoice(voice);
    phononProgress = null;
    onProgress(1);
    phononAbort = new AbortController();
    const t0 = performance.now();
    let first = true;
    const stream = tts.stream(text, { voice: voice.engineVoice, signal: phononAbort.signal });
    try {
      for await (const pcm of stream) {
        if (isCancelled()) break;
        if (first) {
          first = false;
          timing({ engine: 'phonon', phase: 'first-audio', ms: Math.round(performance.now() - t0) });
        }
        onChunk(pcm, tts.sampleRate);
      }
    } finally {
      if (isCancelled()) stream.cancel();
    }
  },
  cancel() {
    phononAbort?.abort();
  }
};

const ENGINES: Record<VoiceEngineId, Engine> = { kokoro, phonon };

/* --------------------------------- API ---------------------------------- */

let currentRun = 0;

/** Stops whatever is speaking. */
export function stopSpeaking(): void {
  currentRun++;
  kokoro.cancel();
  phonon.cancel();
  stopAudio();
  if (state.status !== 'idle') setState({ status: 'idle', key: null });
}

/**
 * Reads `markdown` aloud with `voice`. `key` names what is being read so the UI can show which
 * message is playing. Must be called from a click (or after one) so the browser allows sound.
 */
export async function speak(markdown: string, voice: VoiceInfo, key: string): Promise<void> {
  stopSpeaking();
  const run = currentRun;
  const text = speakableText(markdown);
  if (!text) return;
  const { ctx } = audio();
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  setState({ status: 'loading', key });
  const live = () => run === currentRun;
  const t0 = performance.now();
  let started = false;
  try {
    await ENGINES[voice.engine].speak(
      text,
      voice,
      (pcm, sr) => {
        if (!live()) return;
        if (!started) {
          started = true;
          timing({ engine: voice.engine, phase: 'press-to-sound', ms: Math.round(performance.now() - t0), voice: voice.id });
          setState({ status: 'speaking', key });
        }
        schedule(pcm, sr);
      },
      () => !live(),
      (progress) => {
        if (live() && !started) setState({ status: 'loading', key, progress });
      }
    );
    if (!live()) return;
    await untilPlayed(run);
    if (live()) setState({ status: 'idle', key: null });
  } catch (err) {
    if (!live()) return;
    stopAudio();
    const why = err instanceof Error ? err.message : String(err);
    setState({
      status: 'error',
      key,
      error: `${voice.label} (${ENGINE_INFO[voice.engine].label}) could not speak: ${why}`
    });
  }
}

/** Live volume change for the voice that is playing. */
export function applyVoiceVolume(): void {
  if (gain) gain.gain.value = getVoiceVolume();
}

export function clearVoiceError(): void {
  if (state.status === 'error') setState({ status: 'idle', key: null });
}

/** Gets the voice ready in the background (model download and first-run set-up). */
export function warmVoice(voice: VoiceInfo): void {
  ENGINES[voice.engine].warm(voice);
}
