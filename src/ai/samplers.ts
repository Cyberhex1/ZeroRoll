/**
 * Per-model sampler presets and the "Narration style" setting (local-model plan, item 9).
 *
 * Sources for the local presets (checked 2026-12-08):
 *   - Gemma 4: Google's defaults, temperature 1.0, top_p 0.95, top_k 64 (unsloth.ai/docs/models/gemma-4).
 *   - Mag-Mell 12B: the author tested temperature 1.25 with min_p 0.2, and advises against
 *     penalty samplers (huggingface.co/inflatebot/MN-12B-Mag-Mell-R1).
 *   - Other Mistral Nemo role-play tunes (Rocinante...): temperature 1.0, min_p 0.1, a common
 *     community setting, not an author's recommendation.
 * Cloud models only take a temperature.
 */
export type NarrationStyle = 'steady' | 'balanced' | 'wild';
export const NARRATION_STYLES: Array<{ id: NarrationStyle; label: string; hint: string }> = [
  { id: 'steady', label: 'Steady', hint: 'Fewer surprises. Keeps to the facts and the plan.' },
  { id: 'balanced', label: 'Balanced', hint: 'The model maker\'s own setting.' },
  { id: 'wild', label: 'Wild', hint: 'More surprising words and turns. Small models may drift.' }
];

const KEY = 'zeroroll_narration_style';
const listeners = new Set<() => void>();

export function getNarrationStyle(): NarrationStyle {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'steady' || v === 'wild' ? v : 'balanced';
  } catch {
    return 'balanced';
  }
}

export function setNarrationStyle(style: NarrationStyle): void {
  try {
    localStorage.setItem(KEY, style);
  } catch {
    /* private mode: the setting lasts this session only */
  }
  listeners.forEach((l) => l());
}

export function subscribeNarrationStyle(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Sampler options for a local model, sent to the PC app's model server. */
export interface Sampler {
  top_p?: number;
  top_k?: number;
  min_p?: number;
  /** 1 turns Ollama's repeat penalty off (Mag-Mell's author advises against penalty samplers). */
  repeat_penalty?: number;
}

interface Preset { family: string; match: RegExp; temperature: number; sampler: Sampler }

const PRESETS: Preset[] = [
  { family: 'Gemma', match: /gemma/i, temperature: 1.0, sampler: { top_p: 0.95, top_k: 64, min_p: 0 } },
  { family: 'Mag-Mell', match: /mag[-_ ]?mell/i, temperature: 1.25, sampler: { min_p: 0.2, top_p: 1, top_k: 0, repeat_penalty: 1 } },
  { family: 'Mistral Nemo tune', match: /rocinante|nemo|mistral|unslopnemo|magnum/i, temperature: 1.0, sampler: { min_p: 0.1, top_p: 1, top_k: 0 } }
];
const DEFAULT_LOCAL: Preset = { family: 'default', match: /./, temperature: 0.8, sampler: { top_p: 0.95, min_p: 0.05 } };

export function presetFor(model: string): Preset {
  return PRESETS.find((p) => p.match.test(model)) ?? DEFAULT_LOCAL;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The narration call's settings. Steady lowers the temperature by a quarter and tightens
 * min_p; Wild raises the temperature by 15% (at most 1.5). Balanced is the preset itself.
 */
export function narrationSampling(model: string, local: boolean, style: NarrationStyle = getNarrationStyle()): { temperature: number; sampler?: Sampler } {
  if (!local) return { temperature: style === 'steady' ? 0.7 : style === 'wild' ? 1.1 : 0.9 };
  const p = presetFor(model);
  if (style === 'balanced') return { temperature: p.temperature, sampler: { ...p.sampler } };
  if (style === 'steady') return { temperature: round(p.temperature * 0.75), sampler: { ...p.sampler, min_p: round(Math.max(p.sampler.min_p ?? 0, 0.05) + 0.05) } };
  return { temperature: round(Math.min(1.5, p.temperature * 1.15)), sampler: { ...p.sampler } };
}
