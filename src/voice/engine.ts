/**
 * The voice engine: reads text aloud in the player's browser with Kokoro or Phonon.
 *
 * One thing speaks at a time. Speaking something new stops what was playing. Audio is played
 * sentence by sentence as it is made, so long replies start quickly. Music is turned down
 * while the voice speaks. A failure is shown as a failure (no silent fallback to another voice).
 */
import type { PhononTTS } from 'phonon-tts';
import { audioManager } from '../audio/manager';
import { speakableText } from './text';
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
}

/* Kokoro, in its own worker. */
let kokoroWorker: Worker | null = null;
let kokoroSeq = 0;
let kokoroActive = 0;
const kokoro: Engine = {
  speak(text, voice, onChunk, isCancelled, onProgress) {
    if (!kokoroWorker) kokoroWorker = new Worker(new URL('./kokoroWorker.ts', import.meta.url), { type: 'module' });
    const worker = kokoroWorker;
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
          if (!/cancel/i.test(err.message)) {
            worker.terminate();
            if (kokoroWorker === worker) kokoroWorker = null;
          }
          reject(err);
        } else resolve();
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ type: 'speak', id, text, voice: voice.engineVoice, speed: getVoiceSpeed() });
    });
  },
  cancel() {
    if (kokoroWorker && kokoroActive) kokoroWorker.postMessage({ type: 'cancel', id: kokoroActive });
  }
};

/* Phonon, which runs its own worker. */
let phononPromise: Promise<PhononTTS> | null = null;
const phononVoices = new Set<string>();
let phononAbort: AbortController | null = null;
const phonon: Engine = {
  async speak(text, voice, onChunk, isCancelled, onProgress) {
    if (!phononPromise) {
      const files = new Map<string, { loaded: number; total: number }>();
      phononPromise = import('phonon-tts').then(({ PhononTTS }) =>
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
            onProgress(total ? loaded / total : undefined);
          }
        })
      );
      phononPromise.catch(() => {
        phononPromise = null;
      });
    }
    const tts = await phononPromise;
    if (!phononVoices.has(voice.engineVoice)) {
      await tts.addVoice(voice.engineVoice, phononVoiceUrl(voice));
      phononVoices.add(voice.engineVoice);
    }
    onProgress(1);
    phononAbort = new AbortController();
    const stream = tts.stream(text, { voice: voice.engineVoice, signal: phononAbort.signal });
    try {
      for await (const pcm of stream) {
        if (isCancelled()) break;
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
  let started = false;
  try {
    await ENGINES[voice.engine].speak(
      text,
      voice,
      (pcm, sr) => {
        if (!live()) return;
        if (!started) {
          started = true;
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
