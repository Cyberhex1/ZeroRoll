import { describe, expect, it } from 'vitest';
import type { CharacterSheet, GameWorldState } from '../../types';
import { addFoes } from '../combat';
import { engineStep, factsBlock, intentPrompt, needsIntent, parseIntent } from '../intent';

const d = (sides: number, face: number) => (face - 1) / sides + 0.0001;
const always = (v: number) => () => v;

const fighter: CharacterSheet = {
  id: 'h', name: 'Rook', gender: 'she/her', roleClass: 'Fighter', raceOrigin: 'Human', level: 3, hp: 28, maxHp: 28, armorClass: 16, initiativeBonus: 1,
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
  inventory: [{ id: 'i1', name: 'Rusty Longsword', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'i2', name: 'Healing Potion', type: 'potion', quantity: 2 }],
  spells: [], statusEffects: [], backgroundNotes: '', gold: 10
};
const wizard: CharacterSheet = { ...fighter, name: 'Ivo', roleClass: 'Wizard', hp: 14, maxHp: 18, armorClass: 12, stats: { ...fighter.stats, int: 16 }, spells: ['Fire Bolt', 'Magic Missile', 'Sleep'] };
const world = (foes: string[] = [], npcs: string[] = []): GameWorldState => ({
  currentLocation: 'The Old Mill', timeOfDay: 'Dusk', activeQuest: 'Find the miller', dangerLevel: 'Moderate', customNotes: '',
  foes: addFoes([], foes, 3).foes, npcsPresent: npcs.map((name) => ({ name }))
});

describe('intent parsing', () => {
  it('keeps valid fields and turns junk into a plain action', () => {
    expect(parseIntent({ action: 'attack', target: 'Goblin 1', clear: true })).toMatchObject({ action: 'attack', target: 'Goblin 1', clear: true });
    expect(parseIntent({ action: 'dance', clear: true }).action).toBe('other');
    expect(parseIntent('nonsense')).toMatchObject({ action: 'other', clear: true });
  });
  it('never stalls the player without a question', () => {
    expect(parseIntent({ action: 'other', clear: false }).clear).toBe(true);
    expect(parseIntent({ action: 'other', clear: false, question: 'What do you do?' })).toMatchObject({ clear: false, question: 'What do you do?' });
  });
  it('defaults a rest to short', () => {
    expect(parseIntent({ action: 'rest', clear: true }).rest).toBe('short');
  });
  it('lists the scene for the model', () => {
    const p = intentPrompt(wizard, world(['Goblin x2'], ['Mara the miller']), 'fire bolt him');
    expect(p).toContain('Foes in the scene: Goblin 1, Goblin 2');
    expect(p).toContain('People in the scene: Mara the miller');
    expect(p).toContain('Hero spells: Fire Bolt, Magic Missile, Sleep');
    expect(p.endsWith('Player message: fire bolt him')).toBe(true);
  });
});

describe('when to ask the model', () => {
  it('skips plain talk outside a fight', () => {
    expect(needsIntent('I ask Mara about the mill', fighter, world())).toBe(false);
    expect(needsIntent('I swing at the bandit', fighter, world())).toBe(true);
    expect(needsIntent('magic missile!', wizard, world())).toBe(true);
    expect(needsIntent('I ask him to surrender', fighter, world(['Bandit']))).toBe(true);
  });
});

