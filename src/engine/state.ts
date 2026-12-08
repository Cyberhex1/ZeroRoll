/**
 * The game state the engine owns, outside the chat history: the hero sheet, spell slots,
 * foes, who is in the scene, quest flags and the time of day. The model reads it every turn
 * in a short CURRENT STATE block (under 300 tokens) and never sets it directly: what the
 * reply reports is checked here first.
 */
import type { CharacterSheet, GameWorldState, StateDelta } from '../types';
import type { RulesMode } from '../dnd/rules';
import { Rand } from './dice';
import { addFoes, drinkPotion, findFoe, heroSlots, removeFoes, rest } from './combat';
import { SpellSlot, classRule, slotsFor } from './srd';
import { estimateTokens } from '../memory/tokens';

export const TIMES = ['Dawn', 'Morning', 'Afternoon', 'Dusk', 'Evening', 'Night'] as const;

const TIME_WORDS: Array<[RegExp, (typeof TIMES)[number]]> = [
  [/dawn|sunrise|daybreak|first light/, 'Dawn'],
  [/morning|breakfast/, 'Morning'],
  [/noon|midday|afternoon|day/, 'Afternoon'],
  [/dusk|sunset|twilight/, 'Dusk'],
  [/evening|supper|dinner/, 'Evening'],
  [/night|midnight|dark/, 'Night']
];

/** One of the six times of day, or undefined when the words name none. */
export function normaliseTime(raw?: string): (typeof TIMES)[number] | undefined {
  const t = (raw ?? '').toLowerCase();
  if (!t.trim()) return undefined;
  for (const [re, time] of TIME_WORDS) if (re.test(t)) return time;
  return undefined;
}

export const flagKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

/** "Mara (friendly)" → name and attitude. */
export function parseNpc(raw: string): { name: string; attitude?: string } {
  const m = raw.trim().match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { name: m[1].trim(), attitude: m[2].trim().toLowerCase() || undefined } : { name: raw.trim() };
}

/** Spell slots for the hero's class and level, keeping how many of each level are used. */
export function syncSlots(c: CharacterSheet, mode: RulesMode): CharacterSheet {
  if (mode !== 'full5e' || classRule(c.roleClass).caster === 'none') return c;
  const fresh = slotsFor(c.roleClass, c.level || 1);
  const old = c.spellSlots ?? [];
  const spellSlots: SpellSlot[] = fresh.map((s) => ({ ...s, used: Math.min(s.max, old.find((o) => o.level === s.level)?.used ?? 0) }));
  return { ...c, spellSlots };
}

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

const n = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const mod = (score: number) => {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : String(m);
};
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const MAX_ITEMS = 8;
const MAX_FLAGS = 6;

/**
 * Everything the model must treat as true right now, kept under 300 tokens: at most 8 items
 * (equipped and story items first), 6 spells, 6 foes, 5 people, 6 flags, and the chapter's
 * roadmap line clipped.
 */
export function stateBlock(c: Partial<CharacterSheet> | undefined, world?: Partial<GameWorldState>, chapter?: string, mode?: RulesMode): string {
  if (!c) return '';
  // Shrink the longest lists until the block fits; HP, conditions and foes are never cut.
  const limits = { items: MAX_ITEMS, flags: MAX_FLAGS, spells: 6, npcs: 5, chapter: 170 };
  let block = buildBlock(c, world, chapter, mode, limits);
  for (let i = 0; i < 12 && estimateTokens(block) >= STATE_TOKENS; i++) {
    if (limits.items > 3) limits.items--;
    else if (limits.flags > 2) limits.flags--;
    else if (limits.chapter > 90) limits.chapter -= 40;
    else if (limits.spells > 3) limits.spells--;
    else if (limits.npcs > 2) limits.npcs--;
    else break;
    block = buildBlock(c, world, chapter, mode, limits);
  }
  return block;
}

/** The state block's ceiling in (estimated) tokens. */
export const STATE_TOKENS = 300;

