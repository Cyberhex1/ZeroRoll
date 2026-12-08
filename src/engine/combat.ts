/**
 * The engine's rules for fights and magic, after SRD 5.2.1: attack rolls against AC, damage
 * dice (doubled on a natural 20), foes that strike back, saving throws, spells and their
 * slots, potions and rests. Every function is pure (the dice come in as `rand`), returns the
 * new state, and says what happened as plain fact lines the narrator must follow, e.g.
 * "Attack roll 17 vs AC 13: HIT. 8 slashing damage. Goblin at 0 HP: dies."
 */
import type { CharacterSheet, Foe, GameWorldState, InventoryItem, PendingCheck } from '../types';
import { Ability, RulesMode, abilityMod, fmtMod, proficiencyBonus } from '../dnd/rules';
import { uid } from '../lib/ids';
import { Rand, d20, roll, withMod } from './dice';
import { Creature, SpellSlot, Tier, UNARMED, Weapon, cantripDice, classRule, creatureFor, potionHealing, slotsFor, spellFor, tierCreature, weaponFor } from './srd';

export type RollMode = 'normal' | 'advantage' | 'disadvantage';

const has = (c: Pick<CharacterSheet, 'statusEffects'>, word: string) => (c.statusEffects ?? []).some((s) => s.toLowerCase().includes(word));

/** Combines advantage and disadvantage: one of each cancels out. */
export function combine(...modes: RollMode[]): RollMode {
  const adv = modes.includes('advantage');
  const dis = modes.includes('disadvantage');
  return adv && !dis ? 'advantage' : dis && !adv ? 'disadvantage' : 'normal';
}

/** The hero's own conditions on their attack rolls (Full 5e only). */
export function heroAttackMode(c: CharacterSheet, mode: RulesMode, asked: RollMode = 'normal'): RollMode {
  if (mode !== 'full5e') return 'normal';
  const out: RollMode[] = [asked];
  if (['poison', 'prone', 'restrain', 'blind', 'frighten'].some((w) => has(c, w))) out.push('disadvantage');
  if (has(c, 'invisib')) out.push('advantage');
  return combine(...out);
}

/** Foes attacking the hero: advantage when the hero is prone, restrained, blinded or down; disadvantage when invisible. */
export function foeAttackMode(c: CharacterSheet, mode: RulesMode): RollMode {
  if (mode !== 'full5e') return 'normal';
  const out: RollMode[] = [];
  if (['prone', 'restrain', 'blind', 'paralyz', 'stun', 'unconscious'].some((w) => has(c, w))) out.push('advantage');
  if (has(c, 'invisib')) out.push('disadvantage');
  return combine(...out);
}

/* --------------------------------- weapons -------------------------------- */

/** The weapon the hero fights with: the one named, else the equipped weapon, else any weapon carried, else bare hands. */
const pickEquipped = (inv: InventoryItem[]) =>
  inv.find((i) => i.isEquipped && weaponFor(i.name)) ?? inv.find((i) => i.type === 'weapon' && weaponFor(i.name)) ?? inv.find((i) => weaponFor(i.name));

export function heroWeapon(c: CharacterSheet, named?: string): Weapon {
  const inv = c.inventory ?? [];
  if (named) {
    if (/unarmed|fist|punch|kick|bare hand/i.test(named)) return UNARMED;
    const n = named.toLowerCase();
    const carried = inv.find((i) => i.name.toLowerCase().includes(n) || n.includes(i.name.toLowerCase()));
    const w = carried && weaponFor(carried.name);
    if (w) return { ...w, name: carried.name };
    // A weapon the hero does not carry is never used; the equipped one is. Anything else
    // picked up and swung ("Luggage (Improvised)", "a chair") is an improvised weapon.
    const object = named.replace(/\(?improvised\)?/gi, '').replace(/^(a|an|the|my|her|his|their)\s+/i, '').replace(/\s+/g, ' ').trim();
    if (!weaponFor(named) && object && (carried || /improvis/i.test(named) || !pickEquipped(inv))) {
      return { name: carried?.name ?? object, dice: '1d4', type: 'bludgeoning', improvised: true };
    }
  }
  const pick = pickEquipped(inv);
  if (pick) return { ...weaponFor(pick.name)!, name: pick.name };
  const anyWeapon = inv.find((i) => i.type === 'weapon');
  return anyWeapon ? { name: anyWeapon.name, dice: '1d6', type: 'slashing' } : UNARMED;
}