describe('engine step', () => {
  it('opens the roll card for an attack, with no narration', () => {
    const s = engineStep(parseIntent({ action: 'attack', target: 'goblin 2', clear: true }), fighter, world(['Goblin x2']), 'full5e');
    expect(s.kind).toBe('roll');
    if (s.kind === 'roll') expect(s.check).toMatchObject({ kind: 'attack', target: 'Goblin 2', dc: 15 });
  });
  it('makes someone hostile when the hero attacks them', () => {
    const s = engineStep(parseIntent({ action: 'attack', target: 'the guard', clear: true }), fighter, world([], ['Guard']), 'full5e');
    expect(s.kind).toBe('roll');
    if (s.kind === 'roll') {
      expect(s.world.foes?.[0].name).toBe('Guard');
      expect(s.world.npcsPresent).toEqual([]);
      expect(s.notes[0]).toMatch(/Guard turns hostile/);
      expect(s.check.weapon).toBeUndefined();
    }
  });
  it('keeps an unarmed strike unarmed', () => {
    const s = engineStep(parseIntent({ action: 'attack', target: 'Goblin', weapon: 'unarmed', clear: true }), fighter, world(['Goblin']), 'full5e');
    expect(s.kind === 'roll' && s.check.weapon).toBe('unarmed');
  });
  it('asks who when several foes could be meant and none is named', () => {
    const s = engineStep(parseIntent({ action: 'attack', target: 'the wizard', clear: true }), fighter, world(['Goblin x2']), 'full5e');
    expect(s.kind).toBe('clarify');
  });
  it('refuses a spell the hero does not know, and rolls one they do', () => {
    expect(engineStep(parseIntent({ action: 'cast', spell: 'Fireball', target: 'Goblin 1', clear: true }), wizard, world(['Goblin']), 'full5e').kind).toBe('clarify');
    const s = engineStep(parseIntent({ action: 'cast', spell: 'fire bolt', target: 'Goblin', clear: true }), wizard, world(['Goblin']), 'full5e');
    expect(s.kind).toBe('roll');
    if (s.kind === 'roll') expect(s.check).toMatchObject({ kind: 'spell', spell: 'Fire Bolt', target: 'Goblin' });
  });
  it('drinks a potion in code, uses one up, and foes get their turn', () => {
    const hurt = { ...fighter, hp: 10 };
    const s = engineStep(parseIntent({ action: 'use_item', item: 'healing potion', clear: true }), hurt, world(['Goblin']), 'full5e', always(d(20, 2)));
    expect(s.kind).toBe('narrate');
    if (s.kind === 'narrate') {
      expect(s.character.hp).toBeGreaterThan(10);
      expect(s.character.inventory.find((i) => i.id === 'i2')?.quantity).toBe(1);
      expect(s.facts[0]).toMatch(/Healing Potion heals/);
      expect(s.facts[1]).toMatch(/Goblin attacks .*MISS/);
    }
  });
  it('lets the hero talk during a fight without being hit', () => {
    const s = engineStep(parseIntent({ action: 'talk', target: 'Goblin', clear: true }), fighter, world(['Goblin']), 'full5e', always(0.99));
    expect(s).toMatchObject({ kind: 'narrate', facts: [] });
  });
  it('lets foes strike when the hero runs', () => {
    const s = engineStep(parseIntent({ action: 'move', clear: true }), fighter, world(['Goblin']), 'full5e', always(0.99));
    expect(s.kind).toBe('narrate');
    if (s.kind === 'narrate') {
      expect(s.facts[0]).toMatch(/HIT/);
      expect(s.character.hp).toBeLessThan(fighter.hp);
    }
  });
  it('rests only when no foes are near', () => {
    const tired = { ...fighter, hp: 5 };
    const calm = engineStep(parseIntent({ action: 'rest', rest: 'long', clear: true }), tired, world(), 'full5e');
    expect(calm.kind === 'narrate' && calm.character.hp).toBe(28);
    const fight = engineStep(parseIntent({ action: 'rest', rest: 'long', clear: true }), tired, world(['Goblin']), 'full5e', always(d(20, 1)));
    expect(fight.kind === 'narrate' && fight.facts[0]).toMatch(/No long rest/);
  });
  it('passes a clarifying question through', () => {
    expect(engineStep(parseIntent({ action: 'other', clear: false, question: 'What do you do?' }), fighter, world(), 'narrative')).toEqual({ kind: 'clarify', question: 'What do you do?' });
  });
  it('formats facts for the narrator', () => {
    expect(factsBlock([])).toBe('');
    expect(factsBlock(['Goblin attacks: MISS.'])).toContain('- Goblin attacks: MISS.');
  });
});

describe('flee', () => {
  it('rolls a getaway check in a fight and narrates outside one', () => {
    const s = engineStep(parseIntent({ action: 'flee', clear: true }), fighter, world(['Goblin x3']), 'full5e');
    expect(s.kind).toBe('roll');
    if (s.kind === 'roll') expect(s.check).toMatchObject({ escape: true, dc: 14 });
    expect(engineStep(parseIntent({ action: 'flee', clear: true }), fighter, world(), 'full5e').kind).toBe('narrate');
  });
});