function buildBlock(c: Partial<CharacterSheet>, world: Partial<GameWorldState> | undefined, chapter: string | undefined, mode: RulesMode | undefined, lim: { items: number; flags: number; spells: number; npcs: number; chapter: number }): string {
  const hp = n(c.hp, 12);
  const maxHp = n(c.maxHp, Math.max(hp, 12));
  const s = c.stats;
  const inv = [...(c.inventory ?? [])].sort((a, b) => Number(!!b.isEquipped) - Number(!!a.isEquipped) || Number(a.type === 'misc') - Number(b.type === 'misc'));
  const items = inv.slice(0, lim.items).map((i) => `${clip(i.name, 32)}${i.quantity > 1 ? ` x${i.quantity}` : ''}${i.isEquipped ? ' (equipped)' : ''}`);
  if (inv.length > lim.items) items.push(`and ${inv.length - lim.items} more`);
  const slots = mode === 'full5e' && c.roleClass && classRule(c.roleClass).caster !== 'none' ? heroSlots(c as CharacterSheet) : [];
  const flags = world?.questFlags ?? [];
  const npcs = (world?.npcsPresent ?? []).map((p) => `${p.name}${p.attitude ? ` (${p.attitude})` : ''}`);
  const foes = (world?.foes ?? []).map((f) => `${f.name} (${f.hp}/${f.maxHp} HP${f.condition ? `, ${f.condition.name}` : ''})`);
  const where = [world?.currentLocation, world?.timeOfDay ? world.timeOfDay.toLowerCase() : ''].filter(Boolean).join(', ');
  const lines = [
    'CURRENT STATE (true right now; do not contradict it)',
    `Hero: ${c.name || 'Hero'} (${c.gender || 'they/them'}), level ${n(c.level, 1)} ${c.roleClass || 'Adventurer'}${c.raceOrigin ? `, ${c.raceOrigin}` : ''}`,
    `HP: ${hp}/${maxHp}${c.tempHp ? ` (+${c.tempHp} temporary)` : ''}${hp <= 0 ? ' (down: unconscious or dying)' : ''}. AC ${n(c.armorClass, 10)}.`,
    s ? `Abilities: STR ${s.str} (${mod(s.str)}), DEX ${s.dex} (${mod(s.dex)}), CON ${s.con} (${mod(s.con)}), INT ${s.int} (${mod(s.int)}), WIS ${s.wis} (${mod(s.wis)}), CHA ${s.cha} (${mod(s.cha)})` : '',
    `Inventory: ${items.length ? items.join(', ') : 'nothing'}`,
    `Conditions: ${c.statusEffects?.length ? c.statusEffects.join(', ') : 'none'}`,
    c.spells?.length ? `Spells: ${c.spells.slice(0, lim.spells).join(', ')}${c.spells.length > lim.spells ? ` and ${c.spells.length - lim.spells} more` : ''}` : '',
    slots.length ? `Spell slots: ${slots.map((x) => `${ORD[x.level]} ${x.max - x.used}/${x.max}`).join(', ')}` : '',
    where ? `Location: ${clip(where, 80)}` : '',
    world?.activeQuest ? `Quest: ${clip(world.activeQuest, 90)}` : '',
    chapter ? clip(chapter, lim.chapter) : '',
    npcs.length ? `Present: ${npcs.slice(0, lim.npcs).join(', ')}` : '',
    foes.length ? `Foes: ${foes.slice(0, 6).join(', ')}` : '',
    flags.length ? `Flags: ${flags.slice(-lim.flags).join(', ')}` : '',
    [c.gold !== undefined ? `Gold: ${c.gold}` : '', c.xp !== undefined ? `XP: ${c.xp}` : ''].filter(Boolean).join('. '),
    c.deathSaves && hp <= 0 ? `Death saves: ${c.deathSaves.successes} successes, ${c.deathSaves.failures} failures` : ''
  ];
  return lines.filter(Boolean).join('\n');
}

export interface EngineTurn {
  character: CharacterSheet;
  world: GameWorldState;
  /** The reply's changes with what the engine refused taken out. */
  delta: StateDelta | null;
  /** Lines for the log, e.g. "Goblin joins the fight (AC 15, 10 HP)." */
  notes: string[];
  /** What the engine refused, for the console and later checks. */
  refused: string[];
}

/**
 * Checks a reply's reported changes against the rules and applies the ones the engine owns:
 * foes joining or leaving, who is present, quest flags, the time of day, rests and healing
 * potions. While foes are in the scene the model's HP changes are ignored: damage comes from
 * the dice. Outside a fight one reply may take at most half the hero's max HP.
 */
export interface EngineActed {
  potion?: boolean;
  rest?: boolean;
  /** A fight turn the engine resolved: foes leave only by the dice. */
  fight?: boolean;
}

/** What the engine already settled when the reply narrates a rolled result: everything. */
export const RESULT_TURN: EngineActed = { potion: true, rest: true, fight: true };