/** The ability a weapon attack uses: DEX for ranged, the better of STR and DEX for finesse, else STR. */
export function weaponAbility(c: CharacterSheet, w: Weapon): Ability {
  if (w.ranged) return 'dex';
  if (w.finesse && (c.stats?.dex ?? 10) > (c.stats?.str ?? 10)) return 'dex';
  return 'str';
}

export interface AttackPlan {
  formula: string;
  modifier: number;
  breakdown: string;
  roll: RollMode;
}

/** How the hero rolls to hit with a weapon. Full 5e adds proficiency; narrative dice use the ability alone. */
export function planWeaponAttack(c: CharacterSheet, mode: RulesMode, weaponName?: string, asked: RollMode = 'normal'): AttackPlan & { weapon: Weapon; ability: Ability } {
  const weapon = heroWeapon(c, weaponName);
  const ability = weaponAbility(c, weapon);
  const base = abilityMod(c.stats?.[ability] ?? 10);
  const prof = mode === 'full5e' && !weapon.improvised ? proficiencyBonus(c.level || 1) : 0;
  const modifier = base + prof;
  const r = heroAttackMode(c, mode, asked);
  const dice = r === 'normal' ? '1d20' : `2d20${r === 'advantage' ? 'kh1' : 'kl1'}`;
  return { weapon, ability, modifier, roll: r, formula: `${dice}${modifier ? fmtMod(modifier) : ''}`, breakdown: `${weapon.name}, ${ability.toUpperCase()} ${fmtMod(base)}${prof ? `, proficiency ${fmtMod(prof)}` : ''}` };
}

/* ---------------------------------- foes ---------------------------------- */

const TIER_WORDS: Array<[RegExp, Tier]> = [
  [/\b(boss|leader|champion|lord|queen|king|warlord|elder|ancient|captain)\b|\(boss\)/i, 'boss'],
  [/\(tough\)|\b(brute|giant|horror|beast|elite|veteran|monstrous|huge)\b/i, 'tough'],
  [/\(minion\)|\b(minion|rat|imp|urchin|thug|pup|whelp|grunt)\b/i, 'minion']
];

function tierOf(name: string): Tier {
  for (const [re, t] of TIER_WORDS) if (re.test(name)) return t;
  return 'standard';
}

// Drops tier tags and anything in brackets the model copied from the state block ("Kobold 1 (7/7 HP)").
const cleanName = (s: string) => s.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();

/** "Goblin x2", "2 Goblins", "Goblin (3)" → name and count. */
function foeCount(raw: string): { name: string; count: number } {
  let s = raw.trim();
  let count = 1;
  const tail = s.match(/^(.*?)\s*(?:x\s*(\d+)|\((\d+)\))$/i);
  const head = s.match(/^(\d+)\s+(.*)$/);
  if (tail) {
    s = tail[1];
    count = parseInt(tail[2] ?? tail[3], 10);
  } else if (head) {
    count = parseInt(head[1], 10);
    s = head[2].replace(/(?<!s)s$/, '');
  }
  return { name: s.trim(), count: Math.max(1, Math.min(8, count || 1)) };
}

function foeFrom(name: string, creature: Creature): Foe {
  return { id: `foe_${uid()}`, name, hp: creature.hp, maxHp: creature.hp, ac: creature.ac, attack: { ...creature.attack }, mods: { ...creature.mods } };
}

