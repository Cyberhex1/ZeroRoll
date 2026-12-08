/**
 * Rules data the engine needs, after the D&D 5e System Reference Document 5.2.1 (CC-BY-4.0):
 * weapons, a short list of common spells, spell slot tables, class saving throws and a small
 * set of creatures. Numbers were written from the SRD's tables; where a creature is not in the
 * table, a threat tier gives it sensible stats so every foe still has AC, HP and an attack.
 */
import type { Ability } from '../dnd/rules';

/* --------------------------------- weapons -------------------------------- */

export interface Weapon {
  name: string;
  /** Damage dice, e.g. "1d8" or "2d6". */
  dice: string;
  type: 'slashing' | 'piercing' | 'bludgeoning';
  /** Finesse: the better of STR and DEX. */
  finesse?: boolean;
  ranged?: boolean;
  /** An object used as a weapon (5e improvised weapon): 1d4, no proficiency. */
  improvised?: boolean;
}

/** Keyed by the word that names the weapon in an item name ("Rusty Longsword" → longsword). Longest keys are matched first. */
export const WEAPONS: Record<string, Weapon> = {
  club: { name: 'Club', dice: '1d4', type: 'bludgeoning' },
  dagger: { name: 'Dagger', dice: '1d4', type: 'piercing', finesse: true },
  knife: { name: 'Knife', dice: '1d4', type: 'piercing', finesse: true },
  greatclub: { name: 'Greatclub', dice: '1d8', type: 'bludgeoning' },
  handaxe: { name: 'Handaxe', dice: '1d6', type: 'slashing' },
  javelin: { name: 'Javelin', dice: '1d6', type: 'piercing' },
  'light hammer': { name: 'Light Hammer', dice: '1d4', type: 'bludgeoning' },
  mace: { name: 'Mace', dice: '1d6', type: 'bludgeoning' },
  quarterstaff: { name: 'Quarterstaff', dice: '1d6', type: 'bludgeoning' },
  staff: { name: 'Staff', dice: '1d6', type: 'bludgeoning' },
  sickle: { name: 'Sickle', dice: '1d4', type: 'slashing' },
  spear: { name: 'Spear', dice: '1d6', type: 'piercing' },
  dart: { name: 'Dart', dice: '1d4', type: 'piercing', finesse: true, ranged: true },
  'light crossbow': { name: 'Light Crossbow', dice: '1d8', type: 'piercing', ranged: true },
  shortbow: { name: 'Shortbow', dice: '1d6', type: 'piercing', ranged: true },
  sling: { name: 'Sling', dice: '1d4', type: 'bludgeoning', ranged: true },
  battleaxe: { name: 'Battleaxe', dice: '1d8', type: 'slashing' },
  axe: { name: 'Axe', dice: '1d8', type: 'slashing' },
  flail: { name: 'Flail', dice: '1d8', type: 'bludgeoning' },
  glaive: { name: 'Glaive', dice: '1d10', type: 'slashing' },
  greataxe: { name: 'Greataxe', dice: '1d12', type: 'slashing' },
  greatsword: { name: 'Greatsword', dice: '2d6', type: 'slashing' },
  halberd: { name: 'Halberd', dice: '1d10', type: 'slashing' },
  lance: { name: 'Lance', dice: '1d10', type: 'piercing' },
  longsword: { name: 'Longsword', dice: '1d8', type: 'slashing' },
  maul: { name: 'Maul', dice: '2d6', type: 'bludgeoning' },
  morningstar: { name: 'Morningstar', dice: '1d8', type: 'piercing' },
  pike: { name: 'Pike', dice: '1d10', type: 'piercing' },
  rapier: { name: 'Rapier', dice: '1d8', type: 'piercing', finesse: true },
  scimitar: { name: 'Scimitar', dice: '1d6', type: 'slashing', finesse: true },
  shortsword: { name: 'Shortsword', dice: '1d6', type: 'piercing', finesse: true },
  katana: { name: 'Katana', dice: '1d8', type: 'slashing' },
  sword: { name: 'Sword', dice: '1d8', type: 'slashing' },
  trident: { name: 'Trident', dice: '1d8', type: 'piercing' },
  warhammer: { name: 'Warhammer', dice: '1d8', type: 'bludgeoning' },
  'war pick': { name: 'War Pick', dice: '1d8', type: 'piercing' },
  hammer: { name: 'Hammer', dice: '1d8', type: 'bludgeoning' },
  whip: { name: 'Whip', dice: '1d4', type: 'slashing', finesse: true },
  'hand crossbow': { name: 'Hand Crossbow', dice: '1d6', type: 'piercing', ranged: true },
  'heavy crossbow': { name: 'Heavy Crossbow', dice: '1d10', type: 'piercing', ranged: true },
  crossbow: { name: 'Crossbow', dice: '1d8', type: 'piercing', ranged: true },
  longbow: { name: 'Longbow', dice: '1d8', type: 'piercing', ranged: true },
  bow: { name: 'Bow', dice: '1d6', type: 'piercing', ranged: true },
  musket: { name: 'Musket', dice: '1d12', type: 'piercing', ranged: true },
  rifle: { name: 'Rifle', dice: '1d12', type: 'piercing', ranged: true },
  pistol: { name: 'Pistol', dice: '1d10', type: 'piercing', ranged: true },
  gun: { name: 'Gun', dice: '1d10', type: 'piercing', ranged: true },
  revolver: { name: 'Revolver', dice: '1d10', type: 'piercing', ranged: true },
  blade: { name: 'Blade', dice: '1d6', type: 'slashing', finesse: true },
  crowbar: { name: 'Crowbar', dice: '1d6', type: 'bludgeoning' },
  bat: { name: 'Bat', dice: '1d6', type: 'bludgeoning' },
  machete: { name: 'Machete', dice: '1d6', type: 'slashing' }
};

