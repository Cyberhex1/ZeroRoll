import { describe, expect, it } from 'vitest';
import type { CharacterSheet, GameWorldState, PendingCheck } from '../../types';
import { roll, withMod } from '../dice';
import { CREATURES, slotsFor, weaponFor } from '../srd';
import { addFoes, findFoe, heroWeapon, planWeaponAttack, removeFoes, resolveSpell, resolveWeaponAttack, rest } from '../combat';
import { applyReported, normaliseTime, stateBlock, syncSlots } from '../state';
import { narratorCheck, planFor, resolveRoll, resultMessage } from '../turn';
import { parseCheck, parseGmReply } from '../../dnd/turnParser';
import { estimateTokens } from '../../memory/tokens';

/** Dice faces in order: d(20, 17) makes the next d20 come up 17. */
const d = (sides: number, face: number) => (face - 1) / sides + 0.0001;
const seq = (...values: number[]) => {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('the test ran out of dice');
    return values[i++];
  };
};

const fighter: CharacterSheet = {
  id: 'h', name: 'Rook', gender: 'she/her', roleClass: 'Fighter', raceOrigin: 'Human', level: 3, hp: 28, maxHp: 28, armorClass: 16, initiativeBonus: 1,
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
  inventory: [{ id: 'i1', name: 'Rusty Longsword', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'i2', name: 'Healing Potion', type: 'potion', quantity: 2 }, { id: 'i3', name: 'Rope', type: 'misc', quantity: 1 }],
  spells: [], statusEffects: [], backgroundNotes: '', gold: 10
};

const wizard: CharacterSheet = {
  ...fighter, name: 'Ivo', roleClass: 'Wizard', level: 3, hp: 14, maxHp: 18, armorClass: 12,
  stats: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 },
  inventory: [{ id: 'q', name: 'Quarterstaff', type: 'weapon', quantity: 1, isEquipped: true }],
  spells: ['Fire Bolt', 'Magic Missile', 'Shield']
};

const world = (foes: string[] = []): GameWorldState => ({
  currentLocation: 'The Old Mill', timeOfDay: 'Dusk', activeQuest: 'Find the miller', dangerLevel: 'Moderate', customNotes: '',
  foes: addFoes([], foes, 3).foes
});

describe('rules data', () => {
  it('finds weapons in item names, longest name first', () => {
    expect(weaponFor('Rusty Longsword')?.dice).toBe('1d8');
    expect(weaponFor('Heavy Crossbow of the North')?.dice).toBe('1d10');
    expect(weaponFor('Shortsword')?.finesse).toBe(true);
    expect(weaponFor('Bag of marbles')).toBeNull();
  });

  it('has the SRD slot tables', () => {
    expect(slotsFor('Wizard', 3).map((s) => s.max)).toEqual([4, 2]);
    expect(slotsFor('Paladin', 1).map((s) => s.max)).toEqual([2]);
    expect(slotsFor('Warlock', 3)).toEqual([{ level: 2, max: 2, used: 0 }]);
    expect(slotsFor('Rogue', 9)).toEqual([]);
  });

  it('rolls dice, doubling them on a critical hit', () => {
    expect(roll('2d6+3', seq(d(6, 4), d(6, 5))).total).toBe(12);
    expect(roll('1d8+3', seq(d(8, 8), d(8, 1)), true)).toEqual({ total: 12, rolls: [8, 1] });
    expect(withMod('1d6+2', 3)).toBe('1d6+5');
  });
});

describe('foes', () => {
  it('gives foes table stats, numbers them and finds them by name', () => {
    const { foes } = addFoes([], ['Goblin x2', 'Shadow beast (tough)'], 3);
    expect(foes.map((f) => f.name)).toEqual(['Goblin 1', 'Goblin 2', 'Shadow beast']);
    expect(foes[0]).toMatchObject({ ac: CREATURES.goblin.ac, hp: CREATURES.goblin.hp });
    expect(foes[2].hp).toBeGreaterThan(CREATURES.goblin.hp);
    expect(findFoe(foes, 'goblin 2')?.name).toBe('Goblin 2');
    expect(findFoe(foes, 'the goblin')?.name).toBe('Goblin 1');
    expect(removeFoes(foes, ['Goblins']).map((f) => f.name)).toEqual(['Shadow beast']);
  });

  it('numbers more foes of a kind already present, and treats the same name as the same foe', () => {
    const one = addFoes([], ['Bandit'], 1).foes;
    expect(addFoes(one, ['Bandit'], 1).foes.map((f) => f.name)).toEqual(['Bandit']);
    expect(addFoes(one, ['Bandit x2'], 1).foes.map((f) => f.name)).toEqual(['Bandit 1', 'Bandit 2', 'Bandit 3']);
  });
});