/** Adds foes the scene introduced, with stats from the creature table or their threat tier. */
export function addFoes(foes: Foe[], raw: string[], heroLevel: number): { foes: Foe[]; added: Foe[] } {
  const next = [...foes];
  const added: Foe[] = [];
  for (const r of raw) {
    const { name: rawName, count } = foeCount(r);
    const name = cleanName(rawName);
    if (!name) continue;
    // A foe already in the scene, named again, is not a new one.
    if (count === 1 && next.some((f) => f.name.toLowerCase() === name.toLowerCase())) continue;
    const base = creatureFor(name) ?? tierCreature(name, tierOf(rawName), heroLevel);
    const same = next.filter((f) => f.name.replace(/ \d+$/, '').toLowerCase() === name.toLowerCase()).length;
    for (let i = 0; i < count; i++) {
      const label = count > 1 || same > 0 ? `${name} ${same + i + 1}` : name;
      if (same === 1 && i === 0) {
        // The first one becomes "Name 1" so the two can be told apart.
        const first = next.find((f) => f.name.toLowerCase() === name.toLowerCase());
        if (first) first.name = `${first.name} 1`;
      }
      const foe = foeFrom(label, base);
      next.push(foe);
      added.push(foe);
    }
  }
  return { foes: next, added };
}

/** The foe a name refers to: exact, then by prefix ("goblin" → the first living goblin), then the first foe. */
export function findFoe(foes: Foe[], target?: string): Foe | undefined {
  if (!foes.length) return undefined;
  const t = (target ?? '').toLowerCase().trim();
  if (!t) return foes[0];
  return foes.find((f) => f.name.toLowerCase() === t)
    ?? foes.find((f) => f.name.toLowerCase().startsWith(t) || t.startsWith(f.name.toLowerCase()))
    ?? foes.find((f) => t.includes(f.name.replace(/ \d+$/, '').toLowerCase()) || f.name.toLowerCase().includes(t.replace(/^the /, '')));
}

/** Drops foes that left: by exact name, or every foe of that kind. */
export function removeFoes(foes: Foe[], gone: string[]): Foe[] {
  let next = foes;
  for (const g of gone) {
    const n = cleanName(g).toLowerCase();
    if (!n) continue;
    const exact = next.filter((f) => f.name.toLowerCase() === n);
    next = exact.length ? next.filter((f) => !exact.includes(f)) : next.filter((f) => !f.name.toLowerCase().startsWith(n.replace(/s$/, '')));
  }
  return next;
}

/* ------------------------------- resolution ------------------------------- */

export interface Resolution {
  character: CharacterSheet;
  world: GameWorldState;
  /** Plain facts for the narrator, in order. */
  facts: string[];
  /** The hero dropped to 0 HP this turn (Full 5e starts death saves). */
  downed: boolean;
}

/** Damage to the hero: temporary HP first, never below 0. */
export function hurtHero(c: CharacterSheet, amount: number): CharacterSheet {
  let dmg = Math.max(0, amount);
  const temp = Math.min(c.tempHp ?? 0, dmg);
  dmg -= temp;
  return { ...c, tempHp: (c.tempHp ?? 0) - temp || undefined, hp: Math.max(0, c.hp - dmg) };
}

export function healHero(c: CharacterSheet, amount: number): CharacterSheet {
  return { ...c, hp: Math.min(c.maxHp, Math.max(0, c.hp) + Math.max(0, amount)), deathSaves: undefined };
}

/** Damage to a foe; at 0 HP it dies and leaves the list. */
function hurtFoe(world: GameWorldState, foe: Foe, amount: number, facts: string[]): GameWorldState {
  const hp = Math.max(0, foe.hp - amount);
  if (hp <= 0) {
    facts.push(`${foe.name} at 0 HP: dies.`);
    return { ...world, foes: (world.foes ?? []).filter((f) => f.id !== foe.id) };
  }
  facts.push(`${foe.name} at ${hp}/${foe.maxHp} HP.`);
  const woke = foe.condition?.endsOnDamage;
  if (woke) facts.push(`${foe.name} is no longer ${foe.condition!.name}.`);
  return { ...world, foes: (world.foes ?? []).map((f) => (f.id === foe.id ? { ...f, hp, condition: woke ? undefined : f.condition } : f)) };
}

/**
 * Every living foe takes its turn against the hero. A foe asleep, paralyzed or charmed does
 * nothing; a restrained one attacks at disadvantage; Hold Person and Entangle get a save at the
 * end of the foe's turn to end them.
 */
