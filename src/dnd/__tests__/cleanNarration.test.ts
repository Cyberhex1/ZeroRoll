import { describe, expect, it } from 'vitest';
import { cleanNarration, dropEcho, dropStrayScript } from '../cleanNarration';

describe('narration cleanup', () => {
  it('drops a paragraph repeated from the last reply', () => {
    const prev = 'The kobold scraping the brass fitting freezes instantly. Its head snaps toward your direction, its yellow eyes widening in the moonlight. The air feels heavy.';
    const next = 'The kobold scraping the brass fitting freezes instantly. Its head snaps toward your direction, its yellow eyes widening in the moonlight. As you lunge forward, your quarterstaff whistles through the air, but the first kobold twists its wiry body just in time.';
    expect(dropEcho(next, prev)).toBe('As you lunge forward, your quarterstaff whistles through the air, but the first kobold twists its wiry body just in time.');
  });

  it('keeps short repeats and never empties a reply', () => {
    expect(dropEcho('You wait. The rain keeps falling on the roof of the old mill while the goblins whisper below.', 'You wait.')).toMatch(/^You wait\./);
    const same = 'The goblins circle you slowly, their blades low and their eyes bright in the dark.';
    expect(dropEcho(same, same)).toBe(same);
  });

  it('removes stray CJK characters from English text only', () => {
    expect(dropStrayScript('Your dagger finds its mark with a sharp刺. He grunts.')).toBe('Your dagger finds its mark with a sharp. He grunts.');
    expect(dropStrayScript('猫が好きです。')).toBe('猫が好きです。');
    expect(cleanNarration('Plain text stays.', undefined)).toBe('Plain text stays.');
  });
});
