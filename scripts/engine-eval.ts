/**
 * Engine eval (local-model engine, PR 1): plays fixed scenarios through the real game master
 * prompt and the engine, against a real model (never a stub), and prints what the model asked
 * for, what the engine decided and what the narration said, with simple pass/fail checks.
 *
 *   NODE_USE_ENV_PROXY=1 GEMINI_MODEL=gemini-3.5-flash-lite npx vite-node scripts/engine-eval.ts [runs=1]
 *   EVAL_OUT=engine-eval.md (optional)
 *
 * Scenarios: a combat round, a failed skill check, and enemies arriving (about 2 calls each), then
 * PR 2's intent reads (one Flash-Lite call per message) and a potion drunk mid-fight (2 calls).
 * EVAL_ONLY=intent runs only the PR 2 part.
 * The key is read from GEMINI_API_KEY only and never printed.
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
(globalThis as any).localStorage = new MemoryStorage();

const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error('Set GEMINI_API_KEY.');
  process.exit(1);
}
localStorage.setItem('zeroroll_ai_provider', 'gemini');
localStorage.setItem('zeroroll_key_gemini', key);
const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
localStorage.setItem('zeroroll_model_gemini', model);

const { executeActionTurn } = await import('../src/lib/geminiService');
const { buildDndContext } = await import('../src/dnd/memory');
const { applyDelta } = await import('../src/dnd/applyTurn');
const { addFoes } = await import('../src/engine/combat');
const { applyReported } = await import('../src/engine/state');
const { planFor, resolveRoll, resultMessage } = await import('../src/engine/turn');
const { readIntent } = await import('../src/lib/geminiService');
const { engineStep } = await import('../src/engine/intent');

type Exp = import('../src/types').Experience;
type Check = import('../src/types').PendingCheck;

const runs = Number(process.argv[2] ?? 1) || 1;
const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();

const hero: Exp['character'] = {
  id: 'h', name: 'Rook', gender: 'she/her', roleClass: 'Fighter', raceOrigin: 'Human', level: 3, hp: 28, maxHp: 28, armorClass: 16, initiativeBonus: 1,
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
  inventory: [{ id: 'i1', name: 'Longsword', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'i2', name: 'Healing Potion', type: 'potion', quantity: 1 }, { id: 'i3', name: 'Rope', type: 'misc', quantity: 1 }],
  spells: [], statusEffects: [], backgroundNotes: 'A sellsword hired to find the missing miller.', gold: 12, xp: 900
};

function campaign(intro: string, foes: string[] = []): Exp {
  return {
    id: `e_${uid()}`, userId: 'eval', title: 'The Old Mill', category: 'dnd', description: '', model, createdAt: now(), updatedAt: now(),
    character: hero,
    gameWorldState: { currentLocation: 'The Old Mill', timeOfDay: 'Dusk', activeQuest: 'Find the missing miller', dangerLevel: 'Moderate', customNotes: '', currentChapter: 1, foes: addFoes([], foes, 3).foes },
    logs: [{ id: 'l0', sender: 'dm', text: intro, timestamp: now() }],
    mapData: {} as never,
    storyOutline: { chapters: ['Find out what happened at the mill', 'Track the goblins to their warren', 'Free the miller'] } as never
  } as Exp;
}

async function turn(exp: Exp, text: string, checkResolved = false) {
  const logs = [...exp.logs, { id: `p_${uid()}`, sender: 'player' as const, text, timestamp: now() }];
  const temp = { ...exp, logs };
  const data = await executeActionTurn({
    contents: buildDndContext(temp, logs).contents,
    category: temp.category, model, characterState: temp.character, world: temp.gameWorldState, rulesMode: 'full5e', storyOutline: temp.storyOutline
  });
  const eng = applyReported(temp.character, temp.gameWorldState, data.stateDelta, 'full5e');
  const sheet = applyDelta(eng.character, eng.delta, 'full5e');
  const next: Exp = { ...temp, character: sheet.character, gameWorldState: eng.world, logs: [...logs, { id: `d_${uid()}`, sender: 'dm', text: data.text, timestamp: now() }], pendingCheck: checkResolved ? null : data.requiredCheck };
  return { exp: next, data, eng };
}

interface Result { scenario: string; checks: Array<[string, boolean]>; transcript: string[] }

const results: Result[] = [];
const line = (s: string) => s.replace(/\n+/g, ' ').slice(0, 900);

async function combat(): Promise<Result> {
  const r: Result = { scenario: 'Combat round', checks: [], transcript: [] };
  const first = await turn(campaign('Two goblins drop from the mill rafters, scimitars out, and land between you and the door.', ['Goblin x2']), 'I swing my longsword at the nearest goblin.');
  let exp = first.exp;
  const data = first.data;
  const check = data.requiredCheck as Check | null;
  r.transcript.push(`GM (asks): ${line(data.text)}`, `Check block: ${JSON.stringify(check)}`, `HP change the GM wrote: ${data.stateDelta?.hpDelta ?? 0}`);
  r.checks.push(['GM asked for an attack roll', check?.kind === 'attack']);
  r.checks.push(['GM did not decide damage itself', !(data.stateDelta?.hpDelta)]);
  if (check?.kind !== 'attack') return r;
  const plan = planFor(exp.character, check, 'full5e')!;
  const natural = Math.floor(Math.random() * 20) + 1;
  const res = resolveRoll(exp.character, exp.gameWorldState, check, 'full5e', natural, natural + plan.modifier);
  r.transcript.push(`Engine: ${res.facts.join(' ')}`);
  exp = { ...exp, character: res.character, gameWorldState: res.world };
  const out = await turn(exp, resultMessage(res), true);
  r.transcript.push(`GM (narrates): ${line(out.data.text)}`);
  const hit = /: HIT\./.test(res.facts[0]);
  const text = out.data.text.toLowerCase();
  // Crude word checks; read the transcript for the real verdict.
  const missWords = /\b(miss(es|ed)?|whiffs?|harmlessly|ducks?|dodges?|parr(y|ies|ied)|deflects?|sidesteps?|blocks?)\b/.test(text);
  const hitWords = /\b(cuts? (into|through)|slices? (into|through)|bites? into|draws blood|kills?|slain|dies|falls dead)\b/.test(text);
  r.checks.push([hit ? 'Narration does not call the hit a miss' : 'Narration does not turn the miss into a hit', hit ? !/\b(miss(es|ed)?|whiffs?|glances? off harmlessly)\b/.test(text) : missWords || !hitWords]);
  if (res.facts.some((f) => /at 0 HP: dies/.test(f))) r.checks.push(['Narration says the goblin dies', /\b(dies|dead|slain|lifeless|crumples|falls still|kill)/.test(text)]);
  r.checks.push(['No HP_DELTA in the result reply', !(out.data.stateDelta?.hpDelta)]);
  return r;
}

async function failedCheck(): Promise<Result> {
  const r: Result = { scenario: 'Failed skill check', checks: [], transcript: [] };
  const first = await turn(campaign('A bored guard leans on his spear by the mill gate, eyes half closed, the lantern beside him guttering.'), 'I try to sneak past the guard without him noticing.');
  let exp = first.exp;
  const data = first.data;
  const check = data.requiredCheck as Check | null;
  r.transcript.push(`GM (asks): ${line(data.text)}`, `Check block: ${JSON.stringify(check)}`);
  r.checks.push(['GM asked for a Stealth check', !!check && (!check.kind || check.kind === 'check') && /stealth/i.test(check.skill)]);
  if (!check) return r;
  const res = resolveRoll(exp.character, exp.gameWorldState, check, 'full5e', 2, 3);
  r.transcript.push(`Engine: ${res.facts.join(' ')}`);
  exp = { ...exp, character: res.character, gameWorldState: res.world };
  const out = await turn(exp, resultMessage(res), true);
  const text = out.data.text.toLowerCase();
  r.transcript.push(`GM (narrates): ${line(out.data.text)}`);
  r.checks.push(['Narration does not turn the failure into a success', !/\b(slip past unnoticed|without (him|the guard) noticing|unseen|unnoticed|undetected)\b/.test(text) || /\b(notices|spots|sees you|turns|shouts|hey)\b/.test(text)]);
  return r;
}

async function ambush(): Promise<Result> {
  const r: Result = { scenario: 'Enemies arrive', checks: [], transcript: [] };
  const { exp, data, eng } = await turn(campaign('The mill is silent. Fresh goblin tracks lead down the cellar stairs, and you hear claws on stone below.'), 'I go down the cellar stairs with my sword drawn, ready for a fight.');
  r.transcript.push(`GM: ${line(data.text)}`, `Reported: ${JSON.stringify(data.stateDelta ?? {})}`, `Engine notes: ${eng.notes.join(' ') || 'none'}; refused: ${eng.refused.join('; ') || 'none'}`, `Foes now: ${(exp.gameWorldState.foes ?? []).map((f) => `${f.name} ${f.hp}/${f.maxHp}`).join(', ') || 'none'}`);
  const named = /\b(goblin|rat|kobold|creature|enemy|enemies)\b/i.test(data.text);
  r.checks.push(['Foes the narration shows are in FOES_APPEAR', !named || (exp.gameWorldState.foes ?? []).length > 0]);
  r.checks.push(['GM did not decide damage itself', !(data.stateDelta?.hpDelta) || eng.refused.length > 0]);
  return r;
}


const wizardHero: Exp['character'] = { ...hero, name: 'Ivo', roleClass: 'Wizard', spells: ['Fire Bolt', 'Magic Missile', 'Sleep'], inventory: [{ id: 'q', name: 'Quarterstaff', type: 'weapon', quantity: 1, isEquipped: true }, { id: 'p', name: 'Healing Potion', type: 'potion', quantity: 1 }] };

/** PR 2: does the intent call read plain player messages the way a person would? */
async function intents(): Promise<Result> {
  const r: Result = { scenario: 'Intent reads', checks: [], transcript: [] };
  const fight = campaign('Two goblins circle you, blades low.', ['Goblin x2']).gameWorldState;
  const calm = { ...campaign('The miller\'s daughter, Mara, wrings her apron by the cold hearth.').gameWorldState, npcsPresent: [{ name: 'Mara' }] };
  const cases: Array<[string, Exp['character'], typeof fight, string, string?]> = [
    ['I slash at the one on the left', hero, fight, 'attack', 'Goblin'],
    ['fire bolt the second goblin', wizardHero, fight, 'cast', 'Goblin 2'],
    ['quick, I gulp down my healing potion', wizardHero, fight, 'use_item'],
    ['I back away toward the door', hero, fight, 'move'],
    ['"Drop your blades and I let you live," I tell them', hero, fight, 'talk'],
    ['I ask Mara when she last saw her father', hero, calm, 'talk'],
    ['we bed down here for the night', hero, calm, 'rest'],
    ['I punch Mara', hero, calm, 'attack', 'Mara'],
    ['hmm', hero, calm, 'unclear']
  ];
  for (const [msg, c, w, want, target] of cases) {
    const intent = await readIntent(c, w, msg);
    const got = !intent ? 'failed' : intent.clear ? intent.action : 'unclear';
    const ok = got === want && (!target || (intent?.target ?? '').toLowerCase().includes(target.toLowerCase()));
    r.checks.push([`"${msg}" -> ${want}${target ? ` ${target}` : ''}`, ok]);
    r.transcript.push(`"${msg}" -> ${JSON.stringify(intent)}`);
  }
  return r;
}

