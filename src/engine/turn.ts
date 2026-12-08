/**
 * The engine's side of a rolled turn: how a pending check is rolled (ability check, saving
 * throw, attack or spell) and what the roll caused, as new state plus fact lines the
 * narrator receives. The play screen calls these; the model only narrates the facts.
 */
import type { CharacterSheet, GameWorldState, PendingCheck } from '../types';
import { Ability, ABILITIES, RulesMode, abilityForCheck, checkOutcome, planCheck } from '../dnd/rules';
import { Rand } from './dice';
import { Resolution, planSave, planSpellAttack, planWeaponAttack, resolveSpell, resolveWeaponAttack, spellNeedsRoll } from './combat';

export interface RollPlan {
  formula: string;
  modifier: number;
  breakdown: string;
  roll: 'normal' | 'advantage' | 'disadvantage';
  /** What the roll screen calls it, e.g. "Attack on Goblin 1 (Shortsword)". */
  label: string;
}

const saveAbility = (check: PendingCheck): Ability => {
  const s = (check.stat ?? '').toLowerCase().slice(0, 3) as Ability;
  return ABILITIES.includes(s) ? s : abilityForCheck(check.skill, check.stat);
};

/** How the hero rolls this check, or null when no d20 is needed (death saves are separate; most spells roll themselves). */
export function planFor(c: CharacterSheet, check: PendingCheck, mode: RulesMode): RollPlan | null {
  const asked = mode === 'full5e' ? check.roll ?? 'normal' : 'normal';
  switch (check.kind) {
    case 'death_save':
      return null;
    case 'attack': {
      const p = planWeaponAttack(c, mode, check.weapon, asked);
      return { ...p, label: `Attack${check.target ? ` on ${check.target}` : ''} (${p.weapon.name})` };
    }
    case 'spell': {
      const name = check.spell || check.skill;
      if (!spellNeedsRoll(name)) return null;
      const p = planSpellAttack(c, mode, asked);
      return { ...p, label: `${name}${check.target ? ` at ${check.target}` : ''}` };
    }
    case 'save': {
      const ab = saveAbility(check);
      const p = planSave(c, ab, mode);
      return { ...p, roll: p.roll, label: `${ab.toUpperCase()} saving throw (DC ${check.dc})` };
    }
    default: {
      const p = planCheck(c, check.skill, check.stat, mode, asked);
      return { formula: p.formula, modifier: p.modifier, breakdown: p.breakdown, roll: asked, label: `${check.skill} check (DC ${check.dc})` };
    }
  }
}

export interface RollResult extends Resolution {
  /** The heading of the result message, e.g. "Attack on Goblin 1". */
  title: string;
}

/**
 * What a roll caused. `natural` and `total` are the d20 the player rolled (absent for spells
 * that roll themselves). Checks and saves change no state; attacks and spells do.
 */
export function resolveRoll(c: CharacterSheet, world: GameWorldState, check: PendingCheck, mode: RulesMode, natural?: number, total?: number, rand: Rand = Math.random): RollResult {
  switch (check.kind) {
    case 'attack':
      return { title: `Attack${check.target ? ` on ${check.target}` : ''}`, ...resolveWeaponAttack(c, world, check, natural ?? 10, total ?? 10, mode, rand) };
    case 'spell':
      return { title: `Cast ${check.spell || check.skill}`, ...resolveSpell(c, world, check, mode, rand, natural, total) };
    case 'save': {
      const ab = saveAbility(check);
      const ok = (total ?? 0) >= check.dc;
      return { title: `${ab.toUpperCase()} saving throw`, character: c, world, downed: false, facts: [`${ab.toUpperCase()} saving throw ${total} vs DC ${check.dc}: ${ok ? 'SUCCESS' : 'FAIL'}.${check.reason ? ` (${check.reason})` : ''}`] };
    }
    default: {
      const o = checkOutcome(total ?? 0, check.dc, natural);
      return { title: `${check.skill} check`, character: c, world, downed: false, facts: [`${check.skill} check ${o.text.replace('FAILURE', 'FAIL')}.${check.reason ? ` (${check.reason})` : ''}`] };
    }
  }
}

/** The message the narrator gets after a roll: the facts, and the rule that the story must match them. */
export function resultMessage(r: RollResult): string {
  return `🎲 [RESULT: ${r.title}]\n${r.facts.join('\n')}\n\nNarrate exactly this outcome and its immediate consequences. Do not change who hit or missed, the damage, or whether the roll succeeded. Tell it as story: no numbers, HP or dice in the text.`;
}
