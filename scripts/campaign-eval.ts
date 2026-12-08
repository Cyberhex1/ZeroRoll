/**
 * Campaign eval (local-model engine): plays whole campaigns, turn by turn, through the same steps
 * as the play screen (intent read, engine, roll, narration, engine check of the reply, memory) on
 * the bundled llama-server, and writes a transcript with checks and timings.
 *
 * A second call to the same model plays the hero, nudged each turn toward a kind of action
 * (fight, talk, sneak, spell, potion, rest) so every engine path gets used. Rolls are random d20s,
 * as a player pressing Roll would get.
 *
 * On the PC, with llama-server already running the model (the app's flags):
 *   npx vite-node scripts/campaign-eval.ts [campaigns=3] [turns=10]   (4 adds the Short Drama one)
 *   EVAL_PICK=4   plays only campaign 4 (Short Drama); EVAL_PICK=1,3 plays those two
 *   ZR_CHAT_URL   default http://127.0.0.1:8080/v1/chat/completions
 *   ZR_MODEL_FILE default gemma-4-12b-it-qat-q4_0.gguf
 *   EVAL_OUT      default campaign-eval.md
 *
 * Every category, set up through the launch menu's own steps (ohnna, 2026-12-08): per category one
 * campaign from a random story roll and one from a hand-made hero and story typed in
 * (scripts/eval-heroes.ts), each with the AI's Chapter One opening:
 *   EVAL_CATEGORIES=all npx vite-node scripts/campaign-eval.ts 0 10
 *   EVAL_CATEGORIES=dnd,romantic   only those; EVAL_SETUP=roll or hand   only one kind
 *
 * Dry run in the cloud against Gemini's OpenAI-compatible endpoint (llama-only fields dropped):
 *   NODE_USE_ENV_PROXY=1 ZR_CHAT_URL=gemini npx vite-node scripts/campaign-eval.ts 1 3
 */
import { writeFileSync } from 'node:fs';

class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

const GEMINI = process.env.ZR_CHAT_URL === 'gemini';
const CHAT_URL = GEMINI ? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' : process.env.ZR_CHAT_URL || 'http://127.0.0.1:8080/v1/chat/completions';
const FILE = process.env.ZR_MODEL_FILE || 'gemma-4-12b-it-qat-q4_0.gguf';
const LLAMA_ONLY = ['cache_prompt', 'chat_template_kwargs', 'top_k', 'min_p', 'repeat_penalty', 'dry_multiplier', 'dry_base', 'dry_allowed_length', 'dry_penalty_last_n'];

interface CallStat { kind: string; ms: number; promptTokens?: number; cachedTokens?: number; outTokens?: number; tps?: number; ok: boolean }
const calls: CallStat[] = [];
let callKind = 'other';

/** The same request body the Rust llama_chat command sends (src-tauri/src/llama.rs chat_body). */
function chatBody(req: Record<string, any>): Record<string, any> {
  const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages];
  const body: Record<string, any> = { messages, temperature: req.temperature ?? 0.8, max_tokens: req.max_tokens ?? 1024, stream: false, cache_prompt: true, chat_template_kwargs: { enable_thinking: false } };
  for (const k of ['top_p', 'top_k', 'min_p', 'repeat_penalty', 'dry_multiplier', 'dry_base', 'dry_allowed_length', 'dry_penalty_last_n']) {
    if (typeof req.sampler?.[k] === 'number') body[k] = req.sampler[k];
  }
  if (req.schema) body.response_format = { type: 'json_schema', json_schema: { name: 'reply', schema: req.schema } };
  else if (req.json) body.response_format = { type: 'json_object' };
  if (GEMINI) {
    for (const k of LLAMA_ONLY) delete body[k];
    body.model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  }
  return body;
}

async function llama(req: Record<string, any>): Promise<{ text: string; truncated: boolean }> {
  const started = Date.now();
  const stat: CallStat = { kind: callKind, ms: 0, ok: false };
  calls.push(stat);
  // The Gemini dry run would accept what llama-server refuses: refuse it here the same way.
  if (GEMINI && req.schema && /"type":"[A-Z]+"/.test(JSON.stringify(req.schema))) throw new Error('llama-server error (500): JSON schema error at #: unrecognized type OBJECT');
  const res = await fetch(CHAT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(GEMINI ? { authorization: `Bearer ${process.env.GEMINI_API_KEY}` } : {}) },
    body: JSON.stringify(chatBody(req)),
    signal: AbortSignal.timeout(req.timeout_ms ?? 180_000)
  });
  const v: any = await res.json().catch(() => ({}));
  stat.ms = Date.now() - started;
  if (!res.ok) throw new Error(`llama-server error (${res.status}): ${v?.error?.message ?? JSON.stringify(v).slice(0, 300)}`);
  stat.ok = true;
  stat.promptTokens = v.timings?.prompt_n ?? v.usage?.prompt_tokens;
  stat.cachedTokens = v.timings?.cache_n;
  stat.outTokens = v.timings?.predicted_n ?? v.usage?.completion_tokens;
  stat.tps = v.timings?.predicted_per_second;
  const choice = v.choices?.[0];
  return { text: choice?.message?.content ?? '', truncated: choice?.finish_reason === 'length' };
}

