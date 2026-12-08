import { describe, expect, it } from 'vitest';
import { BANDS, bandFor, contextForPick, ggufFile, ggufId, ggufUrl, localModelLabel, pickForTag } from '../localModel';
import { narrationSampling } from '../../ai/samplers';

describe('bundled llama-server picks', () => {
  const gemma = bandFor({ usable_vram_gb: 12, backend: 'cuda' }).regular;

  it('a 12 GB card gets Gemma 4 12B QAT from Google\'s own repo', () => {
    expect(gemma.gguf).toEqual({ repo: 'google/gemma-4-12B-it-qat-q4_0-gguf', file: 'gemma-4-12b-it-qat-q4_0.gguf', bytes: 6975879296 });
    expect(ggufUrl(gemma.gguf!)).toBe('https://huggingface.co/google/gemma-4-12B-it-qat-q4_0-gguf/resolve/main/gemma-4-12b-it-qat-q4_0.gguf');
    expect(gemma.why).toMatch(/RTX 3060/);
  });

  it('round-trips gguf ids and finds the pick behind one', () => {
    const id = ggufId('gemma-4-12b-it-qat-q4_0.gguf');
    expect(ggufFile(id)).toBe('gemma-4-12b-it-qat-q4_0.gguf');
    expect(ggufFile('gemma3:12b')).toBeNull();
    expect(pickForTag(id)?.name).toBe('Gemma 4 12B (QAT)');
    expect(localModelLabel('gguf:my-own-model.Q4.gguf')).toBe('my-own-model.Q4');
  });

  it('sizes the context from VRAM minus 1.5 GB', () => {
    expect(contextForPick(gemma, { usable_vram_gb: 12, backend: 'cuda' })).toBe(16384);
    expect(contextForPick(gemma, { usable_vram_gb: 9, backend: 'cuda' })).toBe(8192);
    expect(contextForPick(gemma, { usable_vram_gb: 12, backend: 'cpu' })).toBe(8192);
  });

  it('gets the Gemma sampler preset', () => {
    expect(narrationSampling(ggufId(gemma.gguf!.file), true, 'balanced').sampler?.top_k).toBe(64);
  });

  it('leaves every band a pick', () => {
    for (const b of BANDS) expect(b.regular.name).toBeTruthy();
  });
});

import { stripTemplateTokens } from '../../ai/transport';
describe('leftover template tokens', () => {
  it('removes chat markers and keeps the story', () => {
    expect(stripTemplateTokens('The mill creaks.<end_of_turn>')).toBe('The mill creaks.');
    expect(stripTemplateTokens('<|im_start|>assistant\nYou wake.<|im_end|>')).toBe('You wake.');
    expect(stripTemplateTokens('[INST] x [/INST]Hi</s>')).toBe(' x Hi');
    expect(stripTemplateTokens('A <b>bold</b> move.')).toBe('A <b>bold</b> move.');
  });
});
