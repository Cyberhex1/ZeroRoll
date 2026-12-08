/**
 * Keyword lorebook and scene summaries (local-model plan, item 5). Code only: no AI call.
 *
 * A memory entry with keys is lore: it goes into the prompt on the turns where one of its
 * keys was mentioned recently, and is left out otherwise, so a small model's context holds
 * the details for who and what is in play now. Scenes give a middle layer between the
 * short recent log and the long STORY SO FAR.
 */
import type { MemoryEntry, MemoryState } from './memoryStore';

/** How many recent messages a key may appear in to wake its entry. */
export const LORE_LOOKBACK = 4;
/** How many finished scenes are shown above the recent log. */
export const RECENT_SCENES = 3;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when one of the entry's keys appears as a whole word (plural and possessive allowed) in `text`. */
export function loreHit(entry: Pick<MemoryEntry, 'keys'>, text: string): boolean {
  if (!entry.keys?.length || !text) return false;
  return entry.keys.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(k)}(s|es|'s|’s)?($|[^\\p{L}\\p{N}])`, 'iu').test(text));
}

/** The text keys are matched against: the newest messages. */
export function loreWindow(turns: { content: string }[], last = LORE_LOOKBACK): string {
  return turns.slice(-last).map((t) => t.content).join('\n');
}

/** Lore entries woken by the recent text, oldest first. */
export function wokenLore(entries: MemoryEntry[], text: string): MemoryEntry[] {
  return entries.filter((e) => e.keys?.length && loreHit(e, text));
}

/** Finished scenes already out of the recent window (start before `through`), newest last. */
export function recentScenesBlock(memory: Pick<MemoryState, 'scenes' | 'summarizedThrough'>, count = RECENT_SCENES): string {
  const done = (memory.scenes ?? []).filter((s) => s.summary && s.start < memory.summarizedThrough).slice(-count);
  if (!done.length) return '';
  return `RECENT SCENES (oldest first)\n${done.map((s) => `- ${s.title}: ${s.summary}`).join('\n')}`;
}
