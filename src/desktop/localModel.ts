/**
 * PC app only: picking a local model and remembering which one the basic tier uses.
 * Two engines:
 *   - the bundled llama-server (src-tauri/src/llama.rs): GGUF files downloaded from Hugging
 *     Face into the app's models folder. Model ids look like "gguf:<file>".
 *   - Ollama, installed by the player (src-tauri/src/ollama.rs). Model ids are Ollama tags.
 */
import recommendations from './recommendations.json';
import { isTauri } from '../lib/platform';

export interface ModelPick {
  name: string;
  /** Ollama tag, e.g. "gemma3:12b" or "hf.co/<repo>:<quant>". */
  ollama: string;
  /** For the bundled llama-server: the GGUF on Hugging Face and its exact size. */
  gguf?: { repo: string; file: string; bytes: number };
  /** Why this model was picked, in a sentence the player reads. */
  why?: string;
  /** Build the chat prompt in this format instead of relying on the GGUF's template. */
  promptFormat?: 'mistral' | 'gemma';
  sizeGb: number;
  context: number;
  verified: boolean;
}

export interface Band {
  id: string;
  label: string;
  minVramGb: number;
  regular: ModelPick;
  uncensored: ModelPick;
}

export interface SystemInfo {
  os: string;
  arch: string;
  cpu_threads: number;
  ram_gb: number;
  gpus: Array<{ name: string; vendor: string; vram_gb: number }>;
  backend: 'cuda' | 'vulkan' | 'metal' | 'cpu';
  usable_vram_gb: number;
}

export interface OllamaStatus {
  running: boolean;
  version: string | null;
  models: string[];
}

export const BANDS: Band[] = (recommendations as { bands: Band[] }).bands;

/** The largest band the machine fits; on CPU only, the CPU band. */
export function bandFor(info: Pick<SystemInfo, 'usable_vram_gb' | 'backend'>): Band {
  if (info.backend === 'cpu') return BANDS[0];
  let best = BANDS[0];
  for (const b of BANDS) if (info.usable_vram_gb >= b.minVramGb) best = b;
  return best;
}

/**
 * Item 15: the context a pick gets on this PC. The model plus its cache must fit in the
 * usable VRAM minus 1.5 GB kept free for Windows and the app; if the pick's own context
 * doesn't fit, 8k does (a 12B Q4 model's 8k cache is well under 1 GB).
 */
export function contextForPick(pick: Pick<ModelPick, 'context' | 'sizeGb'>, info?: Pick<SystemInfo, 'usable_vram_gb' | 'backend'> | null): number {
  if (!info || info.backend === 'cpu') return Math.min(pick.context, 8192);
  const room = info.usable_vram_gb - 1.5 - pick.sizeGb;
  // About 1 GB of q8_0 cache per 16k tokens for a 12B model.
  return room >= pick.context / 16384 ? pick.context : Math.min(pick.context, 8192);
}

/** Uncensored picks are offered only when the player has Mature content turned on. */
export function picksFor(band: Band, mature: boolean): ModelPick[] {
  return mature ? [band.regular, band.uncensored] : [band.regular];
}

/** Ollama lists a pulled model as "<tag>" or "<tag>:latest"; library tags compare case-insensitively. */
export function isInstalled(tag: string, models: string[]): boolean {
  const want = tag.toLowerCase();
  return models.some((m) => {
    const have = m.toLowerCase();
    return have === want || have === `${want}:latest`;
  });
}

/* ------------------------------- local settings ------------------------------ */

const LOCAL_KEY = 'zeroroll_local_llm';

export interface LocalModelSettings {
  /** Use the local model for the basic tier. */
  enabled: boolean;
  /** Use the local model first for every tier (story turns too), with the player's provider as the fallback. */
  allTurns?: boolean;
  /** Ollama tag of the chosen model. */
  model?: string;
  /** Display name of the chosen model. */
  modelName?: string;
  context?: number;
}

export function getLocalModelSettings(): LocalModelSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
    return { enabled: raw.enabled === true, allTurns: raw.allTurns === true, model: typeof raw.model === 'string' ? raw.model : undefined, modelName: raw.modelName, context: raw.context };
  } catch (_) {
    return { enabled: false };
  }
}

export function saveLocalModelSettings(s: LocalModelSettings): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(s));
  } catch (_) {}
}

