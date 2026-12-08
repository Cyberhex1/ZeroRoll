import type { MemoryState } from '../memory/memoryStore';
import type { DirectorState } from '../forge/director';

export type ExperienceCategory =
  | 'dnd'
  | 'fantasy'
  | 'adventure'
  | 'historical_adventure'
  | 'horror'
  | 'cozy_ghibli'
  | 'romantic'
  | 'revenge'
  | 'apocalypse'
  | 'zombie'
  | 'cosmic_horror'
  | 'psychedelic_trip'
  | 'tiktok_drama'
  | 'ancient_greek'
  | 'mythology'
  | 'real_life';

export interface CategoryInfo {
  id: ExperienceCategory;
  name: string;
  tagline: string;
  description: string;
  iconName: string;
  gradient: string;
  accentColor: string;
  bgTheme: 'dungeon' | 'forest' | 'cyber' | 'ghibli' | 'eldritch' | 'cozy' | 'desert' | 'snow';
  defaultCharacter: Partial<CharacterSheet>;
  samplePrompts: string[];
}

export interface StatBlock {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  type: 'weapon' | 'armor' | 'potion' | 'scroll' | 'relic' | 'misc';
  quantity: number;
  description?: string;
  isEquipped?: boolean;
}

export interface CharacterSheet {
  id: string;
  name: string;
  gender?: string; // 'she/her' | 'he/him' | 'they/them' | custom
  roleClass: string; // e.g. Paladin, Rogue, Cyber-Hacker, Ghibli Baker, Detective
  raceOrigin: string; // e.g. Elf, Human, Android, Spirit
  level: number;
  hp: number;
  maxHp: number;
  tempHp?: number;
  armorClass: number;
  initiativeBonus: number;
  stats: StatBlock;
  inventory: InventoryItem[];
  spells: string[];
  statusEffects: string[];
  backgroundNotes: string;
  avatarUrl?: string;
  physicalDescription?: string;
  /** Full 5e only. */
  xp?: number;
  gold?: number;
  /** Trained skills (Full 5e); missing means the role's defaults. */
  proficiencies?: string[];
  /** Full 5e, while at 0 HP. */
  deathSaves?: { successes: number; failures: number };
  /** Full 5e casters: slots per spell level, kept by the engine (src/engine). Missing means the class's full slots. */
  spellSlots?: Array<{ level: number; max: number; used: number }>;
}

export interface StateDelta {
  hpDelta?: number;
  itemsGained?: string[];
  itemsLost?: string[];
  conditionsAdded?: string[];
  conditionsRemoved?: string[];
  spellsGained?: string[];
  locationUpdate?: string;
  goldDelta?: number;
  /** Full 5e only. */
  xpGained?: number;
  /** Foes that joined the scene, e.g. "Goblin x2" or "Shadow beast (tough)". The engine gives them stats. */
  foesAppear?: string[];
  /** Foes that fled, surrendered or left (not killed: the engine tracks kills). */
  foesGone?: string[];
  /** Named characters in the scene now, e.g. "Mara (friendly)". Replaces the list. */
  npcsPresent?: string[];
  /** Quest flags set or cleared. */
  flagsSet?: string[];
  flagsCleared?: string[];
  /** One of the engine's times of day. */
  timeOfDay?: string;
  /** A short or long rest the hero takes; the engine applies it. */
  rest?: 'short' | 'long';
}

export interface DiceRollResult {
  formula: string; // e.g., "1d20+4"
  rolls: number[];
  modifier: number;
  total: number;
  isNat20?: boolean;
  isNat1?: boolean;
  reason?: string;
}

export interface AvatarEvolution {
  evolved: boolean;
  visualChangeReason?: string;
  updatedPhysicalDescription?: string;
  avatarUrl?: string;
}

export interface ActionTurnResult {
  text: string;
  suggestedActions?: string[];
  courseChangeAlert?: CourseChangeAlert | null;
  /** Every trigger in the reply; courseChangeAlert is the one to show. */
  alerts?: CourseChangeAlert[];
  requiredCheck?: PendingCheck | null;
  stateDelta?: StateDelta | null;
  avatarEvolution?: AvatarEvolution | null;
  modelUsed?: string;
  /** The reply hit the model's length limit and was cut short. */
  truncated?: boolean;
  /** The suggested actions are generic category chips, not the AI's own. */
  fallbackActions?: boolean;
  /** Set when the AI call failed; the text is a stand-in the player must accept or retry. */
  failure?: string;
}

export interface LogMessage {
  id: string;
  sender: 'player' | 'dm' | 'system' | 'adjudicator';
  text: string;
  timestamp: string;
  diceRoll?: DiceRollResult;
  actionType?: 'narrative' | 'combat' | 'skill_check' | 'rule_adjudication' | 'map_update';
  modelUsed?: string;
  suggestedActions?: string[];
  /** Scene art painted for this Game Master message (src/art/sceneArt.ts), stored on this device. */
  sceneArt?: { ref: string; model: string; reason: string };
  /** A book or chapter start, drawn as a divider in the story (src/dnd/chapters.ts). */
  marker?: StoryMarker;
}