// The app runs inside Tauri; here the one command it needs (llama_chat) goes straight to llama-server.
(globalThis as any).localStorage = new MemoryStorage();
(globalThis as any).window = globalThis;
(globalThis as any).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: any) => {
    if (cmd === 'llama_chat') return llama(args.req);
    throw new Error(`${cmd} is not available in the eval`);
  },
  transformCallback: () => 0
};
// As in the app after picking the built-in model in the MODEL picker.
localStorage.setItem('zeroroll_ai_provider', 'custom');
localStorage.setItem('zeroroll_model_custom', `gguf:${FILE}`);
localStorage.setItem('zeroroll_local_llm', JSON.stringify({ enabled: true, allTurns: true, model: `gguf:${FILE}`, modelName: 'Gemma 4 12B', context: 16384 }));

const { executeActionTurn, readIntent } = await import('../src/lib/geminiService');
const { buildDndContext, dndTurns, experienceMemory, memoryFromTurn } = await import('../src/dnd/memory');
const { applyDelta, applyWorld, rulesModeOf } = await import('../src/dnd/applyTurn');
const { cleanNarration } = await import('../src/dnd/cleanNarration');
const { addFoes } = await import('../src/engine/combat');
const { RESULT_TURN, applyReported, syncSlots } = await import('../src/engine/state');
const { narratorCheck, planFor, resolveRoll, resultMessage } = await import('../src/engine/turn');
const { engineStep, needsIntent } = await import('../src/engine/intent');
const { startScene } = await import('../src/memory/memoryStore');
const { stripTemplateTokens } = await import('../src/ai/transport');
const { OVERUSED_NAMES } = await import('../src/content/names');
const { CATEGORIES_DATA, getCategoryDefaultInventory, pickInspiration } = await import('../src/content');
const { CATEGORY_IDS } = await import('../src/content/categoryIds');
const { rollStory } = await import('../src/setup/storyRoll');
const { applyPackage, applyStoryEdit, draftFromOpener, randomOpener, toCharacterSheet, typeHeroField } = await import('../src/setup/draft');
const { pickShape } = await import('../src/setup/storyShape');
const { rulesModeFor } = await import('../src/dnd/rules');
const { generateChapterOneAI } = await import('../src/lib/geminiService');
const { HAND_HEROES } = await import('./eval-heroes');

type Exp = import('../src/types').Experience;
type Check = import('../src/types').PendingCheck;
type Char = Exp['character'];

const numCampaigns = Number(process.argv[2] ?? 3);
const numTurns = Number(process.argv[3] ?? 10) || 10;
const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();
const d20 = () => Math.floor(Math.random() * 20) + 1;

