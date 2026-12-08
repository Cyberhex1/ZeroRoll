/**
 * Assembles a prompt under a token budget, in four parts:
 *   1. the system prompt and the fixed sheets (character sheet, current state, director
 *      block): never trimmed,
 *   2. the memory list: pinned entries and lore woken by a key in the recent log always
 *      (lorebook.ts), then other unpinned ones by relevance to the recent turns (recall.ts),
 *      the least relevant dropped first; lore whose keys are not in play is left out,
 *   3. the rolling summary of everything before the recent window,
 *   4. recent turns: dropped oldest first, keeping at least the newest two.
 * The meter reports what each part used so the player can see the budget.
 */
import type { ChatMessage } from '../ai/transport';
import type { MemoryState } from './memoryStore';
import { estimateTokens } from './tokens';
import { recallOrder, recallQuery } from './recall';
import { loreWindow, recentScenesBlock, wokenLore } from './lorebook';

export interface BuildInput {
  system: string;
  /** Fixed context blocks, e.g. "CURRENT STATE ..." or the director block. */
  sheets: string[];
  memory: MemoryState;
  /** Oldest first. */
  turns: ChatMessage[];
  /** Total context in tokens. */
  contextTokens: number;
  /** Tokens kept free for the reply. */
  replyReserve: number;
  /** Relevance scores per entry id (embedding recall); lexical relevance otherwise. */
  recallScores?: Record<string, number> | null;
  /** Per-section caps as shares of the budget (item 6). Defaults: SECTION_CAPS. */
  caps?: Partial<SectionCaps>;
}

/**
 * The budget manager's caps (local-model plan, item 6), as shares of the prompt budget.
 * The system prompt, the sheets (the state block), pinned facts and woken lore are never
 * trimmed. Story so far plus the DM sheet, the scene list and the other memories each stop
 * at their cap, so on a small local context the recent log keeps most of the room.
 */
export interface SectionCaps { summary: number; scenes: number; memory: number }
export const SECTION_CAPS: SectionCaps = { summary: 0.25, scenes: 0.08, memory: 0.15 };

/** Keeps the newest sentences of a chronological summary that fit in `tokens`. */
export function trimToTokens(text: string, tokens: number, keep: 'end' | 'start' = 'end'): string {
  if (estimateTokens(text) <= tokens) return text;
  const parts = keep === 'end' ? text.split(/(?<=[.!?])\s+/) : text.split('\n');
  const out: string[] = [];
  for (const part of keep === 'end' ? [...parts].reverse() : parts) {
    if (estimateTokens([...out, part].join(' ')) > tokens) break;
    if (keep === 'end') out.unshift(part);
    else out.push(part);
  }
  return out.join(keep === 'end' ? ' ' : '\n');
}

export interface PromptMeter {
  budget: number;
  used: number;
  parts: { system: number; memory: number; summary: number; turns: number };
  droppedMemories: number;
  droppedTurns: number;
  /** True when even the fixed parts and the newest turns do not fit. */
  over: boolean;
}

export interface BuiltPrompt {
  system: string;
  messages: ChatMessage[];
  meter: PromptMeter;
}

const MIN_TURNS = 2;

export function buildPrompt(input: BuildInput): BuiltPrompt {
  const budget = Math.max(512, input.contextTokens - input.replyReserve);
  const fixed = [input.system, ...input.sheets.filter(Boolean)].join('\n\n');
  const fixedTokens = estimateTokens(fixed);

  const caps = { ...SECTION_CAPS, ...input.caps };
  // The DM sheet keeps its first lines (where the story is, the people); the summary keeps its newest sentences.
  const summaryCap = Math.floor(budget * caps.summary);
  const sheet = input.memory.sheet ? trimToTokens(input.memory.sheet, Math.floor(summaryCap * 0.5), 'start') : '';
  const story = input.memory.summary ? trimToTokens(input.memory.summary, Math.max(0, summaryCap - estimateTokens(sheet) - 24)) : '';
  let scenes = '';
  for (let n = 3; n > 0 && !scenes; n--) {
    const block = recentScenesBlock(input.memory, n);
    if (block && estimateTokens(block) <= budget * caps.scenes) scenes = block;
  }
  const summaryBlock = [
    story ? `STORY SO FAR (summary of earlier turns)\n${story}` : '',
    scenes,
    sheet ? `DM SHEET (your own running notes on this story; keep to them and to the roadmap)\n${sheet}` : ''
  ].filter(Boolean).join('\n\n');
  const summaryTokens = summaryBlock ? estimateTokens(summaryBlock) : 0;

  // Memory: pinned first (always), then unpinned newest first until the budget says stop.
  const woken = new Set(wokenLore(input.memory.entries.filter((e) => !e.pinned), loreWindow(input.turns)).map((e) => e.id));
  const pinned = input.memory.entries.filter((e) => e.pinned || woken.has(e.id));
  const unpinned = recallOrder(input.memory.entries.filter((e) => !e.pinned && !e.keys?.length), recallQuery(input.turns), input.recallScores);
  const memLine = (t: string) => `- ${t}`;
  const memTokens = (lines: string[]) => (lines.length ? estimateTokens(`MEMORY (facts that stay true)\n${lines.join('\n')}`) : 0);

  // Turns: newest backwards.
  const turns = [...input.turns];
  const turnTokens = turns.map((t) => estimateTokens(t.content) + 4);

  const keptTurns: number[] = [];
  let used = fixedTokens + summaryTokens + memTokens(pinned.map((e) => memLine(e.text)));
  // The newest turns are needed to answer at all.
  for (let i = turns.length - 1; i >= 0 && keptTurns.length < MIN_TURNS; i--) {
    keptTurns.unshift(i);
    used += turnTokens[i];
  }
  // Then unpinned memories (most relevant first), then older turns, while they fit.
  const keptUnpinned: typeof unpinned = [];
  const memoryCap = Math.floor(budget * caps.memory);
  let memoryUsed = 0;
  for (const e of unpinned) {
    const cost = estimateTokens(memLine(e.text)) + 1;
    if (used + cost > budget || memoryUsed + cost > memoryCap) continue;
    memoryUsed += cost;
    keptUnpinned.push(e);
    used += cost;
  }
  for (let i = turns.length - 1 - keptTurns.length; i >= 0; i--) {
    if (used + turnTokens[i] > budget) break;
    keptTurns.unshift(i);
    used += turnTokens[i];
  }

  const memoryLines = [...pinned, ...keptUnpinned.sort((a, b) => a.createdTurn - b.createdTurn)].map((e) => memLine(e.text));
  const memoryBlock = memoryLines.length ? `MEMORY (facts that stay true)\n${memoryLines.join('\n')}` : '';
  const system = [fixed, memoryBlock, summaryBlock].filter(Boolean).join('\n\n');
  const messages = keptTurns.map((i) => turns[i]);

  const parts = {
    system: fixedTokens,
    memory: memTokens(memoryLines),
    summary: summaryTokens,
    turns: keptTurns.reduce((n, i) => n + turnTokens[i], 0)
  };
  const total = parts.system + parts.memory + parts.summary + parts.turns;
  return {
    system,
    messages,
    meter: {
      budget,
      used: total,
      parts,
      droppedMemories: unpinned.length - keptUnpinned.length,
      droppedTurns: turns.length - keptTurns.length,
      over: total > budget
    }
  };
}
