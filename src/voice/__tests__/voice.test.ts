import { describe, expect, it, beforeEach } from 'vitest';
import { speakableText } from '../text';
import { DEFAULT_VOICE, VOICES, getVoice, getVoiceMode, getVoiceSpeed, phononVoiceUrl, setVoice, setVoiceMode, setVoiceSpeed } from '../voices';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as any).localStorage = new MemoryStorage();
});

describe('speakableText', () => {
  it('drops markdown marks but keeps the words', () => {
    expect(speakableText('**Mira** draws her _blade_. [Run](http://x.y) or `wait`?')).toBe('Mira draws her blade. Run or wait?');
  });
  it('turns headings and list items into sentences', () => {
    expect(speakableText('## The Gate\n- Push it open\n- Knock twice')).toBe('The Gate. Push it open. Knock twice.');
  });
  it('removes emoji, code blocks and control tags', () => {
    expect(speakableText('🔥 The fire roars. [LOCATION: Old Mill]\n```json\n{"a":1}\n```\nYou step back.')).toBe('The fire roars. You step back.');
  });
  it('keeps apostrophes inside words and snake-free text intact', () => {
    expect(speakableText("Don't touch the hero's map.")).toBe("Don't touch the hero's map.");
  });
  it('returns empty for empty input', () => {
    expect(speakableText('')).toBe('');
  });
});

describe('voice settings', () => {
  it('is off by default with Kokoro Heart as the narrator', () => {
    expect(getVoiceMode()).toBe('off');
    expect(getVoice().id).toBe(DEFAULT_VOICE);
    expect(DEFAULT_VOICE).toBe('kokoro:af_heart');
  });
  it('remembers mode, voice and a clamped speed', () => {
    setVoiceMode('auto');
    setVoice('phonon:Master Aldric');
    setVoiceSpeed(3);
    expect(getVoiceMode()).toBe('auto');
    expect(getVoice().label).toBe('Master Aldric');
    expect(getVoiceSpeed()).toBe(1.4);
  });
  it('ignores an unknown voice', () => {
    setVoice('kokoro:nobody');
    expect(getVoice().id).toBe(DEFAULT_VOICE);
  });
  it('lists the 12 browser voices from the voice list, each Phonon voice with its file', () => {
    expect(VOICES).toHaveLength(12);
    for (const v of VOICES.filter((x) => x.engine === 'phonon')) {
      expect(phononVoiceUrl(v)).toMatch(/^https:\/\/huggingface\.co\/gradium\/phonon-voices\/resolve\/main\/voices\/\w{16}\.safetensors$/);
    }
  });
});

import { speechPieces } from '../text';
describe('speechPieces', () => {
  it('keeps short sentences whole', () => {
    expect(speechPieces('You wake. The door is open! Who is there?')).toEqual(['You wake.', 'The door is open!', 'Who is there?']);
  });
  it('cuts a long first sentence at its first comma', () => {
    expect(speechPieces('The lantern flickers in the cold wind, and somewhere below the old mill something waits for you. Run.')).toEqual([
      'The lantern flickers in the cold wind,',
      'and somewhere below the old mill something waits for you.',
      'Run.'
    ]);
  });
  it('leaves a long first sentence without commas whole', () => {
    const s = 'The lantern flickers as the heavy door creaks open onto the stairs.';
    expect(speechPieces(s)).toEqual([s]);
  });
  it('keeps the words of the whole text', () => {
    const t = 'One, two, three, four, five, six, seven, eight, nine, ten, eleven. Done.';
    expect(speechPieces(t).join(' ')).toBe(t);
  });
});