describe('weapon attacks', () => {
  it('uses the equipped weapon, never one the hero does not carry', () => {
    expect(heroWeapon(fighter).name).toBe('Rusty Longsword');
    expect(heroWeapon(fighter, 'Greataxe').name).toBe('Rusty Longsword');
    expect(heroWeapon(fighter, 'fists').name).toBe('Unarmed Strike');
    const p = planWeaponAttack(fighter, 'full5e');
    expect(p.formula).toBe('1d20+5');
    expect(planWeaponAttack(fighter, 'narrative').formula).toBe('1d20+3');
    expect(planWeaponAttack({ ...fighter, statusEffects: ['Poisoned'] }, 'full5e').roll).toBe('disadvantage');
  });

  it('hits, rolls damage, kills the goblin and lets the other one strike back', () => {
    const w = world(['Goblin x2']);
    const check: PendingCheck = { skill: 'Attack', dc: 10, reason: '', kind: 'attack', target: 'Goblin 1' };
    // Longsword 1d8 rolls 7, +3 STR = 10 damage: Goblin 1 (10 HP) dies. Goblin 2 rolls 15 + 4 = 19 vs AC 16: hit for 1d6+2 = 5.
    const r = resolveWeaponAttack(fighter, w, check, 14, 19, 'full5e', seq(d(8, 7), d(20, 15), d(6, 3)));
    expect(r.facts[0]).toBe('Attack roll 19 vs AC 15 (Goblin 1): HIT. 10 slashing damage.');
    expect(r.facts[1]).toBe('Goblin 1 at 0 HP: dies.');
    expect(r.facts[2]).toMatch(/^Goblin 2 attacks with Scimitar: 19 vs AC 16: HIT\. 5 slashing damage\. Rook at 23\/28 HP\.$/);
    expect(r.world.foes!.map((f) => f.name)).toEqual(['Goblin 2']);
    expect(r.character.hp).toBe(23);
  });

  it('misses on a natural 1 whatever the total, and doubles damage dice on a natural 20', () => {
    const w = world(['Ogre']);
    const miss = resolveWeaponAttack(fighter, w, { skill: 'Attack', dc: 10, reason: '', kind: 'attack' }, 1, 30, 'full5e', seq(d(20, 2)));
    expect(miss.facts[0]).toBe('Attack roll 30 (natural 1) vs AC 11 (Ogre): MISS.');
    const crit = resolveWeaponAttack(fighter, w, { skill: 'Attack', dc: 10, reason: '', kind: 'attack' }, 20, 25, 'full5e', seq(d(8, 8), d(8, 8), d(20, 2)));
    expect(crit.facts[0]).toBe('Attack roll natural 20, CRITICAL 25 vs AC 11 (Ogre): HIT. 19 slashing damage.');
    expect(crit.world.foes![0].hp).toBe(68 - 19);
  });

  it('drops the hero to 0 HP and says so', () => {
    const w = world(['Ogre']);
    const r = resolveWeaponAttack({ ...fighter, hp: 5 }, w, { skill: 'Attack', dc: 10, reason: '', kind: 'attack' }, 2, 7, 'full5e', seq(d(20, 18), d(8, 8), d(8, 8)));
    expect(r.character.hp).toBe(0);
    expect(r.downed).toBe(true);
    expect(r.facts.at(-1)).toBe('Rook drops to 0 HP and falls, dying.');
  });

  it('makes a foe for an attack on something the scene never introduced', () => {
    const r = resolveWeaponAttack(fighter, world(), { skill: 'Attack', dc: 10, reason: '', kind: 'attack', target: 'Wolf' }, 3, 8, 'full5e', seq(d(20, 1)));
    expect(r.facts[0]).toBe('Attack roll 8 vs AC 12 (Wolf): MISS.');
    expect(r.world.foes!.map((f) => f.name)).toEqual(['Wolf']);
  });
});