export function applyReported(
  c0: CharacterSheet,
  world0: GameWorldState,
  delta0: StateDelta | null | undefined,
  mode: RulesMode,
  rand: Rand = Math.random,
  /**
   * What the engine already decided this turn (intent call, or a rolled result): the narrator's
   * report of a potion or rest is not a second one, and in a fight only the dice remove foes.
   */
  engineActed: EngineActed = {}
): EngineTurn {
  let c = c0;
  let world: GameWorldState = { ...world0 };
  const notes: string[] = [];
  const refused: string[] = [];
  if (!delta0) return { character: c, world, delta: null, notes, refused };
  const delta: StateDelta = { ...delta0 };
  const inFight = (world0.foes ?? []).length > 0;

  if (delta.foesGone?.length && engineActed.fight) {
    const living = delta.foesGone.filter((n) => (findFoe(world.foes ?? [], n)?.hp ?? 0) > 0);
    for (const n of living) refused.push(`${n} removed mid-fight (the dice decide who falls)`);
    delta.foesGone = delta.foesGone.filter((n) => !living.includes(n));
  }
  if (delta.foesGone?.length) {
    // A foe a spell put to sleep or held cannot walk off; it stays until it is beaten or wakes.
    const stuck = delta.foesGone.filter((n) => { const f = findFoe(world.foes ?? [], n); return !!f?.condition && !f.condition.acts; });
    for (const n of stuck) refused.push(`${n} left the fight while ${findFoe(world.foes ?? [], n)!.condition!.name}`);
    world.foes = removeFoes(world.foes ?? [], delta.foesGone.filter((n) => !stuck.includes(n)));
  }
  if (delta.foesAppear?.length) {
    const r = addFoes(world.foes ?? [], delta.foesAppear, c.level || 1);
    world.foes = r.foes;
    for (const f of r.added) notes.push(`${f.name} joins the fight (AC ${f.ac}, ${f.maxHp} HP).`);
  }

  if (delta.hpDelta) {
    if (inFight) {
      refused.push(`HP change ${delta.hpDelta} during a fight (the dice decide damage)`);
      delta.hpDelta = 0;
    } else if (delta.hpDelta < 0) {
      const cap = -Math.ceil(c.maxHp / 2);
      if (delta.hpDelta < cap) {
        refused.push(`HP change ${delta.hpDelta} capped at ${cap}`);
        delta.hpDelta = cap;
      }
    }
  }

  // Healing potions the hero drank heal by their dice, not by the model's number.
  const carried = (name: string) => (c.inventory ?? []).some((i) => i.name.toLowerCase().includes(name.toLowerCase().replace(/\s*x\d+$/, '')) || name.toLowerCase().includes(i.name.toLowerCase()));
  const isPotion = (name: string) => /potion|elixir|draught/i.test(name);
  if (engineActed.potion && delta.itemsLost?.some(isPotion)) {
    refused.push('potion already drunk by the engine this turn');
    delta.itemsLost = delta.itemsLost.filter((n) => !isPotion(n));
    if ((delta.hpDelta ?? 0) > 0) delta.hpDelta = 0;
  }
  for (const lost of delta.itemsLost ?? []) {
    if (!carried(lost)) {
      refused.push(`lost item not carried: ${lost}`);
      continue;
    }
    const drank = drinkPotion(c, lost, rand);
    if (drank) {
      c = drank.character;
      notes.push(drank.fact);
      if ((delta.hpDelta ?? 0) > 0) delta.hpDelta = 0;
    }
  }
  delta.itemsLost = (delta.itemsLost ?? []).filter(carried);

  if (delta.rest && engineActed.rest) {
    refused.push('rest already taken by the engine this turn');
    delta.rest = undefined;
    if ((delta.hpDelta ?? 0) > 0) delta.hpDelta = 0;
  }
  if (delta.rest) {
    const r = rest(c, world, delta.rest);
    c = r.character;
    world = r.world;
    notes.push(r.fact);
    if (/^No /.test(r.fact)) refused.push(r.fact);
  }

  if (delta.npcsPresent) {
    // Foes are tracked as foes, not as people present.
    const foeNames = new Set((world.foes ?? []).map((f) => f.name.toLowerCase()));
    world.npcsPresent = delta.npcsPresent.map(parseNpc).filter((p) => p.name && !foeNames.has(p.name.toLowerCase()) && !/hostile/.test(p.attitude ?? '')).slice(0, 8);
  }
  if (delta.flagsSet?.length || delta.flagsCleared?.length) {
    const cleared = new Set((delta.flagsCleared ?? []).map(flagKey));
    const set = (delta.flagsSet ?? []).map(flagKey).filter(Boolean);
    world.questFlags = [...new Set([...(world.questFlags ?? []).filter((f) => !cleared.has(f)), ...set])];
  }
  const time = normaliseTime(delta.timeOfDay);
  if (time) world.timeOfDay = time;

  return { character: c, world, delta, notes, refused };
}