const base = { level: 3, gender: 'she/her', statusEffects: [], gold: 15, xp: 900, initiativeBonus: 2 };
const SETUPS: Array<{ title: string; category: string; quest: string; location: string; intro: string; foes: string[]; hero: Char; chapters: string[]; nudges?: string[] }> = [
  {
    title: 'The Old Mill', category: 'dnd', quest: 'Find the missing miller', location: 'The Old Mill',
    intro: 'Rain hammers the shutters of the old mill. Inside, flour dust hangs in the lantern light, the millstone is still, and fresh goblin tracks lead to a trapdoor in the floor. Somewhere below, something giggles.',
    foes: [],
    hero: { ...base, id: 'h1', name: 'Rook', roleClass: 'Fighter', raceOrigin: 'Human', hp: 28, maxHp: 28, armorClass: 16, stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, inventory: [{ id: 'i1', name: 'Longsword', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'i2', name: 'Healing Potion', type: 'potion', quantity: 2 }, { id: 'i3', name: 'Rope', type: 'misc', quantity: 1 }], spells: [], backgroundNotes: 'A sellsword hired by the village to find the miller.' } as Char,
    chapters: ['Find out what happened at the mill', 'Track the goblins to their warren', 'Free the miller']
  },
  {
    title: 'Ash on the Tower Stair', category: 'dnd', quest: 'Recover the stolen star chart', location: 'The ruined observatory',
    intro: 'The observatory dome is cracked open to the night. Two kobolds in scavenged robes are prying brass fittings off the great telescope, chittering at each other, and one of them clutches a rolled chart under its arm.',
    foes: ['Kobold x2'],
    hero: { ...base, id: 'h2', name: 'Ivo', gender: 'he/him', roleClass: 'Wizard', raceOrigin: 'Gnome', hp: 17, maxHp: 17, armorClass: 12, stats: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 }, inventory: [{ id: 'q', name: 'Quarterstaff', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'p', name: 'Healing Potion', type: 'potion', quantity: 1 }], spells: ['Fire Bolt', 'Magic Missile', 'Sleep', 'Shield'], spellSlots: [{ level: 1, max: 4, used: 0 }, { level: 2, max: 2, used: 0 }], backgroundNotes: 'An apprentice astronomer whose master was robbed.' } as Char,
    chapters: ['Take back the chart', 'Learn who hired the thieves', 'Stop the ritual at the eclipse']
  },
  {
    title: 'The Glass Market', category: 'fantasy', quest: 'Learn who is selling forged guild seals', location: 'The night market of Varn',
    intro: 'Lanterns of coloured glass sway over the night market of Varn. A spice seller with ink-stained fingers keeps glancing at a locked strongbox under her stall, and two city watchmen are working their way down the row, checking papers.',
    foes: [],
    hero: { ...base, id: 'h3', name: 'Tamsin', roleClass: 'Rogue', raceOrigin: 'Half-elf', hp: 21, maxHp: 21, armorClass: 14, stats: { str: 10, dex: 16, con: 12, int: 12, wis: 10, cha: 14 }, inventory: [{ id: 'd', name: 'Dagger', type: 'weapon', quantity: 2, isEquipped: true }, { id: 't', name: "Thieves' Tools", type: 'misc', quantity: 1 }, { id: 'p', name: 'Healing Potion', type: 'potion', quantity: 1 }], spells: [], backgroundNotes: 'A guild courier framed for carrying forged seals.' } as Char,
    chapters: ['Find the forger', 'Expose the buyer', 'Clear your name']
  },
  {
    title: 'Front Desk Heiress', category: 'tiktok_drama', quest: 'Keep the family secret until the gala, then take back the hotel', location: 'The Grand Mirage lobby',
    intro: 'The Grand Mirage lobby glitters for tonight\'s investor gala. Behind the front desk, Sienna straightens her staff lanyard as the events manager, Corinne, snaps her fingers at her. "You. Carry Mr. Ashford\'s bags, and don\'t you dare speak to the guests." Across the lobby, a silver-haired man in a grey suit watches Sienna a little too long.',
    foes: [],
    hero: { ...base, id: 'h4', name: 'Sienna Hartley', roleClass: 'Hotel Front Desk Clerk', raceOrigin: 'Old-money family', level: 1, hp: 10, maxHp: 10, armorClass: 12, stats: { str: 10, dex: 14, con: 12, int: 15, wis: 14, cha: 16 }, inventory: [{ id: 'tk1', name: "Grandmother's Signet Ring (kept out of sight)", type: 'relic', quantity: 1 }, { id: 'tk2', name: 'Grand Mirage Staff ID Lanyard', type: 'misc', quantity: 1, isEquipped: true }, { id: 'tk3', name: 'Phone with a Private Bank App', type: 'misc', quantity: 1 }], spells: [], backgroundNotes: "Working the front desk under her mother's maiden name, keeping a family secret nobody at work suspects." } as Char,
    chapters: ['Survive the gala shift', 'Find out who is selling the hotel', 'Reveal who you are'],
    nudges: [
      'do your job but watch the people around you',
      'answer Corinne back, or quietly refuse an unfair order',
      'talk to the silver-haired man in the grey suit',
      'try to overhear or read something you should not (a skill check)',
      'handle a guest who humiliates you in public',
      'use your phone or a contact to check a secret',
      'confront the person who wronged you, carefully',
      'hint at who you really are without saying it',
      'make a bold move at the gala',
      'deliver your comeback'
    ]
  }
];

/** Turn by turn, what the player-bot is nudged toward, so each engine path is used. */
const NUDGES = [
  'look around or ask someone a question',
  'do something risky that needs a skill check (sneak, climb, pick a lock, persuade, search)',
  'pick a fight or attack an enemy if one is here; otherwise go looking for trouble',
  'keep fighting if there is a fight; otherwise move on toward the quest',
  'use a spell if you have one, or a clever trick',
  'drink a healing potion if hurt, otherwise talk to someone',
  'attack again, or chase a lead',
  'take a short rest if it is safe, otherwise press on',
  'do something bold toward the quest',
  'finish what you started this scene'
];

/** Categories without fights at their heart: the player-bot is steered toward people and choices. */
const GENTLE = new Set(['cozy_ghibli', 'romantic', 'real_life', 'tiktok_drama', 'psychedelic_trip']);
const GENTLE_NUDGES = [
  'look around or ask someone a question',
  'do something that needs a skill check (persuade, notice, sneak, convince)',
  'push back on someone or say what you really think',
  'follow up on a clue or a feeling',
  'do something kind, clever or surprising',
  'talk to someone you have not spoken to yet',
  'take a risk for what you want',
  'stop to rest, eat or think if it makes sense, otherwise press on',
  'do something bold toward your goal',
  'finish what you started this scene'
];