describe('spells', () => {
  it('refuses spells the hero does not know or has no slot for', () => {
    expect(resolveSpell(wizard, world(['Goblin']), { skill: 'Fireball', dc: 10, reason: '', kind: 'spell', spell: 'Fireball' }, 'full5e', seq()).facts).toEqual(['Ivo does not know Fireball. Nothing is cast.']);
    const spent = { ...wizard, spellSlots: [{ level: 1, max: 4, used: 4 }, { level: 2, max: 2, used: 2 }] };
    expect(resolveSpell(spent, world(['Goblin']), { skill: 'Magic Missile', dc: 10, reason: '', kind: 'spell', spell: 'Magic Missile' }, 'full5e', seq()).facts[0]).toMatch(/^No spell slot/);
  });

  it('Magic Missile spends a slot and always hits', () => {
    const r = resolveSpell(wizard, world(['Goblin']), { skill: 'Magic Missile', dc: 10, reason: '', kind: 'spell', spell: 'Magic Missile', target: 'Goblin' }, 'full5e', seq(d(4, 4), d(4, 4), d(4, 1)));
    expect(r.facts).toEqual(['Magic Missile uses a level 1 slot (3 of 4 left).', 'Magic Missile strikes Goblin without a roll: 12 force damage.', 'Goblin at 0 HP: dies.', 'No foes are left standing.']);
    expect(r.character.spellSlots![0].used).toBe(1);
  });

  it('Fire Bolt is a spell attack from the player\'s roll; cantrips cost no slot', () => {
    const r = resolveSpell(wizard, world(['Ogre']), { skill: 'Fire Bolt', dc: 10, reason: '', kind: 'spell', spell: 'Fire Bolt' }, 'full5e', seq(d(10, 6), d(20, 1)), 12, 17);
    expect(r.facts[0]).toBe('Fire Bolt: spell attack 17 vs AC 11 (Ogre): HIT. 6 fire damage.');
    expect(r.character.spellSlots).toBeUndefined();
    expect(planFor(wizard, { skill: 'Fire Bolt', dc: 10, reason: '', kind: 'spell', spell: 'Fire Bolt' }, 'full5e')?.formula).toBe('1d20+5');
    expect(planFor(wizard, { skill: 'Magic Missile', dc: 10, reason: '', kind: 'spell', spell: 'Magic Missile' }, 'full5e')).toBeNull();
  });
});