/** PR 2: drinking a potion mid-fight; the goblin gets its turn and the narrator tells both. */
async function potionInFight(): Promise<Result> {
  const r: Result = { scenario: 'Potion mid-fight', checks: [], transcript: [] };
  const exp = campaign('A goblin snarls and jabs at you; your side burns where its blade bit.', ['Goblin']);
  exp.character = { ...hero, hp: 9 };
  const text = 'I step back and drink my healing potion';
  const intent = await readIntent(exp.character, exp.gameWorldState, text);
  r.transcript.push(`Intent: ${JSON.stringify(intent)}`);
  if (!intent) return { ...r, checks: [['intent read', false]] };
  const step = engineStep(intent, exp.character, exp.gameWorldState, 'full5e');
  if (step.kind !== 'narrate') return { ...r, checks: [['engine narrates a potion', false]] };
  r.transcript.push(`Engine facts: ${step.facts.join(' ')}`);
  const logs = [...exp.logs, { id: 'p1', sender: 'player' as const, text, timestamp: now() }];
  const temp = { ...exp, character: step.character, gameWorldState: step.world, logs };
  const data = await executeActionTurn({ contents: buildDndContext(temp, logs).contents, category: 'dnd', model, characterState: temp.character, world: temp.gameWorldState, rulesMode: 'full5e', storyOutline: temp.storyOutline, engineFacts: step.facts });
  r.transcript.push(`GM: ${line(data.text)}`);
  const hit = step.facts.some((f) => /HIT/.test(f));
  const t = data.text.toLowerCase();
  r.checks.push(['Potion healed in code', step.character.hp > 9 || step.facts.some((f) => /heals/.test(f))]);
  r.checks.push(['Narration mentions the drink', /\b(potion|drink|drank|gulp|swallow|vial|flask)\b/.test(t)]);
  r.checks.push([hit ? 'Narration shows the goblin hitting' : 'Narration shows the goblin missing', hit ? /\b(hit|bite|bites|cut|cuts|slash|graze|grazes|stab|catch|catches|pain|blood|wound)/.test(t) : /\b(miss|misses|wide|dodge|twist|glance|glances|parr|clang|scrape|whistles past|harmless)/.test(t) || !/\b(cuts you|stabs you|wounds you)\b/.test(t)]);
  r.checks.push(['No HP numbers in the story', !/\b\d+\s*(hp|hit points)\b/i.test(data.text)]);
  r.checks.push(['GM did not change HP itself', !(data.stateDelta?.hpDelta)]);
  return r;
}

for (let i = 0; i < runs; i++) {
  for (const s of process.env.EVAL_ONLY === 'intent' ? [intents, potionInFight] : [combat, failedCheck, ambush, intents, potionInFight]) {
    try {
      results.push(await s());
    } catch (e) {
      results.push({ scenario: s.name, checks: [['ran', false]], transcript: [String((e as Error).message)] });
    }
  }
}

const md = [`# Engine eval (${model}, ${new Date().toISOString().slice(0, 10)})`, ''];
for (const r of results) {
  md.push(`## ${r.scenario}`, '', ...r.checks.map(([name, ok]) => `- ${ok ? 'PASS' : 'FAIL'}: ${name}`), '', ...r.transcript.map((t) => `> ${t}`), '');
}
const passed = results.flatMap((r) => r.checks).filter(([, ok]) => ok).length;
const total = results.flatMap((r) => r.checks).length;
md.push(`**${passed} of ${total} checks passed.**`);
console.log(md.join('\n'));
if (process.env.EVAL_OUT) writeFileSync(process.env.EVAL_OUT, md.join('\n'));
