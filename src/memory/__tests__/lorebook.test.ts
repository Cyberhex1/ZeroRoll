import { describe, expect, it } from 'vitest';
import { acceptPending, addEntry, emptyMemory, propose, samePlace, scenesIn, setKeys, setSceneSummaries, startScene } from '../memoryStore';
import { loreHit, recentScenesBlock } from '../lorebook';
import { buildPrompt } from '../promptBuilder';
import { parseSummary, summarize } from '../summarizer';
import type { ChatMessage } from '../../ai/transport';

const msg = (i: number, text = `Turn ${i}.`): ChatMessage => ({ role: i % 2 ? 'assistant' : 'user', content: text });

describe('lorebook', () => {
  it('matches whole names, plurals and possessives, not parts of words', () => {
    expect(loreHit({ keys: ['Mara'] }, 'You find Mara by the well.')).toBe(true);
    expect(loreHit({ keys: ['Mara'] }, "Mara's apron is torn.")).toBe(true);
    expect(loreHit({ keys: ['goblin'] }, 'Three goblins wait.')).toBe(true);
    expect(loreHit({ keys: ['Mara'] }, 'The marauders ride.')).toBe(false);
    expect(loreHit({ keys: ["miller's daughter"] }, "The miller's daughter waves.")).toBe(true);
    expect(loreHit({}, 'Mara')).toBe(false);
  });

  it('sends lore only while its names are in play, and never trims it then', () => {
    let m = addEntry(emptyMemory(), 'Mara is the miller\'s daughter; she hides a key.', 1, 'auto');
    m = setKeys(m, m.entries[0].id, ['Mara']);
    m = addEntry(m, 'Plain fact about the weather.', 1, 'auto');
    const off = buildPrompt({ system: 'S', sheets: [], memory: m, turns: [msg(0, 'I walk north.'), msg(1, 'Rain falls.')], contextTokens: 4000, replyReserve: 500 });
    expect(off.system).not.toContain('Mara is');
    expect(off.system).toContain('weather');
    const on = buildPrompt({ system: 'S', sheets: [], memory: m, turns: [msg(0, 'I knock on Mara\'s door.'), msg(1, 'It opens.')], contextTokens: 4000, replyReserve: 500 });
    expect(on.system).toContain('Mara is the miller');
  });

  it('keeps keys through propose and accept', () => {
    let m = propose(emptyMemory(), [{ text: 'Brother Tam runs the chapel.', keys: ['Tam', 'Brother Tam', 'x', 'Tam'] }, 'A plain fact.'], 3);
    expect(m.pending[0].keys).toEqual(['Tam', 'Brother Tam']);
    expect(m.pending[1].keys).toBeUndefined();
    m = acceptPending(m, m.pending[0].id);
    expect(m.entries[0]).toMatchObject({ text: 'Brother Tam runs the chapel.', keys: ['Tam', 'Brother Tam'] });
  });
});

describe('scenes', () => {
  it('starts a scene on a new place, with the first place as scene one', () => {
    let m = startScene(emptyMemory(), 5, 'The Cellar', 'The Old Mill');
    expect(m.scenes).toEqual([{ start: 0, title: 'The Old Mill' }, { start: 5, title: 'The Cellar' }]);
    m = startScene(m, 7, 'the cellar');
    expect(m.scenes).toHaveLength(2);
    expect(scenesIn(m, 2, 10).map((s) => [s.title, s.continuing])).toEqual([['The Old Mill', true], ['The Cellar', false]]);
  });

  it('shows finished scenes above the recent log', () => {
    let m = startScene(emptyMemory(), 4, 'Cellar', 'Mill');
    m = startScene(m, 30, 'Warren');
    m = setSceneSummaries(m, [{ index: 0, summary: 'Rook met Mara.' }, { index: 1, summary: 'Goblins fled.' }]);
    expect(recentScenesBlock({ ...m, summarizedThrough: 10 })).toBe('RECENT SCENES (oldest first)\n- Mill: Rook met Mara.\n- Cellar: Goblins fled.');
    expect(recentScenesBlock({ ...m, summarizedThrough: 2 })).toBe('RECENT SCENES (oldest first)\n- Mill: Rook met Mara.');
  });

  it('marks scenes for the memory worker and stores what it writes', async () => {
    const turns = Array.from({ length: 30 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: `t${i}` }));
    const memory = startScene(emptyMemory(), 9, 'The Cellar', 'The Old Mill');
    let seen = '';
    const complete = async (messages: ChatMessage[]) => {
      seen = messages[0].content;
      return { text: '{"summary":"S.","facts":[{"text":"Mara owes Rook","keys":["Mara"]}],"scenes":[{"n":1,"summary":"At the mill."},{"n":2,"summary":"In the cellar."}]}' } as never;
    };
    const r = await summarize(memory, turns, complete);
    expect(seen).toContain('--- SCENE 1: The Old Mill ---\nPLAYER: t0');
    expect(seen).toContain('--- SCENE 2: The Cellar ---\nNARRATOR: t9');
    expect(r.memory.scenes?.map((s) => s.summary)).toEqual(['At the mill.', 'In the cellar.']);
    expect(r.memory.pending[0].keys).toEqual(['Mara']);
  });

  it('still reads old-style replies', () => {
    expect(parseSummary('{"summary":"x happened","facts":["A fact here"]}')).toEqual({ summary: 'x happened', facts: ['A fact here'] });
  });

  it('does not start a scene when the place is only reworded', () => {
    expect(samePlace('The ruined observatory', 'The ruined observatory, night')).toBe(true);
    expect(samePlace('The Iron District, Quarter of Cinder', 'The Quarter of Cinder, Iron District')).toBe(true);
    expect(samePlace('The Old Mill', 'The Old Mill (Cellar)')).toBe(true);
    expect(samePlace('The Iron District', 'The Coal Depot, Quarter of Cinder')).toBe(false);
    let m = startScene(emptyMemory(), 3, 'The ruined observatory, night', 'The ruined observatory');
    expect(m.scenes ?? []).toEqual([]);
    m = startScene(m, 4, 'The Iron District', 'The night market of Varn');
    m = startScene(m, 6, 'The Quarter of Cinder, Iron District');
    m = startScene(m, 8, 'Chapter 2: The Iron District');
    expect(m.scenes!.map((sc) => sc.title)).toEqual(['The night market of Varn', 'The Iron District', 'Chapter 2: The Iron District']);
  });
});
