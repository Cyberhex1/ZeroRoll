/**
 * Item 3 of the local-model plan: a short intent call before narration.
 *
 * The model only reads what the player meant (attack, cast, drink a potion, rest, talk...).
 * The engine then decides what happens: it opens the roll card for an attack or spell
 * without a narration call, resolves potions and rests in code, lets foes take their turn
 * when the hero does something else in a fight, or asks a short question when the message
 * can't be read. Everything here is pure and tested; the model call lives in geminiService.
 */
import type { CharacterSheet, GameWorldState, PendingCheck } from '../types';
import type { RulesMode } from '../dnd/rules';
import { addFoes, drinkPotion, findFoe, foesAct, knowsSpell, rest } from './combat';
import { potionHealing, spellFor, weaponFor } from './srd';
import type { Rand } from './dice';

export const INTENT_ACTIONS = ['attack', 'cast', 'flee', 'check', 'use_item', 'rest', 'talk', 'move', 'look', 'other'] as const;
export type IntentAction = (typeof INTENT_ACTIONS)[number];

export interface Intent {
  action: IntentAction;
  target?: string;
  weapon?: string;
  spell?: string;
  item?: string;
  rest?: 'short' | 'long';
  /** False when the message can't be read as an action; `question` then asks the player. */
  clear: boolean;
  question?: string;
}

/** Gemini responseSchema (OpenAPI subset) for the intent reply. */
export const INTENT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: [...INTENT_ACTIONS] },
    target: { type: 'string' },
    weapon: { type: 'string' },
    spell: { type: 'string' },
    item: { type: 'string' },
    rest: { type: 'string', enum: ['short', 'long'] },
    clear: { type: 'boolean' },
    question: { type: 'string' }
  },
  required: ['action', 'clear']
};

export const INTENT_SYSTEM = `You read one message from a player in a tabletop role-playing game and say what the hero is trying to do. You never tell the story.
Reply with one JSON object:
{"action": one of "attack" | "cast" | "flee" | "check" | "use_item" | "rest" | "talk" | "move" | "look" | "other",
 "target": who or what the action is aimed at, using a name from the scene when one fits,
 "weapon": the weapon named, if any,
 "spell": the spell named, if any (use the spell's name from the hero's list),
 "item": the item used, if any,
 "rest": "short" or "long" for a rest,
 "clear": true or false,
 "question": only when clear is false: one short question to the player}
Rules:
- attack: the hero strikes, shoots or throws a weapon at someone. Threats, shoves to get past, and drawing a weapon are not attacks.
- cast: the hero casts a spell from their list. A spell they don't have is still "cast"; the game handles it.
- flee: the hero runs from the foes, escapes or breaks away from a fight.
- check: something risky that isn't a fight, such as sneaking, climbing, lying, picking a lock or searching.
- use_item: drinking, eating, reading or using an item from the inventory.
- Several actions in one message are still clear: read the FIRST one that needs dice (an attack, a spell aimed at someone, a potion, a risky move); the story tells the rest. Shield is a reaction, so "Shield, then Fire Bolt" is the Fire Bolt.
- If the target is not named, pick the foe the player describes (the wounded one, the nearest one); if nothing tells them apart, use the first foe listed.
- clear is false only when you can't tell what the hero does at all (for example "hmm" or "what?"). A short or casual message is still clear. A question is at most 12 words.
Examples:
"I drink my potion, then shove the goblin back" -> {"action":"use_item","item":"Healing Potion","clear":true}
"I cast Shield and then Fire Bolt the kobold" -> {"action":"cast","spell":"Fire Bolt","target":"Kobold 1","clear":true}
"I slash the wounded one's legs, then hit the other" -> {"action":"attack","target":"Goblin 2","clear":true} (Goblin 2 was the wounded foe)
"I slash at the nearest goblin" -> {"action":"attack","target":"Goblin 1","clear":true}
"fire bolt the cultist" -> {"action":"cast","spell":"Fire Bolt","target":"Cultist","clear":true}
"I drink a healing potion" -> {"action":"use_item","item":"Potion of Healing","clear":true}
"we make camp for the night" -> {"action":"rest","rest":"long","clear":true}
"I ask the innkeeper about the mill" -> {"action":"talk","target":"innkeeper","clear":true}
"I hide behind the crates" -> {"action":"check","clear":true}
"I bolt for the door and lose them in the alleys" -> {"action":"flee","clear":true}
"uh" -> {"action":"other","clear":false,"question":"What does your hero do?"}`;