/** Where a book or chapter begins in the log. Older saves have none; their markers are read from the text. */
export interface StoryMarker {
  kind: 'book' | 'chapter';
  book: number;
  chapter: number;
  /** The roadmap's chapter title (or the book's title), without "Chapter N:". */
  title?: string;
}

/** A finished book, kept so the chapter list can show it after the roadmap is replaced. */
export interface PastBook {
  book: number;
  title?: string;
  /** The book's whole roadmap, "Chapter N: Title" lines. */
  chapters: string[];
  /** How far the book got before it ended. */
  reached: number;
  ended?: 'story' | 'death' | null;
}

export interface MapToken {
  id: string;
  name: string;
  type: 'hero' | 'monster' | 'npc' | 'object' | 'loot';
  x: number; // grid position x
  y: number; // grid position y
  hp?: number;
  maxHp?: number;
  color: string;
  icon: string;
  isHidden?: boolean;
  notes?: string;
}

export interface TerrainMarker {
  id: string;
  type: 'wall' | 'door' | 'chest' | 'trap' | 'hazard' | 'note' | 'fire' | 'portal';
  x: number;
  y: number;
  label: string;
}

export interface MapData {
  gridWidth: number;
  gridHeight: number;
  bgTheme: 'dungeon' | 'forest' | 'cyber' | 'ghibli' | 'eldritch' | 'cozy' | 'desert' | 'snow';
  showGrid: boolean;
  fogOfWarEnabled: boolean;
  fogMatrix: boolean[][]; // true = foggy (hidden), false = revealed
  tokens: MapToken[];
  terrainMarkers: TerrainMarker[];
  description?: string;
}

export interface GameWorldState {
  currentLocation: string;
  timeOfDay: string;
  activeQuest: string;
  dangerLevel: 'Safe' | 'Moderate' | 'Dangerous' | 'Deadly';
  customNotes: string;
  currentChapter?: number;
  /** The player turn the current chapter began on, so a chapter can't end on its first turn. */
  chapterStartedTurn?: number;
  /** Engine state (src/engine): quest flags, who is in the scene, and the foes with their stats. */
  questFlags?: string[];
  npcsPresent?: Array<{ name: string; attitude?: string }>;
  foes?: Foe[];
}

/** A foe in the scene, with stats the engine gave it (src/engine/srd.ts). */
export interface Foe {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  ac: number;
  attack: { name: string; bonus: number; dice: string; type: string; count: number };
  mods: Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number>;
  /** A condition a spell put on it (Sleep, Hold Person...): while it lasts the foe may not act. */
  condition?: FoeCondition;
}

