/**
 * Read-aloud voices: the free voices from ohnna's "Free Voiceover Voices" list (2026-12-06).
 * Both engines run in the player's browser, so there is no server, no key and no per-use cost.
 *
 * - Kokoro (kokoro-js, Apache 2.0): 82M model, about 90 MB on first use, about a second per sentence.
 * - Phonon (phonon-tts, Apache 2.0 / MIT): 31M model, smaller and starts talking almost at once.
 *
 * Piper (the list's backup voice) is left out: it needs a server, and ZeroRoll is a static site.
 *
 * Settings live in localStorage and default to off, because the first use downloads a model.
 * The default narrator is Phonon Everly (fast everywhere).
 */

export type VoiceEngineId = 'kokoro' | 'phonon';

export interface VoiceInfo {
  /** "kokoro:af_heart" or "phonon:Everly". */
  id: string;
  engine: VoiceEngineId;
  /** The engine's own id: a Kokoro voice key, or the Phonon voice name. */
  engineVoice: string;
  label: string;
  group: 'Female narrators' | 'Male narrators' | 'Character voices';
  accent?: string;
  feel: string;
  /** Phonon only: the voice file in the gradium/phonon-voices catalog. */
  file?: string;
}

const PHONON_VOICE_BASE = 'https://huggingface.co/gradium/phonon-voices/resolve/main/';

export const VOICES: VoiceInfo[] = [
  { id: 'phonon:Everly', engine: 'phonon', engineVoice: 'Everly', label: 'Everly', group: 'Female narrators', accent: 'American', feel: 'Soft, rounded, relaxed; starts almost instantly', file: 'voices/vjFyp2BcCyTlUmYb.safetensors' },
  { id: 'phonon:Hadley', engine: 'phonon', engineVoice: 'Hadley', label: 'Hadley', group: 'Female narrators', accent: 'American', feel: 'Calm, even and kind', file: 'voices/bXwrkHhURL1VFJdG.safetensors' },
  { id: 'phonon:Bryony', engine: 'phonon', engineVoice: 'Bryony', label: 'Bryony', group: 'Female narrators', feel: 'Rich, warm, close to the mic', file: 'voices/gfP44RlHwr2kEwk7.safetensors' },
  { id: 'phonon:Juniper', engine: 'phonon', engineVoice: 'Juniper', label: 'Juniper', group: 'Female narrators', accent: 'American', feel: 'Cheerful, with warmth underneath', file: 'voices/NIWIOv5vTi5eRMj8.safetensors' },
  { id: 'kokoro:af_heart', engine: 'kokoro', engineVoice: 'af_heart', label: 'Heart', group: 'Female narrators', accent: 'American', feel: 'Warm and clear; the best Kokoro voice' },
  { id: 'kokoro:af_bella', engine: 'kokoro', engineVoice: 'af_bella', label: 'Bella', group: 'Female narrators', accent: 'American', feel: 'Brighter and more animated' },
  { id: 'kokoro:af_sarah', engine: 'kokoro', engineVoice: 'af_sarah', label: 'Sarah', group: 'Female narrators', accent: 'American', feel: 'Less polished' },
  { id: 'kokoro:bf_emma', engine: 'kokoro', engineVoice: 'bf_emma', label: 'Emma', group: 'Female narrators', accent: 'British', feel: "Kokoro's best British voice" },
  { id: 'kokoro:am_michael', engine: 'kokoro', engineVoice: 'am_michael', label: 'Michael', group: 'Male narrators', accent: 'American', feel: 'Steady narrator' },
  { id: 'kokoro:bm_george', engine: 'kokoro', engineVoice: 'bm_george', label: 'George', group: 'Male narrators', accent: 'British', feel: 'Older, storyteller feel' },
  { id: 'phonon:Fairy Godmother', engine: 'phonon', engineVoice: 'Fairy Godmother', label: 'Fairy Godmother', group: 'Character voices', feel: 'Cozy narrator or kind elder; warm, grandmotherly', file: 'voices/QXNr0SvkukLB4wPq.safetensors' },
  { id: 'phonon:Master Aldric', engine: 'phonon', engineVoice: 'Master Aldric', label: 'Master Aldric', group: 'Character voices', feel: 'Wise mentor or wizard; rich, aged British voice', file: 'voices/gSgG5Tor0GPEnqzC.safetensors' }
];

/** Phonon Everly: starts in about 0.2 s once loaded (ohnna's pick, 2026-12-07). Kokoro is slow without a graphics card. */
export const DEFAULT_VOICE = 'phonon:Everly';

export const ENGINE_INFO: Record<VoiceEngineId, { label: string; download: string; note: string }> = {
  kokoro: { label: 'Kokoro', download: 'about 90 MB, or 330 MB with a graphics card', note: 'quick on a graphics card, several seconds per sentence without one' },
  phonon: { label: 'Phonon', download: 'about 40 MB', note: 'starts talking almost at once' }
};

export function voiceInfo(id: string): VoiceInfo | undefined {
  return VOICES.find((v) => v.id === id);
}

export function phononVoiceUrl(v: VoiceInfo): string {
  return PHONON_VOICE_BASE + (v.file ?? '');
}

/* -------------------------------- settings -------------------------------- */

/** off: no voice and no button; auto: read each new reply aloud; ask: only the play button. */
export type VoiceMode = 'off' | 'auto' | 'ask';

const MODE_KEY = 'zeroroll_voice_mode';
const VOICE_KEY = 'zeroroll_voice';
const SPEED_KEY = 'zeroroll_voice_speed';
const VOLUME_KEY = 'zeroroll_voice_volume';

const listeners = new Set<() => void>();
export function subscribeVoiceSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const changed = () => listeners.forEach((fn) => fn());

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (_) {}
  changed();
}

/** Off until the player turns it on: the first use downloads a voice model. */
export function getVoiceMode(): VoiceMode {
  const v = read(MODE_KEY);
  return v === 'auto' || v === 'ask' ? v : 'off';
}
export function setVoiceMode(mode: VoiceMode): void {
  write(MODE_KEY, mode);
}

export function getVoice(): VoiceInfo {
  return voiceInfo(read(VOICE_KEY) || '') ?? voiceInfo(DEFAULT_VOICE)!;
}
export function setVoice(id: string): void {
  if (voiceInfo(id)) write(VOICE_KEY, id);
}

/** Speaking speed, 0.7 to 1.4. Kokoro only; Phonon voices speak at their own pace. */
export function getVoiceSpeed(): number {
  const n = Number(read(SPEED_KEY));
  return Number.isFinite(n) && n >= 0.7 && n <= 1.4 ? n : 1;
}
export function setVoiceSpeed(n: number): void {
  write(SPEED_KEY, String(Math.max(0.7, Math.min(1.4, Math.round(n * 20) / 20))));
}

export function getVoiceVolume(): number {
  const raw = read(VOLUME_KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1;
}
export function setVoiceVolume(n: number): void {
  write(VOLUME_KEY, String(Math.max(0, Math.min(1, n))));
}