export function foesAct(c: CharacterSheet, world0: GameWorldState, mode: RulesMode, rand: Rand): { character: CharacterSheet; world: GameWorldState; facts: string[] } {
  let hero = c;
  let world = world0;
  const facts: string[] = [];
  const r = foeAttackMode(c, mode);
  for (const foe of world0.foes ?? []) {
    const cond = foe.condition;
    if (cond && !cond.acts) facts.push(`${foe.name} is ${cond.name} and does nothing.`);
    for (let i = 0; i < Math.max(1, foe.attack.count) && (!cond || cond.acts); i++) {
      if (hero.hp <= 0) break;
      const { natural } = d20(rand, cond?.acts ? combine(r, 'disadvantage') : r);
      const total = natural + foe.attack.bonus;
      const hit = natural === 20 || (natural !== 1 && total >= hero.armorClass);
      if (!hit) {
        facts.push(`${foe.name} attacks with ${foe.attack.name}: ${total} vs AC ${hero.armorClass}: MISS.`);
        continue;
      }
      const dmg = Math.max(1, roll(foe.attack.dice, rand, natural === 20).total);
      hero = hurtHero(hero, dmg);
      facts.push(`${foe.name} attacks with ${foe.attack.name}: ${natural === 20 ? 'natural 20, CRITICAL ' : ''}${total} vs AC ${hero.armorClass}: HIT. ${dmg} ${foe.attack.type} damage. ${hero.name || 'The hero'} at ${hero.hp}/${hero.maxHp} HP.`);
    }
    if (cond?.save) {
      const save = d20(rand).natural + (foe.mods[cond.save.ability] ?? 0);
      const ended = save >= cond.save.dc;
      facts.push(`${foe.name} tries to break free (${cond.save.ability.toUpperCase()} save ${save} vs DC ${cond.save.dc}): ${ended ? `no longer ${cond.name}` : `still ${cond.name}`}.`);
      if (ended) world = { ...world, foes: (world.foes ?? []).map((f) => (f.id === foe.id ? { ...f, condition: undefined } : f)) };
    }
    if (hero.hp <= 0) break;
  }
  if (hero.hp <= 0 && c.hp > 0) facts.push(`${hero.name || 'The hero'} drops to 0 HP and falls${mode === 'full5e' ? ', dying' : ''}.`);
  return { character: hero, world, facts };
}

/** The foe a check aims at, made with standard stats when the scene never introduced it. */
function targetFoe(c: CharacterSheet, world: GameWorldState, target?: string): { world: GameWorldState; foe: Foe } {
  const found = findFoe(world.foes ?? [], target);
  if (found) return { world, foe: found };
  const { foes, added } = addFoes(world.foes ?? [], [target?.trim() || 'Enemy'], c.level || 1);
  return { world: { ...world, foes }, foe: added[0] };
}

/**
 * The hero's weapon attack, from the d20 the player rolled: hit or miss against the foe's AC,
 * damage dice (doubled on a natural 20), then the foes that are still standing strike back.
 */
export function resolveWeaponAttack(c: CharacterSheet, world0: GameWorldState, check: PendingCheck, natural: number, total: number, mode: RulesMode, rand: Rand = Math.random): Resolution {
  const facts: string[] = [];
  const { world: w1, foe } = targetFoe(c, world0, check.target);
  let world = w1;
  const plan = planWeaponAttack(c, mode, check.weapon);
  const crit = natural === 20;
  const hit = crit || (natural !== 1 && total >= foe.ac);
  if (!hit) {
    facts.push(`Attack roll ${total}${natural === 1 ? ' (natural 1)' : ''} vs AC ${foe.ac} (${foe.name}): MISS.`);
  } else {
    const mod = plan.weapon === UNARMED ? abilityMod(c.stats?.str ?? 10) : abilityMod(c.stats?.[plan.ability] ?? 10);
    const dmg = Math.max(1, roll(withMod(plan.weapon.dice, plan.weapon === UNARMED ? 0 : mod), rand, crit).total + (plan.weapon === UNARMED ? mod : 0));
    facts.push(`Attack roll ${crit ? 'natural 20, CRITICAL ' : ''}${total} vs AC ${foe.ac} (${foe.name}): HIT. ${dmg} ${plan.weapon.type} damage.`);
    world = hurtFoe(world, foe, dmg, facts);
  }
  return finishRound(c, world, facts, mode, rand);
}