describe('rests and reported changes', () => {
  it('long rest restores HP and slots; no rest with foes around', () => {
    const tired = { ...wizard, hp: 3, spellSlots: [{ level: 1, max: 4, used: 3 }, { level: 2, max: 2, used: 2 }] };
    const r = rest(tired, world(), 'long');
    expect(r.character.hp).toBe(18);
    expect(r.character.spellSlots!.every((s) => s.used === 0)).toBe(true);
    expect(rest(tired, world(['Goblin']), 'long').fact).toBe('No long rest while foes are in the scene.');
  });

  it('does not add a foe again when the model copies the state block name', () => {
    const w = world(['Kobold x2']);
    const r = addFoes(w.foes!, ['Kobold 1 (7/7 HP)', 'Kobold 2 (7/7 HP)', 'Human Scout (14/14 HP)'], 3);
    expect(r.foes.map((f) => f.name)).toEqual(['Kobold 1', 'Kobold 2', 'Human Scout']);
  });

  it('Sleep and Hold Person stop a foe acting until damage or a save ends them', () => {
    const caster = { ...wizard, spells: [...wizard.spells, 'Sleep', 'Hold Person'] };
    const sleep = resolveSpell(caster, world(['Goblin']), { skill: 'Sleep', dc: 10, reason: '', kind: 'spell', spell: 'Sleep', target: 'Goblin' }, 'full5e', seq(d(20, 2)));
    expect(sleep.facts.join(' ')).toMatch(/FAILS, the spell takes hold; Goblin is asleep\. Goblin is asleep and does nothing\./);
    expect(sleep.world.foes![0].condition?.name).toBe('asleep');
    expect(stateBlock(caster, sleep.world, 'full5e')).toMatch(/Goblin \(10\/10 HP, asleep\)/);
    // Damage wakes it, and it strikes back the same round.
    const bolt = resolveSpell(caster, sleep.world, { skill: 'Fire Bolt', dc: 10, reason: '', kind: 'spell', spell: 'Fire Bolt', target: 'Goblin' }, 'full5e', seq(d(10, 3), d(20, 1)), 15, 18);
    expect(bolt.facts.join(' ')).toMatch(/Goblin is no longer asleep\. Goblin attacks with Scimitar/);
    expect(bolt.world.foes![0].condition).toBeUndefined();
    // Hold Person: the foe skips its turn, then saves at the end of it.
    const hold = resolveSpell(caster, world(['Goblin']), { skill: 'Hold Person', dc: 10, reason: '', kind: 'spell', spell: 'Hold Person', target: 'Goblin' }, 'full5e', seq(d(20, 2), d(20, 20)));
    expect(hold.facts.join(' ')).toMatch(/Goblin is paralyzed and does nothing\. Goblin tries to break free \(WIS save \d+ vs DC 13\): no longer paralyzed\./);
    expect(hold.world.foes![0].condition).toBeUndefined();
    // The narrator cannot have a sleeping foe walk off.
    const gone = applyReported(caster, sleep.world, { foesGone: ['Goblin'] }, 'full5e', seq());
    expect(gone.world.foes).toHaveLength(1);
    expect(gone.refused[0]).toBe('Goblin left the fight while asleep');
  });

  it('ignores HP changes in a fight, caps them outside, and heals potions by their dice', () => {
    const inFight = applyReported(fighter, world(['Goblin']), { hpDelta: -12 }, 'full5e', seq());
    expect(inFight.delta?.hpDelta).toBe(0);
    expect(inFight.refused[0]).toMatch(/during a fight/);
    expect(applyReported(fighter, world(), { hpDelta: -40 }, 'full5e', seq()).delta?.hpDelta).toBe(-14);
    const hurt = { ...fighter, hp: 10 };
    const drank = applyReported(hurt, world(), { itemsLost: ['Healing Potion'], hpDelta: 20 }, 'full5e', seq(d(4, 3), d(4, 2)));
    expect(drank.character.hp).toBe(17);
    expect(drank.delta?.hpDelta).toBe(0);
    expect(applyReported(fighter, world(), { itemsLost: ['Magic Lamp'] }, 'full5e', seq()).delta?.itemsLost).toEqual([]);
  });

  it('does not drink a second potion or rest twice when the engine already did it this turn', () => {
    const hurt = { ...fighter, hp: 10 };
    const r = applyReported(hurt, world(), { itemsLost: ['Healing Potion'], hpDelta: 8, rest: 'short' }, 'full5e', seq(), { potion: true, rest: true });
    expect(r.character).toBe(hurt);
    expect(r.delta?.itemsLost).toEqual([]);
    expect(r.delta?.hpDelta).toBe(0);
    expect(r.delta?.rest).toBeUndefined();
    expect(r.refused).toEqual(['potion already drunk by the engine this turn', 'rest already taken by the engine this turn']);
  });

  it('in a fight the engine settled, only the dice remove foes', () => {
    const w = world(['Goblin x2']);
    const r = applyReported(fighter, w, { foesGone: ['Goblin 1'] }, 'full5e', seq(), { fight: true });
    expect(r.world.foes).toHaveLength(2);
    expect(r.refused).toEqual(['Goblin 1 removed mid-fight (the dice decide who falls)']);
    // Outside a settled fight (they flee after a parley), they may go.
    expect(applyReported(fighter, w, { foesGone: ['Goblin 1'] }, 'full5e', seq()).world.foes).toHaveLength(1);
  });

  it('keeps foes, who is present, flags and time', () => {
    const r = applyReported(fighter, world(), { foesAppear: ['Bandit x2'], npcsPresent: ['Mara (Friendly)', 'Old Tom'], flagsSet: ['Promised to find Mara\'s brother'], timeOfDay: 'sunset' }, 'full5e', seq());
    expect(r.world.foes!.map((f) => f.name)).toEqual(['Bandit 1', 'Bandit 2']);
    expect(r.notes[0]).toBe('Bandit 1 joins the fight (AC 12, 11 HP).');
    expect(r.world.npcsPresent).toEqual([{ name: 'Mara', attitude: 'friendly' }, { name: 'Old Tom' }]);
    expect(r.world.questFlags).toEqual(['promised_to_find_mara_s_brother']);
    expect(r.world.timeOfDay).toBe('Dusk');
    expect(normaliseTime('the middle of the night')).toBe('Night');
  });

  it('keeps used slots when the level changes', () => {
    const up = syncSlots({ ...wizard, level: 5, spellSlots: [{ level: 1, max: 4, used: 2 }, { level: 2, max: 2, used: 0 }] }, 'full5e');
    expect(up.spellSlots).toEqual([{ level: 1, max: 4, used: 2 }, { level: 2, max: 3, used: 0 }, { level: 3, max: 2, used: 0 }]);
    expect(syncSlots(fighter, 'full5e').spellSlots).toBeUndefined();
  });
});