/** An unarmed strike: 1 + STR modifier bludgeoning damage. */
export const UNARMED: Weapon = { name: 'Unarmed Strike', dice: '1', type: 'bludgeoning' };

const WEAPON_KEYS = Object.keys(WEAPONS).sort((a, b) => b.length - a.length);

/** The weapon an item name refers to, or null when it names none. */
export function weaponFor(itemName: string): Weapon | null {
  const n = ` ${itemName.toLowerCase().replace(/[^a-z ]/g, ' ')} `;
  const key = WEAPON_KEYS.find((k) => n.includes(` ${k} `) || n.includes(` ${k}s `));
  return key ? WEAPONS[key] : null;
}

/* --------------------------------- classes -------------------------------- */

export type CasterKind = 'full' | 'half' | 'pact' | 'none';

interface ClassRule {
  re: RegExp;
  saves: Ability[];
  caster: CasterKind;
  /** Spellcasting ability. */
  casting?: Ability;
}

/** Saving throw proficiencies and spellcasting by class, matched on the role's name. */
const CLASSES: ClassRule[] = [
  { re: /barbarian|berserk/, saves: ['str', 'con'], caster: 'none' },
  { re: /warlock|witch|hexblade/, saves: ['wis', 'cha'], caster: 'pact', casting: 'cha' },
  { re: /paladin/, saves: ['wis', 'cha'], caster: 'half', casting: 'cha' },
  { re: /ranger|warden/, saves: ['str', 'dex'], caster: 'half', casting: 'wis' },
  { re: /wizard|mage|magus|scholar|necromanc|conjur|enchant|alchem/, saves: ['int', 'wis'], caster: 'full', casting: 'int' },
  { re: /sorcer/, saves: ['con', 'cha'], caster: 'full', casting: 'cha' },
  { re: /cleric|priest|oracle|healer/, saves: ['wis', 'cha'], caster: 'full', casting: 'wis' },
  { re: /druid|shaman/, saves: ['int', 'wis'], caster: 'full', casting: 'wis' },
  { re: /bard|skald/, saves: ['dex', 'cha'], caster: 'full', casting: 'cha' },
  { re: /monk|kensei|martial artist|ninja/, saves: ['str', 'dex'], caster: 'none' },
  { re: /rogue|thief|assassin|scout|spy|burglar|smuggler/, saves: ['dex', 'int'], caster: 'none' },
  { re: /fighter|warrior|knight|soldier|gladiator|hoplite|mercenary|guard|brawler|samurai/, saves: ['str', 'con'], caster: 'none' }
];