function finishRound(c: CharacterSheet, world: GameWorldState, facts: string[], mode: RulesMode, rand: Rand): Resolution {
  if (!(world.foes ?? []).length) {
    facts.push('No foes are left standing.');
    return { character: c, world, facts, downed: false };
  }
  const back = foesAct(c, world, mode, rand);
  return { character: back.character, world: back.world, facts: [...facts, ...back.facts], downed: c.hp > 0 && back.character.hp <= 0 };
}

/* ------------------------------ saving throws ----------------------------- */

/** The hero's saving throw modifier: ability, plus proficiency in the class's saves (Full 5e). */
export function planSave(c: CharacterSheet, ability: Ability, mode: RulesMode): { modifier: number; formula: string; breakdown: string; roll: RollMode } {
  const base = abilityMod(c.stats?.[ability] ?? 10);
  const proficient = mode === 'full5e' && classRule(c.roleClass).saves.includes(ability);
  const prof = proficient ? proficiencyBonus(c.level || 1) : 0;
  const modifier = base + prof;
  // Restrained: disadvantage on DEX saves.
  const r: RollMode = mode === 'full5e' && ability === 'dex' && has(c, 'restrain') ? 'disadvantage' : 'normal';
  const dice = r === 'normal' ? '1d20' : '2d20kl1';
  return { modifier, roll: r, formula: `${dice}${modifier ? fmtMod(modifier) : ''}`, breakdown: `${ability.toUpperCase()} save ${fmtMod(base)}${proficient ? `, proficiency ${fmtMod(prof)}` : ''}` };
}

/* --------------------------------- spells --------------------------------- */

export function castingAbility(c: CharacterSheet): Ability {
  const rule = classRule(c.roleClass);
  if (rule.casting) return rule.casting;
  const s = c.stats ?? ({} as CharacterSheet['stats']);
  return (['int', 'wis', 'cha'] as Ability[]).reduce((best, a) => ((s[a] ?? 10) > (s[best] ?? 10) ? a : best), 'cha');
}

export function spellAttackBonus(c: CharacterSheet, mode: RulesMode): number {
  return abilityMod(c.stats?.[castingAbility(c)] ?? 10) + (mode === 'full5e' ? proficiencyBonus(c.level || 1) : 0);
}

export function spellSaveDc(c: CharacterSheet, mode: RulesMode): number {
  return 8 + spellAttackBonus(c, mode);
}

/** The hero's slots: the stored ones, or the class's full set when none are stored yet. */
export function heroSlots(c: CharacterSheet): SpellSlot[] {
  return c.spellSlots?.length ? c.spellSlots.map((s) => ({ ...s })) : slotsFor(c.roleClass, c.level || 1);
}

/** The lowest free slot of at least this level, or -1. */
export function freeSlot(slots: SpellSlot[], level: number): number {
  let best = -1;
  slots.forEach((s, i) => {
    if (s.level >= level && s.used < s.max && (best === -1 || s.level < slots[best].level)) best = i;
  });
  return best;
}

export const knowsSpell = (c: CharacterSheet, name: string) => (c.spells ?? []).some((s) => s.toLowerCase().trim() === name.toLowerCase().trim());

/** True when the spell needs the hero's d20 (a spell attack). */
export function spellNeedsRoll(name: string): boolean {
  return spellFor(name)?.kind === 'attack';
}

export function planSpellAttack(c: CharacterSheet, mode: RulesMode, asked: RollMode = 'normal'): AttackPlan {
  const modifier = spellAttackBonus(c, mode);
  const r = heroAttackMode(c, mode, asked);
  const dice = r === 'normal' ? '1d20' : `2d20${r === 'advantage' ? 'kh1' : 'kl1'}`;
  return { modifier, roll: r, formula: `${dice}${modifier ? fmtMod(modifier) : ''}`, breakdown: `spell attack (${castingAbility(c).toUpperCase()}${mode === 'full5e' ? ' + proficiency' : ''}) ${fmtMod(modifier)}` };
}