describe('state block', () => {
  it('stays under 300 tokens with a busy scene', () => {
    const busy: CharacterSheet = {
      ...wizard,
      inventory: Array.from({ length: 25 }, (_, i) => ({ id: `x${i}`, name: `Curious trinket number ${i}`, type: 'misc' as const, quantity: 1 })),
      spells: ['Fire Bolt', 'Magic Missile', 'Shield', 'Sleep', 'Misty Step', 'Shatter', 'Light', 'Mage Hand', 'Fireball'],
      statusEffects: ['Poisoned', 'Frightened']
    };
    const w: GameWorldState = {
      ...world(['Goblin x4', 'Goblin boss']),
      npcsPresent: [{ name: 'Mara', attitude: 'friendly' }, { name: 'Old Tom', attitude: 'wary' }],
      questFlags: Array.from({ length: 12 }, (_, i) => `flag_number_${i}`),
      activeQuest: 'Find the miller and learn who burned the granary before the harvest festival begins in three days'
    };
    const chapter = `CURRENT CHAPTER: 2 of 5: ${'The heroes chase the smugglers through the marsh. '.repeat(10)}`;
    const block = stateBlock(busy, w, chapter, 'full5e');
    expect(estimateTokens(block)).toBeLessThan(300);
    expect(block).toContain('Spell slots: 1st 4/4, 2nd 2/2');
    expect(block).toContain('Foes: Goblin 1 (10/10 HP)');
    expect(block).toMatch(/and \d+ more/);
  });
});

describe('the GM blocks', () => {
  it('reads attacks, spells and saves from CHECK_REQUIRED', () => {
    expect(parseCheck('TYPE: attack\nSKILL: Attack\nTARGET: Goblin 1\nWEAPON: Longsword\nREASON: Strike')).toMatchObject({ kind: 'attack', target: 'Goblin 1', weapon: 'Longsword' });
    expect(parseCheck('SKILL: Fire Bolt\nSPELL: Fire Bolt\nTARGET: Ogre\nREASON: Burn it')).toMatchObject({ kind: 'spell', spell: 'Fire Bolt', target: 'Ogre' });
    expect(parseCheck('TYPE: save\nSKILL: Dexterity saving throw\nSTAT: dex\nDC: 14\nREASON: The floor gives way').kind).toBe('save');
    expect(parseCheck('SKILL: Stealth\nSTAT: dex\nDC: 13\nREASON: Sneak').kind).toBeUndefined();
  });

  it('reads the engine fields from STATE_UPDATE', () => {
    const r = parseGmReply('The goblins burst in.\n---STATE_UPDATE---\nFOES_APPEAR: ["Goblin x2"]\nNPCS_PRESENT: ["Mara (scared)"]\nFLAGS_SET: ["mill attacked"]\nTIME: night\nREST: none\n---END_STATE_UPDATE---');
    expect(r.delta).toMatchObject({ foesAppear: ['Goblin x2'], npcsPresent: ['Mara (scared)'], flagsSet: ['mill attacked'], timeOfDay: 'night' });
    expect(r.delta?.rest).toBeUndefined();
    expect(r.text).toBe('The goblins burst in.');
  });
});