/** The user message for the intent call: the scene in a few lines, then the player's words. */
export function intentPrompt(c: CharacterSheet, world: Partial<GameWorldState> | undefined, text: string, lastGm?: string): string {
  const foes = (world?.foes ?? []).map((f) => `${f.name}${f.hp < f.maxHp ? ' (wounded)' : ''}${f.condition ? ` (${f.condition.name})` : ''}`);
  const people = (world?.npcsPresent ?? []).map((n) => n.name);
  const weapons = (c.inventory ?? []).filter((i) => i.type === 'weapon' || weaponFor(i.name)).map((i) => i.name);
  const items = (c.inventory ?? []).filter((i) => !weapons.includes(i.name)).map((i) => i.name);
  return [
    lastGm ? `Last thing the narrator said: ${lastGm.replace(/\s+/g, ' ').slice(-400)}` : '',
    `Foes in the scene: ${foes.join(', ') || 'none'}`,
    `People in the scene: ${people.join(', ') || 'none'}`,
    `Hero weapons: ${weapons.join(', ') || 'none'}`,
    `Hero spells: ${(c.spells ?? []).join(', ') || 'none'}`,
    `Hero items: ${items.slice(0, 12).join(', ') || 'none'}`,
    '',
    `Player message: ${text}`
  ].filter((l, i) => l || i > 0).join('\n');
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : undefined);

/** Validates a raw intent reply. Anything unusable becomes a plain "other" (narrate as before). */
export function parseIntent(raw: unknown): Intent {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const action = INTENT_ACTIONS.includes(o.action as IntentAction) ? (o.action as IntentAction) : 'other';
  const question = str(o.question);
  // A "not clear" with no question is treated as clear: never stall the player without a reason.
  const clear = o.clear === false && !!question ? false : true;
  return {
    action,
    target: str(o.target),
    weapon: str(o.weapon),
    spell: str(o.spell),
    item: str(o.item),
    rest: o.rest === 'short' || o.rest === 'long' ? o.rest : action === 'rest' ? 'short' : undefined,
    clear,
    ...(clear ? {} : { question })
  };
}

/** What the engine does with an intent before (or instead of) narration. */
export type EngineStep =
  /** Ask the player; no narration call. */
  | { kind: 'clarify'; question: string }
  /** Open the roll card for this check; no narration call until it is rolled. */
  | { kind: 'roll'; check: PendingCheck; character: CharacterSheet; world: GameWorldState; notes: string[] }
  /** Narrate, with these engine facts (foes' turn, a potion, a rest) as true. */
  | { kind: 'narrate'; character: CharacterSheet; world: GameWorldState; facts: string[] };

const FIGHT_FREE: IntentAction[] = ['talk', 'look'];

/**
 * Decides the engine's part of a turn from the player's intent.
 * Only D&D-mode campaigns call this; `mode` picks full 5e or narrative dice.
 */