/**
 * Casts a spell. A spell attack uses the d20 the player rolled (`natural`, `total`); every
 * other kind is rolled here. Leveled spells spend the lowest free slot (Full 5e); a spell the
 * hero does not know, or has no slot for, is refused and nothing happens.
 */
export function resolveSpell(c0: CharacterSheet, world0: GameWorldState, check: PendingCheck, mode: RulesMode, rand: Rand = Math.random, natural?: number, total?: number): Resolution {
  const name = check.spell || check.skill.replace(/^(cast|spell)[:\s]*/i, '');
  const rule = spellFor(name);
  const facts: string[] = [];
  let c = c0;
  let world = world0;
  if (!knowsSpell(c, name) && !(rule && rule.level === 0 && knowsSpell(c, rule.name))) {
    return { character: c, world, facts: [`${c.name || 'The hero'} does not know ${name}. Nothing is cast.`], downed: false };
  }
  const level = rule?.level ?? 0;
  if (mode === 'full5e' && level > 0) {
    const slots = heroSlots(c);
    const at = freeSlot(slots, level);
    if (at === -1) return { character: { ...c, spellSlots: slots }, world, facts: [`No spell slot of level ${level} or higher is left for ${rule?.name ?? name}. Nothing is cast.`], downed: false };
    slots[at] = { ...slots[at], used: slots[at].used + 1 };
    c = { ...c, spellSlots: slots };
    facts.push(`${rule?.name ?? name} uses a level ${slots[at].level} slot (${slots[at].max - slots[at].used} of ${slots[at].max} left).`);
  }
  if (!rule || rule.kind === 'utility') {
    facts.push(`${rule?.name ?? name} is cast. It works as the spell describes; no roll is needed.`);
    return { character: c, world, facts, downed: false };
  }
  const castMod = abilityMod(c.stats?.[castingAbility(c)] ?? 10);
  const dice = rule.dice ? (rule.level === 0 ? cantripDice(rule.dice, c.level || 1) : rule.dice) : '';
  if (rule.kind === 'heal') {
    const healed = Math.max(1, roll(dice, rand).total + (rule.addMod ? castMod : 0));
    c = healHero(c, healed);
    facts.push(`${rule.name} heals ${healed} HP. ${c.name || 'The hero'} at ${c.hp}/${c.maxHp} HP.`);
    return { character: c, world, facts, downed: false };
  }
  const t = targetFoe(c, world, check.target);
  world = t.world;
  const foe = t.foe;
  const hits = rule.count ?? 1;
  if (rule.kind === 'attack') {
    const nat = natural ?? d20(rand).natural;
    const tot = total ?? nat + spellAttackBonus(c, mode);
    const crit = nat === 20;
    if (!(crit || (nat !== 1 && tot >= foe.ac))) {
      facts.push(`${rule.name}: spell attack ${tot}${nat === 1 ? ' (natural 1)' : ''} vs AC ${foe.ac} (${foe.name}): MISS.`);
      return finishRound(c, world, facts, mode, rand);
    }
    let dmg = 0;
    for (let i = 0; i < hits; i++) dmg += roll(dice, rand, crit).total;
    facts.push(`${rule.name}: spell attack ${crit ? 'natural 20, CRITICAL ' : ''}${tot} vs AC ${foe.ac} (${foe.name}): HIT. ${dmg} ${rule.damageType ?? ''} damage.`.replace('  ', ' '));
    world = hurtFoe(world, foe, dmg, facts);
    return finishRound(c, world, facts, mode, rand);
  }
  if (rule.kind === 'auto') {
    let dmg = 0;
    for (let i = 0; i < hits; i++) dmg += roll(dice, rand).total + (rule.bonus ?? 0);
    facts.push(`${rule.name} strikes ${foe.name} without a roll: ${dmg} ${rule.damageType ?? ''} damage.`.replace('  ', ' '));
    world = hurtFoe(world, foe, dmg, facts);
    return finishRound(c, world, facts, mode, rand);
  }
  // A saving throw spell: the foe rolls against the hero's spell save DC.
  const dc = spellSaveDc(c, mode);
  const ab = rule.save ?? 'dex';
  const save = d20(rand).natural + (foe.mods[ab] ?? 0);
  const saved = save >= dc;
  if (!dice) {
    const cond = rule.condition;
    facts.push(`${rule.name}: ${foe.name} makes a ${ab.toUpperCase()} save, ${save} vs DC ${dc}: ${saved ? 'SAVES, the spell has no effect on it' : `FAILS, the spell takes hold${cond ? `; ${foe.name} is ${cond.name}` : ''}`}.`);
    if (!saved && cond) {
      const condition = { name: cond.name, ...(cond.acts ? { acts: true } : {}), ...(cond.endsOnDamage ? { endsOnDamage: true } : {}), ...(cond.repeatSave ? { save: { ability: ab, dc } } : {}) };
      world = { ...world, foes: (world.foes ?? []).map((f) => (f.id === foe.id ? { ...f, condition } : f)) };
    }
    return finishRound(c, world, facts, mode, rand);
  }
  const rolled = roll(dice, rand).total;
  const dmg = saved ? (rule.half ? Math.floor(rolled / 2) : 0) : rolled;
  facts.push(`${rule.name}: ${foe.name} makes a ${ab.toUpperCase()} save, ${save} vs DC ${dc}: ${saved ? 'SAVES' : 'FAILS'}. ${dmg} ${rule.damageType ?? ''} damage.`.replace('  ', ' '));
  if (dmg > 0) world = hurtFoe(world, foe, dmg, facts);
  return finishRound(c, world, facts, mode, rand);
}

