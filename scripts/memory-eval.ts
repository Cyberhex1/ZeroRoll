/**
 * Memory eval (local-model engine, PR 3): one real memory-worker call over a fixed 22-message
 * log with two scenes, checked for scene summaries and lorebook keys. Never a stub.
 *
 *   NODE_USE_ENV_PROXY=1 GEMINI_MODEL=gemini-3.5-flash-lite npx vite-node scripts/memory-eval.ts
 */
class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage();
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error('Set GEMINI_API_KEY.');
  process.exit(1);
}
localStorage.setItem('zeroroll_ai_provider', 'gemini');
localStorage.setItem('zeroroll_key_gemini', key);
localStorage.setItem('zeroroll_model_gemini', process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite');

const { complete } = await import('../src/ai/router');
const { summarize } = await import('../src/memory/summarizer');
const { emptyMemory, startScene } = await import('../src/memory/memoryStore');

const log: Array<[string, string]> = [
  ['I knock on the mill door.', 'A young woman opens it a crack. She says her name is Mara, the miller\'s daughter, and that her father Odo went into the cellar three nights ago and never came up.'],
  ['I ask Mara why she hasn\'t gone after him.', 'She shows you a bandaged hand: something with small teeth bit her on the stairs. She begs you to bring Odo back and promises the family\'s old silver ring as payment.'],
  ['I agree and ask for a lantern.', 'Mara gives you a tin lantern and warns that the cellar key is lost; Odo kept it on a red cord around his neck.'],
  ['I look around the mill floor.', 'Flour dust shows small clawed prints leading from a grain chute to the cellar door, which hangs open, its lock smashed from below.'],
  ['I check the grain chute.', 'Inside the chute you find a scrap of red cord, gnawed through, and a goblin arrow with black fletching.'],
  ['I pocket the cord and go down the stairs.', 'The stairs creak. Halfway down, the lantern shows goblin scratch-marks on the wall: a crude sign of a broken moon.'],
  ['I keep going.', 'The cellar is wide and damp. Sacks are torn open; a tunnel has been dug through the far wall, smelling of wet earth and smoke.'],
  ['I listen at the tunnel.', 'Far off, goblin voices argue in a sing-song tongue, and a man coughs: weak, but alive.'],
  ['I call out quietly for Odo.', 'The coughing stops. A hoarse voice whispers "Here... they keep me for the Moon Chief." Then goblin footsteps come closer.'],
  ['I hide behind the sacks.', 'Two goblins pass with a sack of flour between them, grumbling about the Moon Chief\'s hunger. They do not see you.'],
  ['I follow them into the tunnel.', 'The tunnel slopes down to a cave lit by a smoky fire. Odo sits tied to a post; around his neck, the cellar key on what is left of the red cord.']
];
const turns = log.flatMap(([p, d]) => [{ role: 'user' as const, content: p }, { role: 'assistant' as const, content: d }]);
// Scene 2 starts when the hero goes down the stairs (message index 11).
const memory = startScene(emptyMemory(), 11, 'The Mill Cellar', 'The Old Mill');
const r = await summarize({ ...memory, summarizedThrough: 0 }, [...turns, ...turns.slice(0, 12)], complete);
const checks: Array<[string, boolean]> = [
  ['Reply was read', r.ok],
  ['Both scenes got a summary', (r.memory.scenes ?? []).every((s) => !!s.summary)],
  ['Some fact has lorebook keys', r.memory.pending.some((p) => p.keys?.length)],
  ['Mara or Odo is a key', r.memory.pending.some((p) => (p.keys ?? []).some((k) => /mara|odo/i.test(k)))]
];
console.log(JSON.stringify({ scenes: r.memory.scenes, pending: r.memory.pending.map((p) => ({ text: p.text, keys: p.keys })), summary: r.memory.summary.slice(0, 400) }, null, 2));
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
