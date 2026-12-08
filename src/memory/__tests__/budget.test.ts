import { describe, expect, it } from 'vitest';
import { addEntry, emptyMemory, togglePin } from '../memoryStore';
import { buildPrompt, trimToTokens } from '../promptBuilder';
import { estimateTokens } from '../tokens';
import type { ChatMessage } from '../../ai/transport';

const turns: ChatMessage[] = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Turn ${i}. ${'word '.repeat(80)}` }));

describe('budget manager', () => {
  it('keeps the newest sentences of the story so far', () => {
    const text = Array.from({ length: 50 }, (_, i) => `Sentence ${i} happened here.`).join(' ');
    const cut = trimToTokens(text, 40);
    expect(estimateTokens(cut)).toBeLessThanOrEqual(40);
    expect(cut.endsWith('Sentence 49 happened here.')).toBe(true);
    const sheet = Array.from({ length: 30 }, (_, i) => `LINE ${i}: someone wants something here`).join('\n');
    const top = trimToTokens(sheet, 30, 'start');
    expect(top.startsWith('LINE 0:')).toBe(true);
    expect(estimateTokens(top)).toBeLessThanOrEqual(30);
  });

  it('caps the summary and unpinned memories, never the state block or pinned facts', () => {
    let m = { ...emptyMemory(), summary: Array.from({ length: 400 }, (_, i) => `Event ${i} took place.`).join(' '), summarizedThrough: 0 };
    for (let i = 0; i < 120; i++) m = addEntry(m, `Fact number ${i} about the village and its odd customs.`, i, 'auto');
    m = togglePin(m, m.entries[0].id);
    const state = `CURRENT STATE\n${'HP: 10/10 '.repeat(40)}`;
    const b = buildPrompt({ system: 'S', sheets: [state], memory: m, turns, contextTokens: 8000, replyReserve: 1000 });
    const budget = 7000;
    expect(b.system).toContain(state);
    expect(b.system).toContain('Fact number 0 about');
    expect(b.meter.parts.summary).toBeLessThanOrEqual(budget * 0.25 + 30);
    expect(b.meter.parts.memory).toBeLessThanOrEqual(budget * 0.15 + 40);
    expect(b.meter.droppedMemories).toBeGreaterThan(0);
    expect(b.system).toContain('Event 399 took place.');
    // The recent log gets what is left: more than half the budget here.
    expect(b.meter.parts.turns).toBeGreaterThan(budget * 0.4);
  });
});