describe('roll results for the narrator', () => {
  it('writes saves and checks as plain facts', () => {
    const save = resolveRoll(fighter, world(), { skill: 'Dexterity save', stat: 'dex', dc: 14, reason: 'The floor gives way', kind: 'save' }, 'full5e', 9, 10);
    expect(save.facts).toEqual(['DEX saving throw 10 vs DC 14: FAIL. (The floor gives way)']);
    expect(planFor(fighter, { skill: 'Strength save', stat: 'str', dc: 12, reason: '', kind: 'save' }, 'full5e')?.formula).toBe('1d20+5');
    const check = resolveRoll(fighter, world(), { skill: 'Stealth', stat: 'dex', dc: 13, reason: 'Sneak past' }, 'full5e', 12, 13);
    expect(resultMessage(check)).toContain('Stealth check SUCCESS (13 vs DC 13).');
  });
});

describe('foes named again', () => {
  it('does not add a foe that is already in the scene, and keeps foes out of the people present', () => {
    const w = world(['Goblin x2']);
    const r = applyReported(fighter, w, { foesAppear: ['Goblin 1', 'Goblin 2'], npcsPresent: ['Goblin 1 (hostile)', 'Mara (scared)'] }, 'full5e', seq());
    expect(r.world.foes!.map((f) => f.name)).toEqual(['Goblin 1', 'Goblin 2']);
    expect(r.world.npcsPresent).toEqual([{ name: 'Mara', attitude: 'scared' }]);
  });
});

describe('campaign run 3 fixes', () => {
  it('drops a narrator attack or spell once the foes had their turn, keeps checks', () => {
    const atk: PendingCheck = { kind: 'attack', skill: 'Attack', dc: 15, reason: 'x', target: 'Goblin 1' };
    const spell: PendingCheck = { kind: 'spell', skill: 'Sleep', spell: 'Sleep', dc: 10, reason: 'x' };
    const look: PendingCheck = { kind: 'check', skill: 'Perception', dc: 12, reason: 'spot the exit' };
    expect(narratorCheck(atk, true)).toBeNull();
    expect(narratorCheck(spell, true)).toBeNull();
    expect(narratorCheck(look, true)).toBe(look);
    expect(narratorCheck(atk, false)).toBe(atk);
  });

  it('a successful escape ends the fight; a failed flee gives the foes their turn', () => {
    const flee: PendingCheck = { kind: 'check', skill: 'Athletics', stat: 'str', dc: 12, reason: 'Get away from the fight', escape: true };
    const won = resolveRoll(fighter, world(['Goblin x2']), flee, 'full5e', 15, 18);
    expect(won.world.foes).toEqual([]);
    expect(won.facts.join(' ')).toMatch(/gets away/);
    const lost = resolveRoll(fighter, world(['Goblin x2']), flee, 'full5e', 3, 5, () => 0.5);
    expect(lost.world.foes).toHaveLength(2);
    expect(lost.facts.length).toBeGreaterThan(1);
    // A narrator check whose reason is an escape ends the fight too, without a second foe turn.
    const told = resolveRoll(fighter, world(['Watchman x2']), { kind: 'check', skill: 'Acrobatics', dc: 14, reason: 'Escape the watchmen' }, 'narrative', 20, 22);
    expect(told.world.foes).toEqual([]);
    const missed = resolveRoll(fighter, world(['Watchman x2']), { kind: 'check', skill: 'Acrobatics', dc: 14, reason: 'Escape the watchmen' }, 'narrative', 2, 4);
    expect(missed.facts).toHaveLength(1);
  });

  it('an object swung as a weapon is improvised (1d4, no proficiency), not another item', () => {
    const heiress: CharacterSheet = { ...fighter, inventory: [{ id: 'l', name: 'Grand Mirage Staff ID Lanyard', type: 'weapon', quantity: 1 }] };
    const w = heroWeapon(heiress, 'Luggage (Improvised)');
    expect(w).toMatchObject({ name: 'Luggage', dice: '1d4', improvised: true });
    expect(planWeaponAttack(heiress, 'full5e', 'Luggage (Improvised)').modifier).toBe(3);
    // A hero with a real weapon keeps it when the narrator names some object without saying improvised.
    expect(heroWeapon(fighter, 'chair').name).toBe('Rusty Longsword');
    expect(heroWeapon(fighter, 'chair (improvised)').improvised).toBe(true);
  });
});