export interface FoeCondition {
  /** As the narrator reads it: asleep, paralyzed, charmed, restrained. */
  name: string;
  /** False: the foe skips its turns. True (restrained): it still attacks, at disadvantage. */
  acts?: boolean;
  /** Ends when the foe takes damage (Sleep, Charm Person). */
  endsOnDamage?: boolean;
  /** The foe repeats the save at the end of each of its turns (Hold Person). */
  save?: { ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'; dc: number };
}

export interface PendingCheck {
  skill: string;
  stat?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | string;
  dc: number;
  reason: string;
  difficultyLabel?: 'Easy' | 'Medium' | 'Hard' | 'Very Hard' | 'Heroic';
  /** Full 5e: roll two d20s and keep the better or worse. */
  roll?: 'advantage' | 'disadvantage';
  /**
   * A death saving throw at 0 HP (Full 5e), an attack on a foe, a saving throw, or a spell,
   * rather than an ability check. The engine resolves attacks and spells (src/engine).
   */
  kind?: 'check' | 'death_save' | 'attack' | 'save' | 'spell';
  /** Attacks and spells: the foe aimed at. */
  target?: string;
  /** Attacks: the weapon used (else the equipped one). */
  weapon?: string;
  /** Spells: the spell cast. */
  spell?: string;
  /** A check to get away from a fight: success ends it (the foes are left behind). */
  escape?: boolean;
}

export interface CourseChangeAlert {
  id: string;
  title: string;
  subtitle: string;
  type: 'course_change' | 'ambush' | 'crisis' | 'opportunity' | 'twist' | 'chapter_transition' | 'story_conclusion';
  description: string;
  statCheck?: PendingCheck;
  timestamp: string;
}

export interface StoryOutlineNPC {
  name: string;
  role: string;
  motivation: string;
  secret?: string;
  /** 0.2: what they do next if the hero does nothing (the Director brings it on stage). */
  move?: string;
}

/** 0.2: a pressure that moves on its own, whether or not the hero acts (the Director advances it). */
export interface StoryFront {
  name: string;
  agenda: string;
  /** Escalating signs, in order; the last is what happens if nobody stops it. */
  portents: string[];
}

export interface DMStoryOutline {
  startingCircumstances: string;
  backstory: string;
  incitingIncident: string;
  immediateGoal: string;
  keyNpcs: StoryOutlineNPC[];
  majorConflicts: string[];
  secretsAndReveals: string[];
  chapters: string[];
  potentialEndings: string[];
  /** Where the player joins the arc (src/setup/storyShape.ts). Older campaigns have none. */
  storyShape?: string;
  /** The defining event the story builds to, and the chapter where it lands. */
  turningPoint?: string;
  /** 0.2: two pressures that move on their own. Older campaigns have none. */
  fronts?: StoryFront[];
  /** 0.2: big scenes for later chapters, surfaced one at a time by the Director (never all at once). */
  setPieces?: string[];
}

export interface TropeCategory {
  id: string;
  name: string;
  tagline: string;
  premise: string;
  sampleConflict: string;
}

export interface Experience {
  id: string;
  userId: string;
  title: string;
  category: ExperienceCategory;
  description: string;
  model: string;
  customSystemPrompt?: string;
  createdAt: string;
  updatedAt: string;
  character: CharacterSheet;
  gameWorldState: GameWorldState;
  logs: LogMessage[];
  mapData: MapData;
  storyOutline?: DMStoryOutline;
  pendingCheck?: PendingCheck | null;
  activeAlert?: CourseChangeAlert | null;
  /**
   * Inspiration picked once at creation and sent verbatim on every turn, so turn 1 and
   * turn 20 read from the same block. Older campaigns without it get one on their next turn.
   */
  inspiration?: CampaignInspiration;
  /** Memory list, summary and pending facts. Missing on campaigns from before Phase 3. */
  memory?: MemoryState;
  /** Rules mode for this campaign; missing means Narrative dice (how older campaigns played). */
  rulesMode?: 'full5e' | 'narrative';
  /** Which book of the campaign is being played (Book Two continues in the same save). */
  book?: number;
  /** This book's own title (Book Two onwards); Book One uses the campaign title. */
  bookTitle?: string;
  /** Books already finished in this save, oldest first. Missing on saves from before the chapter list. */
  pastBooks?: PastBook[];
  /** Set when the story concluded or the hero died; input is locked until the player continues. */
  concluded?: { reason: 'story' | 'death'; at: string } | null;
  /** 0.2: the Director's state (src/forge/director.ts). Missing on older campaigns; made on first use. */
  director?: DirectorState;
}

export interface CampaignInspiration {
  media: string[];
  tropes: string[];
  /** The opener the campaign started from, if any. */
  openerId?: string;
  /** This story's own voice and sensory details, written by the story roll (2026-11-26). */
  style?: string;
  /** 0.2 only (removed 2026-11-26): what the old Story Forge drew. Kept so older saves load; nothing reads it. */
  forge?: ForgeRecord;
}

/** 0.2's Story Forge record (the forge was removed 2026-11-26; older saves still carry it). */
export interface ForgeRecord {
  v: 1;
  /** Story family id and name (src/content/forge/decks). */
  family: string;
  familyName: string;
  /** Primary then second influence: DNA card ids and titles. */
  dna: string[];
  dnaTitles: string[];
  engine: string;
  /** The offered hook and place (shown to the player as what the AI was given). */
  hook?: string;
  place?: string;
  /** The picked pitch's title, when a pitch call ran. */
  pitchTitle?: string;
  /** Gate failure kinds before and after the repair. */
  gate?: { before: string[]; after: string[] };
}

export interface GeminiModelOption {
  id: string;
  name: string;
  tagline: string;
  badge: string;
  description: string;
  recommendedFor: string;
}

export interface AvatarConfig {
  hairstyle: 'short_rogue' | 'long_braids' | 'wizard_hat' | 'cyber_spikes' | 'curly_afro' | 'bald_monk' | 'knight_helmet' | 'elven_crown';
  hairColor: string;
  skinTone: string;
  clothingColor: string;
  badgeIcon: 'shield' | 'sword' | 'sparkles' | 'wand' | 'crown' | 'skull' | 'heart' | 'flame';
}

export interface EncounterData {
  encounterTitle: string;
  encounterType: 'combat' | 'social' | 'puzzle' | 'ambush';
  narrativeIntro: string;
  monstersOrNpcs: MapToken[];
  terrainMarkers?: TerrainMarker[];
  statCheck?: {
    skill: string;
    dc: number;
    reasoning: string;
  };
  suggestedActions: string[];
}

export interface UserSettings {
  selectedModel?: string;
  customSystemPrompt?: string;
  soundEnabled?: boolean;
  activeProvider?: string;
  providerKeys?: Record<string, string>;
  providerModels?: Record<string, string>;
  providerBaseUrls?: Record<string, string>;
  activeExperienceId?: string | null;
  updatedAt?: string;
}

export interface UserProfile {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  avatar?: AvatarConfig;
  customApiKey?: string;
  preferredModel?: string;
  settings?: UserSettings;
  activeExperienceId?: string | null;
  updatedAt?: string;
}