export function engineStep(intent: Intent, c: CharacterSheet, world0: GameWorldState, mode: RulesMode, rand: Rand = Math.random): EngineStep {
  if (!intent.clear && intent.question) return { kind: 'clarify', question: intent.question };
  let world = world0;
  let hero = c;
  const facts: string[] = [];
  const foes = world.foes ?? [];

  switch (intent.action) {
    case 'attack': {
      let foe = findFoe(foes, intent.target);
      const notes: string[] = [];
      if (!foe && intent.target && !foes.length) {
        // Attacking someone who wasn't a foe starts a fight: they get stats now.
        const name = intent.target.replace(/^(the|a|an)\s+/i, '').replace(/\b\w/g, (m) => m.toUpperCase());
        const added = addFoes([], [name], c.level || 1);
        if (added.added.length) {
          world = { ...world, foes: added.foes, npcsPresent: (world.npcsPresent ?? []).filter((n) => !n.name.toLowerCase().startsWith(name.toLowerCase())) };
          foe = added.added[0];
          notes.push(`${foe.name} turns hostile (AC ${foe.ac}, ${foe.hp} HP).`);
        }
      }
      if (!foe) {
        if (!foes.length) return { kind: 'narrate', character: hero, world, facts };
        return { kind: 'clarify', question: `Who do you attack? ${foes.map((f) => f.name).join(', ')}.` };
      }
      // heroWeapon (combat.ts) reads "unarmed" and "fist" as an unarmed strike.
      const weapon = intent.weapon && (weaponFor(intent.weapon) || /unarmed|fist|punch|kick/i.test(intent.weapon)) ? intent.weapon : undefined;
      return {
        kind: 'roll',
        character: hero,
        world,
        notes,
        check: { kind: 'attack', skill: 'Attack', dc: foe.ac, reason: `Attack ${foe.name}`, target: foe.name, ...(weapon ? { weapon } : {}) }
      };
    }
    case 'cast': {
      const spell = intent.spell;
      if (!spell) return { kind: 'clarify', question: `Which spell? ${(c.spells ?? []).join(', ') || 'Your hero has no spells.'}` };
      if (!knowsSpell(c, spell)) {
        // Narrative campaigns with free-form magic keep working: only known SRD spells are refused.
        if (spellFor(spell) || mode === 'full5e') {
          return { kind: 'clarify', question: `${c.name || 'Your hero'} doesn't know ${spell}. ${(c.spells ?? []).length ? `Known spells: ${(c.spells ?? []).join(', ')}.` : 'They have no spells.'}` };
        }
        break;
      }
      const rule = spellFor(spell);
      if (!rule) break; // A spell the engine has no rule for is narrated as before.
      const needsFoe = rule.kind === 'attack' || rule.kind === 'save' || rule.kind === 'auto';
      const foe = needsFoe ? findFoe(foes, intent.target) : undefined;
      if (needsFoe && !foe) {
        if (!foes.length) break;
        return { kind: 'clarify', question: `Cast ${rule.name} at whom? ${foes.map((f) => f.name).join(', ')}.` };
      }
      return {
        kind: 'roll',
        character: hero,
        world,
        notes: [],
        check: { kind: 'spell', skill: rule.name, spell: rule.name, dc: foe?.ac ?? 10, reason: `Cast ${rule.name}${foe ? ` at ${foe.name}` : ''}`, ...(foe ? { target: foe.name } : {}) }
      };
    }
    case 'flee': {
      if (!foes.length) break;
      // Getting away is a contest the engine rolls: success ends the fight, failure gives the foes their turn.
      const str = c.stats?.str ?? 10;
      const dex = c.stats?.dex ?? 10;
      const athletic = str > dex;
      return {
        kind: 'roll',
        character: hero,
        world,
        notes: [],
        check: { kind: 'check', skill: athletic ? 'Athletics' : 'Acrobatics', stat: athletic ? 'str' : 'dex', dc: foes.length > 2 ? 14 : 12, reason: 'Get away from the fight', escape: true }
      };
    }
    case 'use_item': {
      const item = (c.inventory ?? []).find((i) => intent.item && i.name.toLowerCase().includes(intent.item.toLowerCase().replace(/^(a|an|the|my)\s+/, '')))
        ?? (intent.item && /potion|healing/i.test(intent.item) ? (c.inventory ?? []).find((i) => potionHealing(i.name)) : undefined);
      if (item && potionHealing(item.name)) {
        const drunk = drinkPotion(hero, item.name, rand);
        if (drunk) {
          const inventory = (hero.inventory ?? [])
            .map((i) => (i.id === item.id ? { ...i, quantity: i.quantity - 1 } : i))
            .filter((i) => i.quantity > 0);
          hero = { ...drunk.character, inventory };
          facts.push(drunk.fact);
        }
      } else if (intent.item && /potion/i.test(intent.item) && !item) {
        return { kind: 'clarify', question: `${c.name || 'Your hero'} has no ${intent.item}. What do they do instead?` };
      }
      break;
    }
    case 'rest': {
      const r = rest(hero, world, intent.rest ?? 'short');
      if (!foes.length) {
        hero = r.character;
        world = r.world;
      }
      facts.push(r.fact);
      break;
    }
  }

  // Anything but an attack or spell during a fight gives the foes their turn.
  // Talking and looking around are free, so a parley doesn't cost HP.
  if ((world.foes ?? []).length && !FIGHT_FREE.includes(intent.action) && hero.hp > 0) {
    const turn = foesAct(hero, world, mode, rand);
    hero = turn.character;
    world = turn.world;
    facts.push(...turn.facts);
  }
  return { kind: 'narrate', character: hero, world, facts };
}

/** The block the narrator gets with the player's message when the engine already decided things. */
export function factsBlock(facts: string[]): string {
  if (!facts.length) return '';
  return `ENGINE RESULTS THIS TURN (true; narrate exactly these, as story, with no numbers):\n${facts.map((f) => `- ${f}`).join('\n')}`;
}

const ACTION_WORDS = /\b(attack|strike|stab|slash|swing|shoot|fire|throw|hit|punch|kick|smite|cast|spell|cantrip|drink|quaff|potion|eat|use|read|rest|camp|sleep|nap|charge|lunge|cut|bash|smash|fight|kill)\b/i;

/**
 * Whether a message is worth an intent call. Code answers first (AGENTS.md: no AI call that
 * code can avoid): with no foes in the scene, only messages with fight, spell, item or rest
 * words, or a spell name the hero knows, go to the model. Everything else narrates as before.
 */
export function needsIntent(text: string, c: CharacterSheet, world?: Partial<GameWorldState>): boolean {
  if ((world?.foes ?? []).length) return true;
  if (ACTION_WORDS.test(text)) return true;
  const lower = text.toLowerCase();
  return (c.spells ?? []).some((s) => s.length > 3 && lower.includes(s.toLowerCase()));
}
