/**
 * PC app only: picking a local model and remembering which one the basic tier uses.
 * The model runs in Ollama (installed by the player); the Rust side (src-tauri/src/ollama.rs)
 * checks Ollama, pulls models through it and forwards chats to it.
 */
import recommendations from './recommendations.json';
import { isTauri } from '../lib/platform';
import { phoneLinkModel } from './phoneClient';

export interface ModelPick {
  name: string;
  /** Ollama tag, e.g. "gemma3:12b" or "hf.co/<repo>:<quant>". */
  ollama: string;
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

/** Extra picks on top of a band's two, for cards with at least `minVramGb`. */
export interface ExtraPick extends ModelPick {
  minVramGb: number;
  /** Offered only with Mature content on. */
  mature?: boolean;
}

export const BANDS: Band[] = (recommendations as { bands: Band[] }).bands;
export const EXTRAS: ExtraPick[] = (recommendations as unknown as { extras?: ExtraPick[] }).extras ?? [];

/** The largest band the machine fits; on CPU only, the CPU band. */
export function bandFor(info: Pick<SystemInfo, 'usable_vram_gb' | 'backend'>): Band {
  if (info.backend === 'cpu') return BANDS[0];
  let best = BANDS[0];
  for (const b of BANDS) if (info.usable_vram_gb >= b.minVramGb) best = b;
  return best;
}

/** Uncensored picks are offered only when the player has Mature content turned on. */
export function picksFor(band: Band, mature: boolean): ModelPick[] {
  const extras = EXTRAS.filter((e) => band.minVramGb >= e.minVramGb && (mature || !e.mature));
  return [...(mature ? [band.regular, band.uncensored] : [band.regular]), ...extras];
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

/** Embedding models (nomic-embed-text, bge-m3, ...) cannot chat, so a saved one is ignored. */
export function isChatModelTag(tag: string): boolean {
  return !/embed|(^|\/)bge/i.test(tag);
}

/** The local model for the router's basic tier, or null when it should not be used. */
export function localBasicTier(): { model: string; context: number; promptFormat?: ModelPick['promptFormat']; allTurns: boolean } | null {
  if (!isTauri()) {
    // A phone paired with the PC app: the PC's model answers every turn (the PC picks its prompt format).
    const pc = phoneLinkModel();
    return pc ? { model: pc.model, context: pc.context, allTurns: true } : null;
  }
  const s = getLocalModelSettings();
  if (!s.enabled || !s.model || !isChatModelTag(s.model)) return null;
  return { model: s.model, context: s.context ?? 8192, promptFormat: pickForTag(s.model)?.promptFormat, allTurns: s.allTurns === true };
}

/** The local model's context when it answers this tier first, so prompts fit it. */
export function localContextFor(tier: 'basic' | 'good' | 'best'): number | undefined {
  const local = localBasicTier();
  if (!local) return undefined;
  return tier === 'basic' || local.allTurns ? local.context : undefined;
}

/** The recommendation a pulled tag came from, if any. */
export function pickForTag(tag: string): ModelPick | undefined {
  for (const b of BANDS) for (const p of [b.regular, b.uncensored]) if (p.ollama.toLowerCase() === tag.toLowerCase()) return p;
  return EXTRAS.find((p) => p.ollama.toLowerCase() === tag.toLowerCase());
}

/* --------------------------- the Custom / Local provider -------------------------- */

const OLLAMA_URL = /^https?:\/\/(localhost|127\.0\.0\.1)(:11434)?(\/v1)?\/?$/i;

/**
 * In the PC app, the "Custom / Local LLM" provider pointed at Ollama (the default URL) goes
 * through the Rust side like the local model does: no CORS trouble, and hf.co models get
 * their prompt format. Returns null for any other provider or endpoint.
 */
export function localCallFor(provider: string, model: string, baseUrl?: string): { context: number; promptFormat?: ModelPick['promptFormat'] } | null {
  if (provider !== 'custom' || !isTauri() || !model || !isChatModelTag(model)) return null;
  if (baseUrl && !OLLAMA_URL.test(baseUrl.trim())) return null;
  const pick = pickForTag(model);
  const s = getLocalModelSettings();
  const context = pick?.context ?? (s.model?.toLowerCase() === model.toLowerCase() ? s.context : undefined) ?? 8192;
  return { context, promptFormat: pick?.promptFormat };
}

/** Display name for an Ollama tag: the recommendation's name, or the tag without the hf.co/ prefix. */
export function localModelLabel(tag: string): string {
  return pickForTag(tag)?.name ?? tag.replace(/^hf\.co\//i, '');
}

/** The models already pulled into Ollama, starting Ollama if it is installed but not running. */
export async function listOllamaModels(): Promise<string[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  let s = await invoke<OllamaStatus>('ollama_status');
  if (!s.running) s = await invoke<OllamaStatus>('ollama_start').catch(() => s);
  return s.running ? s.models.filter(isChatModelTag) : [];
}