/* ------------------------------ potions, rests ----------------------------- */

/** Healing from drinking a potion the hero carried, or null when the item is not a healing potion. */
export function drinkPotion(c: CharacterSheet, itemName: string, rand: Rand = Math.random): { character: CharacterSheet; fact: string } | null {
  const dice = potionHealing(itemName);
  if (!dice) return null;
  const healed = roll(dice, rand).total;
  const character = healHero(c, healed);
  return { character, fact: `${itemName} heals ${healed} HP. ${c.name || 'The hero'} at ${character.hp}/${character.maxHp} HP.` };
}

/**
 * A rest. Long: full HP, all spell slots, death saves cleared. Short: back a hit die's average
 * plus CON, and warlock pact slots. Not allowed while foes are in the scene.
 */
export function rest(c: CharacterSheet, world: GameWorldState, kind: 'short' | 'long'): { character: CharacterSheet; world: GameWorldState; fact: string } {
  if ((world.foes ?? []).length) return { character: c, world, fact: `No ${kind} rest while foes are in the scene.` };
  if (kind === 'long') {
    const slots = heroSlots(c).map((s) => ({ ...s, used: 0 }));
    const character = { ...c, hp: c.maxHp, deathSaves: undefined, ...(slots.length ? { spellSlots: slots } : {}) };
    return { character, world: { ...world, timeOfDay: 'Morning' }, fact: `Long rest: ${c.name || 'the hero'} is back to ${c.maxHp}/${c.maxHp} HP${slots.length ? ' with every spell slot' : ''}. It is morning.` };
  }
  const die = /barbarian/i.test(c.roleClass) ? 12 : /fighter|paladin|ranger|warrior|knight|soldier/i.test(c.roleClass) ? 10 : /wizard|sorcer|mage/i.test(c.roleClass) ? 6 : 8;
  const back = Math.max(1, Math.floor(die / 2) + 1 + abilityMod(c.stats?.con ?? 10));
  let character = healHero(c, back);
  if (classRule(c.roleClass).caster === 'pact') character = { ...character, spellSlots: heroSlots(c).map((s) => ({ ...s, used: 0 })) };
  return { character, world, fact: `Short rest: ${c.name || 'the hero'} regains ${character.hp - c.hp} HP (${character.hp}/${character.maxHp}).` };
}
