/**
 * The memory list for one story or campaign: facts the model must not forget, a rolling
 * summary of what has scrolled out of the recent window, and facts the summarizer
 * proposed that the player has not accepted yet. Pure functions over a plain object so it
 * saves with the rest of the game.
 */
export interface MemoryEntry {
  id: string;
  text: string;
  pinned: boolean;
  source: 'manual' | 'auto' | 'beat' | 'state';
  /** Turn number when the entry was made. */
  createdTurn: number;
  /**
   * Lorebook keywords (local-model plan, item 5). An entry with keys is sent only on turns
   * where one of them appears in the recent log, and then it is never trimmed. Entries
   * without keys are ranked by relevance as before.
   */
  keys?: string[];
}

/** A scene: it starts where the location or chapter changed, at a message index of the story log. */
export interface Scene {
  start: number;
  title: string;
  /** Two or three sentences, written by the memory worker once the scene leaves the recent window. */
  summary?: string;
}

/** A fact the summarizer proposes, with lorebook keys when it is about a named person, place or thing. */
export type ProposedFact = string | { text: string; keys?: string[] };

export interface MemoryState {
  entries: MemoryEntry[];
  /** Proposed by the summarizer; shown with Accept and Dismiss. */
  pending: MemoryEntry[];
  /** 300 to 600 words covering everything before the recent window. */
  summary: string;
  /** How many turns the summary covers. */
  summarizedThrough: number;
  /**
   * The DM sheet (2026-11-26): the game master's running notes, rewritten with each summary:
   * where the story stands against its roadmap, the people met and how they stand, open
   * threads and promises, and what has been revealed. Sent with every turn. Older saves have none.
   */
  sheet?: string;
  /** Scenes in order. Older saves have none. */
  scenes?: Scene[];
}

export const MERGE_THRESHOLD = 60;