/** The local model for the router's basic tier, or null when it should not be used. */
export function localBasicTier(): ({ model: string; allTurns: boolean } & LocalCall) | null {
  if (!isTauri()) return null;
  const s = getLocalModelSettings();
  if (!s.enabled || !s.model) return null;
  return { model: s.model, ...localCallOf(s.model, s.context), allTurns: s.allTurns === true };
}

/** The local model's context when it answers this tier first, so prompts fit it. */
export function localContextFor(tier: 'basic' | 'good' | 'best'): number | undefined {
  const local = localBasicTier();
  if (!local) return undefined;
  return tier === 'basic' || local.allTurns ? local.context : undefined;
}

export const GGUF_PREFIX = 'gguf:';
/** The model id for a GGUF run by the bundled llama-server. */
export const ggufId = (file: string) => `${GGUF_PREFIX}${file}`;
export const ggufFile = (id: string): string | null => (id.toLowerCase().startsWith(GGUF_PREFIX) ? id.slice(GGUF_PREFIX.length) : null);
/** Where llama-server's GGUF downloads come from. */
export const ggufUrl = (g: NonNullable<ModelPick['gguf']>) => `https://huggingface.co/${g.repo}/resolve/main/${g.file}`;

/** The recommendation a pulled tag (or a gguf:<file> id) came from, if any. */
export function pickForTag(tag: string): ModelPick | undefined {
  const file = ggufFile(tag)?.toLowerCase();
  for (const b of BANDS)
    for (const p of [b.regular, b.uncensored]) {
      if (file ? p.gguf?.file.toLowerCase() === file : p.ollama.toLowerCase() === tag.toLowerCase()) return p;
    }
  return undefined;
}

/** How a call reaches the local model: llama-server with a GGUF file, or Ollama. */
export interface LocalCall {
  context: number;
  promptFormat?: ModelPick['promptFormat'];
  engine?: 'llama';
  file?: string;
}

function localCallOf(model: string, context?: number): LocalCall {
  const file = ggufFile(model);
  const pick = pickForTag(model);
  if (file) return { context: context ?? pick?.context ?? 16384, engine: 'llama', file };
  return { context: context ?? pick?.context ?? 8192, promptFormat: pick?.promptFormat };
}

/* --------------------------- the Custom / Local provider -------------------------- */

const OLLAMA_URL = /^https?:\/\/(localhost|127\.0\.0\.1)(:11434)?(\/v1)?\/?$/i;

/**
 * In the PC app, the "Custom / Local LLM" provider pointed at Ollama (the default URL) goes
 * through the Rust side like the local model does: no CORS trouble, and hf.co models get
 * their prompt format. Returns null for any other provider or endpoint.
 */
export function localCallFor(provider: string, model: string, baseUrl?: string): LocalCall | null {
  if (provider !== 'custom' || !isTauri() || !model) return null;
  if (ggufFile(model)) return localCallOf(model, getLocalModelSettings().model === model ? getLocalModelSettings().context : undefined);
  if (baseUrl && !OLLAMA_URL.test(baseUrl.trim())) return null;
  const s = getLocalModelSettings();
  return localCallOf(model, s.model?.toLowerCase() === model.toLowerCase() ? s.context : undefined);
}

/** Display name for an Ollama tag: the recommendation's name, or the tag without the hf.co/ prefix. */
export function localModelLabel(tag: string): string {
  return pickForTag(tag)?.name ?? ggufFile(tag)?.replace(/\.gguf$/i, '') ?? tag.replace(/^hf\.co\//i, '');
}

export interface LlamaInfo {
  available: boolean;
  tag: string;
  models: Array<[string, number]>;
  loaded: string | null;
}

/**
 * The local models ready to use: GGUFs the bundled llama-server can run (as gguf:<file>),
 * then the models already pulled into Ollama, starting Ollama if it is installed but not running.
 */
export async function listOllamaModels(): Promise<string[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  const info = await invoke<LlamaInfo>('llama_info').catch(() => null);
  const ggufs = info?.available ? info.models.map(([file]) => ggufId(file)) : [];
  let s = await invoke<OllamaStatus>('ollama_status').catch(() => ({ running: false, version: null, models: [] }) as OllamaStatus);
  if (!s.running) s = await invoke<OllamaStatus>('ollama_start').catch(() => s);
  return [...ggufs, ...(s.running ? s.models : [])];
}