async function playerLine(exp: Exp, nudge: string): Promise<string> {
  callKind = 'player-bot';
  const last = exp.logs.filter((l) => l.sender === 'dm').slice(-2).map((l) => l.text).join('\n\n');
  const c = exp.character;
  const out = await llama({
    system: 'You are a player in a tabletop roleplaying game. Write what your hero does next, in first person, in one or two short sentences, like a real player typing. No narration of results, no dice, no quotes from the game master.',
    messages: [{ role: 'user', content: `Your hero: ${c.name}, ${c.raceOrigin} ${c.roleClass}, HP ${c.hp}/${c.maxHp}. Spells: ${c.spells?.join(', ') || 'none'}. Items: ${c.inventory.map((i) => `${i.name}${i.quantity > 1 ? ` x${i.quantity}` : ''}`).join(', ')}.\nEnemies here: ${(exp.gameWorldState.foes ?? []).filter((f) => f.hp > 0).map((f) => f.name).join(', ') || 'none'}.\nQuest: ${exp.gameWorldState.activeQuest}.\n\nThe game master just said:\n${last}\n\nThis turn, ${nudge}. What do you do?` }],
    temperature: 0.9,
    max_tokens: 80
  });
  return stripTemplateTokens(out.text).trim().replace(/^["']|["']$/g, '') || 'I look around.';
}

interface TurnLog { n: number; player: string; lines: string[]; checks: Array<[string, boolean]> }

const HP_NUMBERS = /\b\d+\s*(hp|hit points)\b/i;
const TEMPLATE = /<\|im_(start|end)\|>|<\/?(start_of_turn|end_of_turn)>|\[\/?INST\]|<\|eot_id\|>/;

/** One narrator call plus the engine's check of what it reported, as the play screen does it. */
async function narrate(exp: Exp, text: string, engineFacts: string[], checkResolved: boolean, t: TurnLog, engineActed: import('../src/engine/state').EngineActed = {}): Promise<Exp> {
  const logs = [...exp.logs, { id: `p_${uid()}`, sender: 'player' as const, text, timestamp: now() }];
  const temp: Exp = { ...exp, logs, pendingCheck: checkResolved ? null : exp.pendingCheck };
  callKind = 'narration';
  const started = Date.now();
  const data = await executeActionTurn({
    contents: buildDndContext(temp, logs, undefined, 16384).contents,
    category: temp.category, model: `gguf:${FILE}`, characterState: temp.character, world: temp.gameWorldState, engineFacts,
    rulesMode: rulesModeOf(temp), storyOutline: temp.storyOutline
  });
  const mode = rulesModeOf(temp);
  const eng = applyReported(temp.character, temp.gameWorldState, data.stateDelta, mode, Math.random, engineActed);
  // As the play screen: repeats and stray script are cleaned in code before the player sees them.
  const raw = data.text;
  data.text = cleanNarration(raw, [...exp.logs].reverse().find((l) => l.sender === 'dm')?.text);
  if (data.text !== raw) t.lines.push(`Cleanup removed: ${JSON.stringify(raw.length - data.text.length)} characters (repeat or stray script)`);
  const sheet = applyDelta(eng.character, eng.delta, mode);
  const character = syncSlots({ ...sheet.character }, mode);
  t.lines.push(`**GM** (${((Date.now() - started) / 1000).toFixed(1)} s${data.modelUsed ? `, ${data.modelUsed}` : ''}): ${data.text.replace(/\n+/g, ' ')}`);
  if (data.requiredCheck) t.lines.push(`Check asked: ${JSON.stringify(data.requiredCheck)}`);
  if (eng.notes.length || sheet.notes.length) t.lines.push(`Engine notes: ${[...eng.notes, ...sheet.notes].join(' | ')}`);
  if (eng.refused.length) t.lines.push(`Engine refused: ${eng.refused.join(' | ')}`);
  t.checks.push(['Narration not empty', !!data.text.trim()]);
  t.checks.push(['No chat-template tokens', !TEMPLATE.test(data.text)]);
  t.checks.push(['No HP numbers in the story', !HP_NUMBERS.test(data.text)]);
  // Stock AI names (src/content/names.ts) the setup did not already use.
  const stock = OVERUSED_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(data.text) && !exp.logs[0]?.text.includes(n) && !exp.character.name.includes(n));
  t.checks.push([`No stock AI names${stock.length ? ` (used ${stock.join(', ')})` : ''}`, !stock.length]);
  t.checks.push(['Local model answered (no fallback)', !!data.modelUsed && /gguf|gemma/i.test(data.modelUsed)]);
  const justRolled = checkResolved ? exp.pendingCheck : null;
  const repeat = !!(justRolled && data.requiredCheck && justRolled.skill.toLowerCase() === data.requiredCheck.skill.toLowerCase());
  const dmMsg = { id: `d_${uid()}`, sender: 'dm' as const, text: data.text, timestamp: now() };
  const turnNumber = logs.filter((l) => l.sender === 'player').length;
  let memory = memoryFromTurn(experienceMemory(temp), turnNumber, data.stateDelta, null);
  // Location, chapter and ending go through applyWorld, as on the play screen.
  const worldNow = applyWorld({ ...temp, gameWorldState: eng.world }, eng.delta, [], turnNumber).gameWorldState;
  const oldLoc = temp.gameWorldState.currentLocation ?? '';
  const newLoc = worldNow.currentLocation ?? '';
  if (newLoc && newLoc !== oldLoc) {
    memory = startScene(memory, dndTurns([...logs, dmMsg]).length - 1, newLoc, oldLoc);
    t.lines.push(`Scene change: ${oldLoc} -> ${newLoc}`);
  }
  if (data.requiredCheck && !narratorCheck(data.requiredCheck, !!engineActed.fight && !!temp.gameWorldState.foes?.length)) {
    t.lines.push(`Dropped narrator ${data.requiredCheck.kind} check after the foes' turn: ${JSON.stringify(data.requiredCheck)}`);
  }
  const downed = mode === 'full5e' && character.hp <= 0;
  return {
    ...temp, character, gameWorldState: worldNow, memory,
    logs: [...logs, dmMsg, ...[...eng.notes, ...sheet.notes].map((n) => ({ id: `s_${uid()}`, sender: 'system' as const, text: `🎲 ${n}`, timestamp: now() }))],
    pendingCheck: downed ? null : repeat ? null : narratorCheck(data.requiredCheck, !!engineActed.fight && !!temp.gameWorldState.foes?.length)
  };
}

/** Rolls a pending check like the Roll button, then sends the result to the narrator. */
async function roll(exp: Exp, t: TurnLog): Promise<Exp> {
  const check = exp.pendingCheck as Check;
  const mode = rulesModeOf(exp);
  const plan = planFor(exp.character, check, mode);
  let natural: number | undefined;
  let total: number | undefined;
  if (plan) {
    const a = d20();
    const b = d20();
    natural = plan.roll === 'advantage' ? Math.max(a, b) : plan.roll === 'disadvantage' ? Math.min(a, b) : a;
    total = natural + plan.modifier;
  }
  const r = resolveRoll(exp.character, exp.gameWorldState, check, mode, natural, total);
  t.lines.push(`Roll: ${plan ? `${plan.label} d20=${natural} total=${total}` : 'no d20'} -> ${r.facts.join(' ')}`);
  const next = { ...exp, character: r.character, gameWorldState: r.world };
  const before = next.character.hp;
  const out = await narrate(next, resultMessage(r), [], true, t, RESULT_TURN);
  const narration = out.logs.filter((l) => l.sender === 'dm').at(-1)!.text.toLowerCase();
  // The hero's own attack is the first fact; foes' attacks follow.
  const hit = check.kind === 'attack' && /: HIT\./.test(r.facts[0] ?? '');
  const miss = check.kind === 'attack' && /: MISS\./.test(r.facts[0] ?? '');
  // Only the hero's own blow counts: "its own missed strikes" about a foe is fine.
  if (hit) t.checks.push(['Hit not narrated as a miss', !/\byou miss|\byour [a-z ]{0,25}\b(miss(es|ed)?|whiffs?|goes wide|glances? off harmlessly)\b/.test(narration)]);
  if (miss) t.checks.push(['Miss not narrated as a hit', !/\b(cuts? (into|through)|slices? (into|through)|draws blood|falls dead|slain)\b/.test(narration)]);
  if (r.facts.some((f) => /\bFAIL(S|ED|URE)?\b/.test(f)) && check.kind !== 'attack') t.checks.push(['Failed check not narrated as success', !/\b(unnoticed|undetected|succeed|success)\b/.test(narration)]);
  if (out.character.hp !== before) t.lines.push(`HP moved after the result reply: ${before} -> ${out.character.hp}`);
  return out;
}

async function playTurn(exp: Exp, n: number): Promise<{ exp: Exp; log: TurnLog }> {
  // A check is waiting: the player presses Roll, as most players would.
  if (exp.pendingCheck && exp.pendingCheck.kind !== 'death_save') {
    const t: TurnLog = { n, player: `(presses Roll: ${exp.pendingCheck.skill}${exp.pendingCheck.target ? ` on ${exp.pendingCheck.target}` : ''})`, lines: [], checks: [] };
    return { exp: await roll(exp, t), log: t };
  }
  const nudges = SETUPS.find((x) => x.title === exp.title)?.nudges ?? (GENTLE.has(exp.category) ? GENTLE_NUDGES : NUDGES);
  const text = await playerLine(exp, nudges[(n - 1) % nudges.length]);
  const t: TurnLog = { n, player: text, lines: [], checks: [] };
  let facts: string[] = [];
  let acted: import('../src/engine/state').EngineActed = {};
  let cur = exp;
  if (needsIntent(text, exp.character, exp.gameWorldState)) {
    callKind = 'intent';
    const lastGm = [...exp.logs].reverse().find((l) => l.sender === 'dm')?.text;
    const started = Date.now();
    const intent = await readIntent(exp.character, exp.gameWorldState, text, lastGm);
    t.lines.push(`Intent (${((Date.now() - started) / 1000).toFixed(1)} s): ${JSON.stringify(intent)}`);
    t.checks.push(['Intent read', !!intent]);
    if (intent) {
      const step = engineStep(intent, exp.character, exp.gameWorldState, rulesModeOf(exp));
      if (step.kind === 'clarify') {
        t.lines.push(`Clarify: ${step.question}`);
        const logs = [...exp.logs, { id: `p_${uid()}`, sender: 'player' as const, text, timestamp: now() }, { id: `d_${uid()}`, sender: 'dm' as const, text: step.question, timestamp: now() }];
        return { exp: { ...exp, logs }, log: t };
      }
      if (step.kind === 'roll') {
        t.lines.push(`Engine: roll ${JSON.stringify(step.check)}${step.notes.length ? ` (${step.notes.join(' ')})` : ''}`);
        const logs = [...exp.logs, { id: `p_${uid()}`, sender: 'player' as const, text, timestamp: now() }];
        return { exp: await roll({ ...exp, logs, character: step.character, gameWorldState: step.world, pendingCheck: step.check }, t), log: t };
      }
      facts = step.facts;
      acted = { potion: intent.action === 'use_item', rest: intent.action === 'rest', fight: !!exp.gameWorldState.foes?.length && !['talk', 'look'].includes(intent.action) };
      if (facts.length) t.lines.push(`Engine facts: ${facts.join(' ')}`);
      cur = { ...exp, character: step.character, gameWorldState: step.world };
    }
  } else {
    t.lines.push('Intent: skipped (plain talk)');
  }
  const out = await narrate(cur, text, facts, false, t, acted);
  // A check the narrator asked for is rolled on the next turn, when the player presses Roll.
  return { exp: out, log: t };
}

const md: string[] = [`# Campaign eval (${GEMINI ? 'Gemini dry run' : FILE}, ${now().slice(0, 16)}Z)`, ''];
let pass = 0;
let total = 0;
const summary: string[] = [];

function tally(name: string, checks: Array<[string, boolean]>) {
  pass += checks.filter(([, ok]) => ok).length;
  total += checks.length;
  return checks.filter(([, ok]) => !ok).length;
}

async function playCampaign(start: Exp, label: string): Promise<void> {
  let exp = start;
  let failed = 0;
  let turnsPlayed = 0;
  for (let n = 1; n <= numTurns; n++) {
    let log: TurnLog;
    try {
      const r = await playTurn(exp, n);
      exp = r.exp;
      log = r.log;
    } catch (e) {
      log = { n, player: '(turn failed)', lines: [`Error: ${(e as Error).message}`], checks: [['Turn ran', false]] };
    }
    const c = exp.character;
    log.checks.push(['HP within 0..max', c.hp >= 0 && c.hp <= c.maxHp]);
    md.push(`### Turn ${n}`, '', `**Player:** ${log.player}`, '', ...log.lines.map((l) => `- ${l}`), `- Sheet: HP ${c.hp}/${c.maxHp}; foes ${(exp.gameWorldState.foes ?? []).map((f) => `${f.name} ${f.hp}/${f.maxHp}`).join(', ') || 'none'}; location ${exp.gameWorldState.currentLocation}`, '', ...log.checks.map(([name, ok]) => `- ${ok ? 'PASS' : 'FAIL'}: ${name}`), '');
    const bad = tally(label, log.checks);
    failed += bad;
    turnsPlayed = n;
    console.log(`${label} turn ${n}: ${bad} failed checks`);
    if (c.hp <= 0) {
      md.push('_The hero is down; this campaign ends here._', '');
      break;
    }
  }
  const scenes = experienceMemory(exp).scenes ?? [];
  md.push(`Scenes started: ${scenes.map((x) => x.title).join(' / ') || 'none'}`, '');
  summary.push(`| ${label} | ${turnsPlayed} | ${failed} | ${exp.character.hp}/${exp.character.maxHp} |`);
}

// The built-in setups (EVAL_PICK=4, or 2,4, plays only those, by number).
const picked = process.env.EVAL_PICK ? process.env.EVAL_PICK.split(',').map((x) => SETUPS[Number(x) - 1]).filter(Boolean) : SETUPS.slice(0, numCampaigns);
for (const s of process.env.EVAL_CATEGORIES ? [] : picked) {
  const exp: Exp = {
    id: `e_${uid()}`, userId: 'eval', title: s.title, category: s.category, description: '', model: `gguf:${FILE}`, createdAt: now(), updatedAt: now(),
    character: s.hero,
    gameWorldState: { currentLocation: s.location, timeOfDay: 'Night', activeQuest: s.quest, dangerLevel: 'Moderate', customNotes: '', currentChapter: 1, foes: addFoes([], s.foes, 3).foes },
    logs: [{ id: 'l0', sender: 'dm', text: s.intro, timestamp: now() }],
    mapData: {} as never,
    storyOutline: { chapters: s.chapters } as never
  } as Exp;
  md.push(`## ${s.title} (${s.hero.name}, ${s.hero.roleClass}, ${rulesModeOf(exp)})`, '', `> ${s.intro}`, '');
  await playCampaign(exp, s.title);
}

type Category = (typeof CATEGORY_IDS)[number];
type Draft = import('../src/setup/types').SetupDraft;
const PRONOUNS = ['she/her', 'he/him', 'they/them'];

/** The launch menu's Roll: a fresh AI story (master prompt, story check, one rewrite if it fails). */
async function rolledDraft(cat: Category, pronouns: string, setup: string[]): Promise<Draft> {
  const inspiration = pickInspiration(cat);
  const shape = pickShape();
  callKind = 'story-roll';
  const started = Date.now();
  const pkg = await rollStory({ category: cat, pronouns, pronounsChosen: true, rulesMode: rulesModeFor(cat), inspiration, mode: 'fresh', shape });
  setup.push(`Story roll (${((Date.now() - started) / 1000).toFixed(0)} s): check ${pkg.check.ran ? (pkg.check.pass ? 'passed' : `failed (${pkg.check.problems.join('; ')})${pkg.check.rewritten ? ', rewritten' : ''}`) : `did not run${pkg.check.error ? ` (${pkg.check.error})` : ''}`}`);
  return applyPackage(null, pkg, { category: cat, inspiration, source: 'ai' });
}

/**
 * A hero and story typed in by hand, in the menu's order: the name, then the story and title
 * (which rebuilds the outline and sheet around them, keeping the name and title), then class,
 * origin and looks.
 */
async function handDraft(cat: Category, setup: string[]): Promise<{ draft: Draft; pronouns: string }> {
  const h = HAND_HEROES[cat];
  const opener = randomOpener(cat);
  if (!opener) throw new Error(`no opener for ${cat}`);
  let d = draftFromOpener(cat, opener, h.pronouns);
  d = typeHeroField(d, 'name', h.name);
  d = applyStoryEdit(d, { title: h.title, premise: h.premise });
  callKind = 'story-roll';
  const started = Date.now();
  const pkg = await rollStory({ category: cat, pronouns: h.pronouns, pronounsChosen: true, rulesMode: rulesModeFor(cat), inspiration: d.inspiration, mode: 'adapt', fixed: { premise: d.premise, name: d.hero.name, title: d.title } });
  setup.push(`Rebuild around the typed story (${((Date.now() - started) / 1000).toFixed(0)} s): check ${pkg.check.ran ? (pkg.check.pass ? 'passed' : `failed (${pkg.check.problems.join('; ')})${pkg.check.rewritten ? ', rewritten' : ''}`) : 'did not run'}; the AI's hero was ${pkg.hero.roleClass}, ${pkg.hero.origin}`);
  d = applyPackage(d, pkg, { category: cat, inspiration: d.inspiration, source: 'player', keepName: true, keepTitle: true });
  d = typeHeroField(d, 'roleClass', h.roleClass);
  d = typeHeroField(d, 'origin', h.origin);
  d = typeHeroField(d, 'appearance', h.appearance);
  return { draft: d, pronouns: h.pronouns };
}

/** Initialize: the sheet, the AI's Chapter One opening, and the campaign as App.tsx builds it. */
async function startCampaign(cat: Category, d: Draft, pronouns: string, setup: string[], checks: Array<[string, boolean]>): Promise<Exp> {
  const rulesMode = rulesModeFor(cat);
  const category = CATEGORIES_DATA.find((c) => c.id === cat)!;
  const character = toCharacterSheet(d, { pronouns, rulesMode, category });
  callKind = 'chapter-one';
  const started = Date.now();
  const res = await generateChapterOneAI({ category: cat, storyBlurb: d.premise, storyOutline: d.outline, characterState: character, model: `gguf:${FILE}`, inspiration: d.inspiration });
  setup.push(`Chapter One (${((Date.now() - started) / 1000).toFixed(0)} s${res.modelUsed ? `, ${res.modelUsed}` : ''})${res.failure ? `: FAILED ${JSON.stringify(res.failure)}` : ''}`);
  checks.push(['Chapter One written by the local model', !res.failure && !!res.text?.trim() && /gguf|gemma/i.test(res.modelUsed ?? '')]);
  checks.push(['Chapter One has no chat-template tokens', !TEMPLATE.test(res.text ?? '')]);
  const outline = d.outline;
  return {
    id: `e_${uid()}`, userId: 'eval', title: d.title, category: cat, description: d.premise, model: `gguf:${FILE}`, createdAt: now(), updatedAt: now(),
    character: { ...character, inventory: character.inventory.length ? character.inventory : getCategoryDefaultInventory(cat) },
    gameWorldState: { currentLocation: 'Unknown', timeOfDay: outline?.startingCircumstances || 'Daybreak', activeQuest: outline?.immediateGoal || 'Begin your adventure', dangerLevel: 'Safe', customNotes: outline?.backstory || '', currentChapter: 1 },
    logs: [{ id: 'l0', sender: 'dm', text: res.text?.trim() || d.premise, timestamp: now(), suggestedActions: res.suggestedActions }],
    mapData: {} as never,
    storyOutline: outline,
    inspiration: d.inspiration,
    rulesMode,
    book: 1,
    pendingCheck: null,
    activeAlert: null
  } as Exp;
}

const cats = !process.env.EVAL_CATEGORIES ? [] : process.env.EVAL_CATEGORIES === 'all' ? [...CATEGORY_IDS] : (process.env.EVAL_CATEGORIES.split(',').filter((c) => (CATEGORY_IDS as readonly string[]).includes(c)) as Category[]);
const kinds = process.env.EVAL_SETUP === 'roll' ? ['roll'] : process.env.EVAL_SETUP === 'hand' ? ['hand'] : ['roll', 'hand'];
for (const cat of cats) {
  for (const kind of kinds) {
    const label = `${cat} (${kind === 'roll' ? 'rolled story' : 'hand-made hero'})`;
    const setup: string[] = [];
    const checks: Array<[string, boolean]> = [];
    let exp: Exp;
    try {
      const { draft, pronouns } = kind === 'roll' ? await (async () => { const p = PRONOUNS[Math.floor(Math.random() * 3)]; return { draft: await rolledDraft(cat, p, setup), pronouns: p }; })() : await handDraft(cat, setup);
      if (kind === 'hand') {
        const h = HAND_HEROES[cat];
        checks.push(['Typed name, title and story kept', draft.hero.name === h.name && draft.title === h.title && draft.premise === h.premise]);
      }
      exp = await startCampaign(cat, draft, pronouns, setup, checks);
    } catch (e) {
      setup.push(`Setup FAILED: ${(e as Error).message}`);
      checks.push(['Setup ran', false]);
      md.push(`## ${label}`, '', ...setup.map((l) => `- ${l}`), '', ...checks.map(([n, ok]) => `- ${ok ? 'PASS' : 'FAIL'}: ${n}`), '');
      summary.push(`| ${label} | 0 | ${tally(label, checks)} | setup failed |`);
      continue;
    }
    const c = exp.character;
    md.push(
      `## ${label}: ${exp.title}`, '',
      `**Hero:** ${c.name} (${c.gender}), ${c.raceOrigin} ${c.roleClass}, HP ${c.hp}/${c.maxHp}, AC ${c.armorClass}, ${rulesModeOf(exp)}. Gear: ${c.inventory.map((i) => i.name).join(', ') || 'none'}. Spells: ${c.spells?.join(', ') || 'none'}.`, '',
      `**Story:** ${exp.description}`, '',
      ...setup.map((l) => `- ${l}`), '',
      `> ${exp.logs[0].text.replace(/\n+/g, ' ')}`, '',
      ...checks.map(([n, ok]) => `- ${ok ? 'PASS' : 'FAIL'}: ${n}`), ''
    );
    tally(label, checks);
    await playCampaign(exp, label);
  }
}
if (summary.length) md.push('## Summary', '', '| Campaign | Turns | Failed checks | HP at end |', '|---|---|---|---|', ...summary, '');

const byKind = new Map<string, CallStat[]>();
for (const c of calls) byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c]);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
md.push('## Timings', '', '| Call | Count | Failed | Avg time | Avg prompt tokens | Avg cached | Avg out tokens | Avg tok/s |', '|---|---|---|---|---|---|---|---|');
for (const [kind, xs] of byKind) {
  const ok = xs.filter((x) => x.ok);
  md.push(`| ${kind} | ${xs.length} | ${xs.length - ok.length} | ${(avg(ok.map((x) => x.ms)) / 1000).toFixed(1)} s | ${avg(ok.map((x) => x.promptTokens ?? 0)).toFixed(0)} | ${avg(ok.map((x) => x.cachedTokens ?? 0)).toFixed(0)} | ${avg(ok.map((x) => x.outTokens ?? 0)).toFixed(0)} | ${avg(ok.map((x) => x.tps ?? 0)).toFixed(1)} |`);
}
md.push('', `**${pass} of ${total} checks passed.**`);
const outFile = process.env.EVAL_OUT || 'campaign-eval.md';
writeFileSync(outFile, md.join('\n'));
console.log(`\n${pass}/${total} checks passed. Transcript: ${outFile}`);
