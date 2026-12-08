import { describe, expect, it } from 'vitest';
import { narrationSampling, presetFor } from '../samplers';

describe('sampler presets', () => {
  it('matches model families by tag', () => {
    expect(presetFor('hf.co/unsloth/gemma-4-12b-it-qat-GGUF:Q4_0').family).toBe('Gemma');
    expect(presetFor('hf.co/mradermacher/MN-12B-Mag-Mell-R1-GGUF:Q4_K_M').family).toBe('Mag-Mell');
    expect(presetFor('hf.co/TheDrummer/Rocinante-12B-v1.1-GGUF:Q4_K_M').family).toBe('Mistral Nemo tune');
    expect(presetFor('llama3.1:8b').family).toBe('default');
  });
  it('uses the maker\'s setting on Balanced and moves it for Steady and Wild', () => {
    expect(narrationSampling('gemma4:12b', true, 'balanced')).toEqual({ temperature: 1, sampler: { top_p: 0.95, top_k: 64, min_p: 0 } });
    expect(narrationSampling('gemma4:12b', true, 'steady')).toMatchObject({ temperature: 0.75, sampler: { min_p: 0.1 } });
    expect(narrationSampling('mag-mell', true, 'wild').temperature).toBe(1.44);
    expect(narrationSampling('mag-mell', true, 'balanced').sampler?.repeat_penalty).toBe(1);
  });
  it('gives cloud models a temperature only', () => {
    expect(narrationSampling('gemini-3.5-flash', false, 'steady')).toEqual({ temperature: 0.7 });
    expect(narrationSampling('gemini-3.5-flash', false, 'balanced')).toEqual({ temperature: 0.9 });
  });
});