export function classRule(roleClass: string): { saves: Ability[]; caster: CasterKind; casting?: Ability } {
  const r = (roleClass || '').toLowerCase();
  const hit = CLASSES.find((c) => c.re.test(r));
  return hit ? { saves: hit.saves, caster: hit.caster, casting: hit.casting } : { saves: ['con', 'wis'], caster: 'none' };
}

/* ------------------------------- spell slots ------------------------------ */

/** Slots per spell level (index 0 = 1st level), by character level (index 0 = level 1). */
const FULL_CASTER: number[][] = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]
];

/** Paladins and rangers (SRD 5.2.1 gives them spells from level 1). */
const HALF_CASTER: number[][] = [
  [2], [2], [3], [3], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2],
  [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2]
];

/** Warlock pact magic: [slot count, slot level]; the slots come back on a short rest. */
const PACT: Array<[number, number]> = [
  [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5], [2, 5],
  [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [4, 5], [4, 5], [4, 5], [4, 5]
];

export interface SpellSlot {
  level: number;
  max: number;
  used: number;
}

/** The slots a role has at a level: empty for non-casters. */
export function slotsFor(roleClass: string, level: number): SpellSlot[] {
  const lv = Math.max(1, Math.min(20, Math.floor(level || 1)));
  const { caster } = classRule(roleClass);
  if (caster === 'pact') {
    const [count, slotLevel] = PACT[lv - 1];
    return [{ level: slotLevel, max: count, used: 0 }];
  }
  const table = caster === 'full' ? FULL_CASTER : caster === 'half' ? HALF_CASTER : null;
  if (!table) return [];
  return table[lv - 1].map((max, i) => ({ level: i + 1, max, used: 0 }));
}

/* --------------------------------- spells --------------------------------- */

export interface SpellRule {
  name: string;
  /** 0 = cantrip. */
  level: number;
  /** attack: spell attack roll; save: the target saves; auto: always hits; heal; utility: no roll. */
  kind: 'attack' | 'save' | 'auto' | 'heal' | 'utility';
  dice?: string;
  damageType?: string;
  save?: Ability;
  /** Save spells: half damage on a successful save. */
  half?: boolean;
  /** Healing adds the spellcasting modifier. */
  addMod?: boolean;
  /** Magic Missile and Scorching Ray: several hits of the dice. */
  count?: number;
  /** Bonus damage per hit (Magic Missile's +1). */
  bonus?: number;
  /** Save spells without damage: what a failed save does to the foe (SRD 5.2.1, simplified). */
  condition?: { name: string; acts?: boolean; endsOnDamage?: boolean; repeatSave?: boolean };
}

export const SPELLS: Record<string, SpellRule> = {
  'fire bolt': { name: 'Fire Bolt', level: 0, kind: 'attack', dice: '1d10', damageType: 'fire' },
  'ray of frost': { name: 'Ray of Frost', level: 0, kind: 'attack', dice: '1d8', damageType: 'cold' },
  'chill touch': { name: 'Chill Touch', level: 0, kind: 'attack', dice: '1d10', damageType: 'necrotic' },
  'shocking grasp': { name: 'Shocking Grasp', level: 0, kind: 'attack', dice: '1d8', damageType: 'lightning' },
  'eldritch blast': { name: 'Eldritch Blast', level: 0, kind: 'attack', dice: '1d10', damageType: 'force' },
  'produce flame': { name: 'Produce Flame', level: 0, kind: 'attack', dice: '1d8', damageType: 'fire' },
  'sacred flame': { name: 'Sacred Flame', level: 0, kind: 'save', dice: '1d8', damageType: 'radiant', save: 'dex' },
  'vicious mockery': { name: 'Vicious Mockery', level: 0, kind: 'save', dice: '1d6', damageType: 'psychic', save: 'wis' },
  'acid splash': { name: 'Acid Splash', level: 0, kind: 'save', dice: '1d6', damageType: 'acid', save: 'dex' },
  'magic missile': { name: 'Magic Missile', level: 1, kind: 'auto', dice: '1d4', bonus: 1, count: 3, damageType: 'force' },
  'guiding bolt': { name: 'Guiding Bolt', level: 1, kind: 'attack', dice: '4d6', damageType: 'radiant' },
  'chromatic orb': { name: 'Chromatic Orb', level: 1, kind: 'attack', dice: '3d8', damageType: 'elemental' },
  'burning hands': { name: 'Burning Hands', level: 1, kind: 'save', dice: '3d6', damageType: 'fire', save: 'dex', half: true },
  thunderwave: { name: 'Thunderwave', level: 1, kind: 'save', dice: '2d8', damageType: 'thunder', save: 'con', half: true },
  'inflict wounds': { name: 'Inflict Wounds', level: 1, kind: 'save', dice: '2d10', damageType: 'necrotic', save: 'con', half: true },
  hex: { name: 'Hex', level: 1, kind: 'utility' },
  bless: { name: 'Bless', level: 1, kind: 'utility' },
  shield: { name: 'Shield', level: 1, kind: 'utility' },
  'charm person': { name: 'Charm Person', level: 1, kind: 'save', save: 'wis', condition: { name: 'charmed', endsOnDamage: true } },
  sleep: { name: 'Sleep', level: 1, kind: 'save', save: 'wis', condition: { name: 'asleep', endsOnDamage: true } },
  entangle: { name: 'Entangle', level: 1, kind: 'save', save: 'str', condition: { name: 'restrained', acts: true, repeatSave: true } },
  'divine smite': { name: 'Divine Smite', level: 1, kind: 'auto', dice: '2d8', damageType: 'radiant' },
  'cure wounds': { name: 'Cure Wounds', level: 1, kind: 'heal', dice: '2d8', addMod: true },
  'healing word': { name: 'Healing Word', level: 1, kind: 'heal', dice: '2d4', addMod: true },
  'scorching ray': { name: 'Scorching Ray', level: 2, kind: 'attack', dice: '2d6', count: 3, damageType: 'fire' },
  shatter: { name: 'Shatter', level: 2, kind: 'save', dice: '3d8', damageType: 'thunder', save: 'con', half: true },
  'hold person': { name: 'Hold Person', level: 2, kind: 'save', save: 'wis', condition: { name: 'paralyzed', repeatSave: true } },
  'misty step': { name: 'Misty Step', level: 2, kind: 'utility' },
  fireball: { name: 'Fireball', level: 3, kind: 'save', dice: '8d6', damageType: 'fire', save: 'dex', half: true },
  'lightning bolt': { name: 'Lightning Bolt', level: 3, kind: 'save', dice: '8d6', damageType: 'lightning', save: 'dex', half: true },
  // Cantrip-like tricks with no roll.
  'mage hand': { name: 'Mage Hand', level: 0, kind: 'utility' },
  light: { name: 'Light', level: 0, kind: 'utility' },
  druidcraft: { name: 'Druidcraft', level: 0, kind: 'utility' },
  prestidigitation: { name: 'Prestidigitation', level: 0, kind: 'utility' },
  guidance: { name: 'Guidance', level: 0, kind: 'utility' }
};

export function spellFor(name: string): SpellRule | null {
  const n = name.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  return SPELLS[n] ?? null;
}

/** Cantrip damage grows at levels 5, 11 and 17. */
export function cantripDice(dice: string, level: number): string {
  const m = dice.match(/^(\d+)d(\d+)$/);
  if (!m) return dice;
  const mult = level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
  return `${parseInt(m[1], 10) * mult}d${m[2]}`;
}

/* -------------------------------- creatures ------------------------------- */

export interface Creature {
  name: string;
  ac: number;
  hp: number;
  /** Attack bonus, damage dice with modifier ("1d6+2"), damage type, attacks per turn. */
  attack: { name: string; bonus: number; dice: string; type: string; count: number };
  /** Ability modifiers, for saving throws. */
  mods: Record<Ability, number>;
}

const m = (str: number, dex: number, con: number, int: number, wis: number, cha: number): Record<Ability, number> => ({ str, dex, con, int, wis, cha });

/** A small creature table. Keys are matched against the foe's name, longest first. */
export const CREATURES: Record<string, Creature> = {
  commoner: { name: 'Commoner', ac: 10, hp: 4, attack: { name: 'Club', bonus: 2, dice: '1d4', type: 'bludgeoning', count: 1 }, mods: m(0, 0, 0, 0, 0, 0) },
  'goblin boss': { name: 'Goblin Boss', ac: 17, hp: 21, attack: { name: 'Scimitar', bonus: 4, dice: '1d6+2', type: 'slashing', count: 2 }, mods: m(0, 2, 0, 0, -1, 0) },
  goblin: { name: 'Goblin', ac: 15, hp: 10, attack: { name: 'Scimitar', bonus: 4, dice: '1d6+2', type: 'slashing', count: 1 }, mods: m(-1, 2, 0, 0, -1, -1) },
  kobold: { name: 'Kobold', ac: 14, hp: 7, attack: { name: 'Dagger', bonus: 4, dice: '1d4+2', type: 'piercing', count: 1 }, mods: m(-2, 2, -1, -1, -2, -1) },
  'bandit captain': { name: 'Bandit Captain', ac: 15, hp: 52, attack: { name: 'Scimitar', bonus: 5, dice: '1d6+3', type: 'slashing', count: 2 }, mods: m(2, 3, 2, 2, 0, 2) },
  bandit: { name: 'Bandit', ac: 12, hp: 11, attack: { name: 'Scimitar', bonus: 3, dice: '1d6+1', type: 'slashing', count: 1 }, mods: m(0, 1, 1, 0, 0, 0) },
  thug: { name: 'Thug', ac: 11, hp: 32, attack: { name: 'Mace', bonus: 4, dice: '1d6+2', type: 'bludgeoning', count: 2 }, mods: m(2, 0, 2, 0, 0, 0) },
  guard: { name: 'Guard', ac: 16, hp: 11, attack: { name: 'Spear', bonus: 3, dice: '1d6+1', type: 'piercing', count: 1 }, mods: m(1, 1, 1, 0, 0, 0) },
  cultist: { name: 'Cultist', ac: 12, hp: 9, attack: { name: 'Dagger', bonus: 3, dice: '1d4+1', type: 'piercing', count: 1 }, mods: m(0, 1, 0, 0, 0, 0) },
  scout: { name: 'Scout', ac: 13, hp: 16, attack: { name: 'Shortsword', bonus: 4, dice: '1d6+2', type: 'piercing', count: 2 }, mods: m(0, 2, 1, 0, 1, 0) },
  veteran: { name: 'Veteran', ac: 17, hp: 65, attack: { name: 'Greatsword', bonus: 5, dice: '2d6+3', type: 'slashing', count: 2 }, mods: m(3, 1, 2, 0, 0, 0) },
  knight: { name: 'Knight', ac: 18, hp: 52, attack: { name: 'Greatsword', bonus: 5, dice: '2d6+3', type: 'slashing', count: 2 }, mods: m(3, 0, 2, 0, 0, 2) },
  priest: { name: 'Priest', ac: 13, hp: 38, attack: { name: 'Mace', bonus: 5, dice: '1d6+3', type: 'bludgeoning', count: 1 }, mods: m(0, 0, 1, 1, 3, 1) },
  mage: { name: 'Mage', ac: 15, hp: 81, attack: { name: 'Arcane Burst', bonus: 6, dice: '3d8+3', type: 'force', count: 1 }, mods: m(-1, 2, 0, 3, 1, 0) },
  'giant rat': { name: 'Giant Rat', ac: 13, hp: 7, attack: { name: 'Bite', bonus: 5, dice: '1d4+3', type: 'piercing', count: 1 }, mods: m(-2, 3, 0, -4, 0, -3) },
  'swarm of rats': { name: 'Swarm of Rats', ac: 10, hp: 14, attack: { name: 'Bites', bonus: 2, dice: '2d4', type: 'piercing', count: 1 }, mods: m(-1, 0, -1, -4, 0, -4) },
  'dire wolf': { name: 'Dire Wolf', ac: 14, hp: 22, attack: { name: 'Bite', bonus: 5, dice: '1d10+3', type: 'piercing', count: 1 }, mods: m(3, 2, 2, -4, 1, -2) },
  wolf: { name: 'Wolf', ac: 12, hp: 11, attack: { name: 'Bite', bonus: 4, dice: '1d6+2', type: 'piercing', count: 1 }, mods: m(1, 2, 1, -4, 1, -2) },
  boar: { name: 'Boar', ac: 11, hp: 13, attack: { name: 'Tusk', bonus: 3, dice: '1d6+1', type: 'slashing', count: 1 }, mods: m(1, 0, 1, -4, -2, -3) },
  'black bear': { name: 'Black Bear', ac: 11, hp: 19, attack: { name: 'Rend', bonus: 4, dice: '1d6+2', type: 'slashing', count: 2 }, mods: m(2, 1, 2, -4, 1, -2) },
  'brown bear': { name: 'Brown Bear', ac: 11, hp: 22, attack: { name: 'Rend', bonus: 5, dice: '1d8+3', type: 'slashing', count: 2 }, mods: m(3, 1, 3, -4, 1, -2) },
  bear: { name: 'Bear', ac: 11, hp: 22, attack: { name: 'Rend', bonus: 5, dice: '1d8+3', type: 'slashing', count: 2 }, mods: m(3, 1, 3, -4, 1, -2) },
  crocodile: { name: 'Crocodile', ac: 12, hp: 13, attack: { name: 'Bite', bonus: 4, dice: '1d8+2', type: 'piercing', count: 1 }, mods: m(2, 0, 1, -4, 0, -3) },
  'giant spider': { name: 'Giant Spider', ac: 14, hp: 26, attack: { name: 'Bite', bonus: 5, dice: '1d8+3', type: 'piercing', count: 1 }, mods: m(2, 3, 1, -4, 0, -3) },
  spider: { name: 'Giant Spider', ac: 14, hp: 26, attack: { name: 'Bite', bonus: 5, dice: '1d8+3', type: 'piercing', count: 1 }, mods: m(2, 3, 1, -4, 0, -3) },
  skeleton: { name: 'Skeleton', ac: 14, hp: 13, attack: { name: 'Shortsword', bonus: 5, dice: '1d6+3', type: 'piercing', count: 1 }, mods: m(0, 3, 2, -2, -1, -3) },
  zombie: { name: 'Zombie', ac: 8, hp: 15, attack: { name: 'Slam', bonus: 3, dice: '1d8+1', type: 'bludgeoning', count: 1 }, mods: m(1, -2, 3, -4, -2, -3) },
  ghoul: { name: 'Ghoul', ac: 12, hp: 22, attack: { name: 'Claw', bonus: 4, dice: '1d4+2', type: 'slashing', count: 2 }, mods: m(1, 2, 0, -2, 0, -2) },
  imp: { name: 'Imp', ac: 13, hp: 21, attack: { name: 'Sting', bonus: 5, dice: '1d6+3', type: 'piercing', count: 1 }, mods: m(-2, 3, 1, 0, 1, 2) },
  mimic: { name: 'Mimic', ac: 12, hp: 58, attack: { name: 'Bite', bonus: 5, dice: '1d8+3', type: 'piercing', count: 1 }, mods: m(3, 1, 2, -3, 1, -1) },
  orc: { name: 'Orc', ac: 13, hp: 15, attack: { name: 'Greataxe', bonus: 5, dice: '1d12+3', type: 'slashing', count: 1 }, mods: m(3, 1, 3, -2, 0, 0) },
  bugbear: { name: 'Bugbear', ac: 14, hp: 33, attack: { name: 'Grab', bonus: 4, dice: '2d6+2', type: 'bludgeoning', count: 1 }, mods: m(2, 2, 1, -1, 0, -1) },
  ogre: { name: 'Ogre', ac: 11, hp: 68, attack: { name: 'Greatclub', bonus: 6, dice: '2d8+4', type: 'bludgeoning', count: 1 }, mods: m(4, -1, 3, -3, -2, -2) },
  owlbear: { name: 'Owlbear', ac: 13, hp: 59, attack: { name: 'Rend', bonus: 7, dice: '2d8+5', type: 'slashing', count: 2 }, mods: m(5, 1, 3, -4, 1, -2) },
  troll: { name: 'Troll', ac: 15, hp: 94, attack: { name: 'Rend', bonus: 7, dice: '2d6+4', type: 'slashing', count: 3 }, mods: m(4, 1, 5, -2, -1, -2) }
};

const CREATURE_KEYS = Object.keys(CREATURES).sort((a, b) => b.length - a.length);

export function creatureFor(name: string): Creature | null {
  const n = ` ${name.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ')} `;
  const key = CREATURE_KEYS.find((k) => n.includes(` ${k} `) || n.includes(` ${k}s `) || (k.endsWith('f') && n.includes(` ${k.slice(0, -1)}ves `)));
  return key ? CREATURES[key] : null;
}

export type Tier = 'minion' | 'standard' | 'tough' | 'boss';

/** Stats for a foe the table does not know, by threat tier and the hero's level. */
export function tierCreature(name: string, tier: Tier, heroLevel: number): Creature {
  const lv = Math.max(1, Math.min(20, heroLevel || 1));
  const prof = 2 + Math.floor((lv - 1) / 4);
  const base = {
    minion: { ac: 12, hp: 4 + lv * 2, bonus: prof + 1, dice: '1d6', mod: 1, count: 1 },
    standard: { ac: 13, hp: 10 + lv * 5, bonus: prof + 2, dice: '1d8', mod: 2, count: 1 },
    tough: { ac: 15, hp: 20 + lv * 10, bonus: prof + 3, dice: '1d10', mod: 3, count: lv >= 5 ? 2 : 1 },
    boss: { ac: 16, hp: 40 + lv * 15, bonus: prof + 4, dice: '2d8', mod: 4, count: 2 }
  }[tier];
  const mod = base.mod;
  return {
    name,
    ac: base.ac + (lv >= 9 ? 1 : 0),
    hp: base.hp,
    attack: { name: 'Attack', bonus: base.bonus, dice: `${base.dice}+${mod}`, type: 'bludgeoning', count: base.count },
    mods: m(mod, Math.max(0, mod - 1), mod, 0, Math.max(0, mod - 2), 0)
  };
}

/** Potion of Healing: 2d4 + 2. Greater: 4d4 + 4. */
export function potionHealing(itemName: string): string | null {
  const n = itemName.toLowerCase();
  if (!/potion|elixir|draught|tonic/.test(n) || !/heal/.test(n)) return null;
  if (/supreme/.test(n)) return '10d4+20';
  if (/superior/.test(n)) return '8d4+8';
  if (/greater/.test(n)) return '4d4+4';
  return '2d4+2';
}