let seq = 0;
const newId = () => `mem-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function emptyMemory(): MemoryState {
  return { entries: [], pending: [], summary: '', summarizedThrough: 0 };
}

const clean = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 400);
const same = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();

export function addEntry(m: MemoryState, text: string, turn: number, source: MemoryEntry['source'] = 'manual', pinned = false): MemoryState {
  const t = clean(text);
  if (!t || m.entries.some((e) => same(e.text, t))) return m;
  return { ...m, entries: [...m.entries, { id: newId(), text: t, pinned, source, createdTurn: turn }] };
}

export function editEntry(m: MemoryState, id: string, text: string): MemoryState {
  const t = clean(text);
  if (!t) return deleteEntry(m, id);
  return { ...m, entries: m.entries.map((e) => (e.id === id ? { ...e, text: t } : e)) };
}

export function deleteEntry(m: MemoryState, id: string): MemoryState {
  return { ...m, entries: m.entries.filter((e) => e.id !== id), pending: m.pending.filter((e) => e.id !== id) };
}

export function togglePin(m: MemoryState, id: string): MemoryState {
  return { ...m, entries: m.entries.map((e) => (e.id === id ? { ...e, pinned: !e.pinned } : e)) };
}

/** Lorebook keys: short names, no duplicates, at most 4. */
export function cleanKeys(keys: unknown): string[] | undefined {
  if (!Array.isArray(keys)) return undefined;
  const out = keys
    .filter((k): k is string => typeof k === 'string')
    .map((k) => k.replace(/\s+/g, ' ').trim().slice(0, 40))
    .filter((k) => k.length >= 3);
  const unique = out.filter((k, i) => out.findIndex((o) => o.toLowerCase() === k.toLowerCase()) === i).slice(0, 4);
  return unique.length ? unique : undefined;
}

export function propose(m: MemoryState, facts: ProposedFact[], turn: number): MemoryState {
  const fresh = facts
    .map((f) => (typeof f === 'string' ? { text: clean(f) } : { text: clean(f.text ?? ''), keys: cleanKeys(f.keys) }))
    .filter((f) => f.text && !m.entries.some((e) => same(e.text, f.text)) && !m.pending.some((p) => same(p.text, f.text)));
  const unique = fresh.filter((f, i) => fresh.findIndex((g) => same(g.text, f.text)) === i);
  return {
    ...m,
    pending: [...m.pending, ...unique.map((f) => ({ id: newId(), text: f.text, pinned: false, source: 'auto' as const, createdTurn: turn, ...(f.keys ? { keys: f.keys } : {}) }))]
  };
}

export function acceptPending(m: MemoryState, id: string): MemoryState {
  const p = m.pending.find((e) => e.id === id);
  if (!p) return m;
  const next = addEntry({ ...m, pending: m.pending.filter((e) => e.id !== id) }, p.text, p.createdTurn, 'auto');
  return p.keys ? setKeys(next, next.entries[next.entries.length - 1]?.id ?? '', p.keys) : next;
}

export function setKeys(m: MemoryState, id: string, keys: string[] | undefined): MemoryState {
  const k = cleanKeys(keys);
  return { ...m, entries: m.entries.map((e) => (e.id === id ? { ...e, keys: k } : e)) };
}

/** Starts a new scene at message index `start`, unless the current one already has that title. */
const PLACE_NOISE = new Set(['the', 'a', 'an', 'of', 'in', 'at', 'near', 'by', 'to', 'and', 'inside', 'interior', 'outside', 'exit', 'entrance', 'night', 'day', 'dawn', 'dusk', 'morning', 'evening', 'afternoon', 'midnight', 'noon']);
const placeWords = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter((w) => w && !PLACE_NOISE.has(w)));

/**
 * The same place told another way: "The ruined observatory, night", "Iron District, Quarter of
 * Cinder" / "Quarter of Cinder, Iron District", or a part of it ("The Old Mill (Cellar)").
 * Small models rename the location almost every reply; only a real move starts a scene.
 */
export function samePlace(a: string, b: string): boolean {
  const x = placeWords(a);
  const y = placeWords(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return [...small].every((w) => big.has(w));
}

export function startScene(m: MemoryState, start: number, title: string, previousTitle?: string): MemoryState {
  const t = clean(title).slice(0, 80);
  if (!t) return m;
  let scenes = m.scenes ?? [];
  const last = scenes[scenes.length - 1];
  const chapter = /^chapter \d+:/i.test(t);
  if (last && (last.title.toLowerCase() === t.toLowerCase() || last.start >= start || (!chapter && samePlace(last.title.replace(/^chapter \d+:\s*/i, ''), t)))) return m;
  if (!last && !chapter && previousTitle && samePlace(previousTitle, t)) return m;
  // The story's first scene is the place it began.
  if (!scenes.length && start > 0 && previousTitle?.trim()) scenes = [{ start: 0, title: clean(previousTitle).slice(0, 80) }];
  return { ...m, scenes: [...scenes, { start, title: t }] };
}

/** Scenes that touch messages [from, to), with the index each one starts at inside that range. */
export function scenesIn(m: MemoryState, from: number, to: number): Array<Scene & { index: number; continuing: boolean }> {
  const scenes = m.scenes ?? [];
  return scenes
    .map((sc, index) => ({ ...sc, index, end: scenes[index + 1]?.start ?? Infinity }))
    .filter((sc) => sc.start < to && sc.end > from)
    .map(({ end: _end, ...sc }) => ({ ...sc, continuing: sc.start < from }));
}

/** Stores the worker's scene summaries; a scene that spanned two runs gets both parts. */
export function setSceneSummaries(m: MemoryState, written: Array<{ index: number; summary: string }>): MemoryState {
  if (!written.length || !m.scenes) return m;
  const scenes = m.scenes.map((sc, i) => {
    const w = written.find((x) => x.index === i);
    if (!w?.summary.trim()) return sc;
    const text = w.summary.replace(/\s+/g, ' ').trim().slice(0, 600);
    return { ...sc, summary: sc.summary ? `${sc.summary} ${text}`.slice(-900) : text };
  });
  return { ...m, scenes };
}

export function dismissPending(m: MemoryState, id: string): MemoryState {
  return { ...m, pending: m.pending.filter((e) => e.id !== id) };
}

export function setSummary(m: MemoryState, summary: string, through?: number, sheet?: string): MemoryState {
  return { ...m, summary: summary.trim(), summarizedThrough: through ?? m.summarizedThrough, ...(sheet?.trim() ? { sheet: sheet.trim() } : {}) };
}

/** True once the list is long enough that a merge pass is worth offering. */
export function needsMerge(m: MemoryState): boolean {
  return m.entries.length > MERGE_THRESHOLD;
}

/** Replaces the unpinned entries with a merged list; pinned entries are never touched. */
export function applyMerge(m: MemoryState, merged: string[], turn: number): MemoryState {
  const pinned = m.entries.filter((e) => e.pinned);
  let next: MemoryState = { ...m, entries: pinned };
  for (const t of merged) next = addEntry(next, t, turn, 'auto');
  return next;
}
