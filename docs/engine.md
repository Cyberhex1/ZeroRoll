# Game engine (D&D mode)

The app owns game state and rules so the model, even a small local one, mostly narrates.
Code lives in `src/engine/`. All of it is pure and takes an injected `rand` for tests.

## One turn

1. **Intent** (`intent.ts`, `readIntent` in `geminiService.ts`). Code first checks whether the
   message needs reading at all (`needsIntent`: foes present, or fight, spell, item or rest words).
   If it does, one short JSON call on the basic tier (Flash-Lite on Gemini) says what the player
   meant. If that call fails, the turn is narrated as before.
2. **Engine step** (`engineStep`):
   - attack or spell: the roll card opens at once, with no narration call yet;
   - flee during a fight: an Athletics or Acrobatics roll (DC 12, 14 against three or more foes).
     Success ends the fight; failure gives the foes their turn. A narrator check whose reason is an
     escape also ends the fight on a success;
   - unreadable message, unknown spell, or no clear target: a one-line question, no narration call;
   - potion or rest: resolved in code;
   - anything but talking or looking during a fight: every foe takes its turn (`foesAct`).
3. **Roll** (`turn.ts`): `planFor` builds the roll, `resolveRoll` applies it, and `resultMessage`
   sends plain facts ("Attack roll 17 vs AC 13: HIT. 8 slashing damage.") to the narrator.
4. **Narration** gets the facts as `ENGINE RESULTS` or `RESULT` lines and must tell them as story,
   with no numbers. Once the foes have had their turn (or after a rolled result in a fight), an
   attack or spell check the narrator asks for is dropped (`narratorCheck`): the player chooses
   their own next attack, and the foes never get two turns for one player action.
5. **Reported state** (`state.ts`, `applyReported`): the narrator's STATE_UPDATE block may only
   report things (foes arriving or leaving, people present, flags, time, items, rests). The engine
   checks each one: no HP changes during fights, capped damage outside them, potions heal by their
   dice, items the hero lacks can't be lost, no rest with foes present.

## Data

`srd.ts` holds SRD 5.2.1 weapons, spell slot tables, about 35 spells and 35 creature stat lines,
plus tiers (minion, standard, tough, boss) for foes the table doesn't know. The creature numbers
were typed from memory of the SRD and should be checked against it.

## State block

`stateBlock` writes the CURRENT STATE sheet the narrator sees and shrinks itself until it is under
300 tokens (`STATE_TOKENS`).

## Real-model check

    NODE_USE_ENV_PROXY=1 GEMINI_MODEL=gemini-3.5-flash-lite npx vite-node scripts/engine-eval.ts
    EVAL_ONLY=intent ... runs only the intent part (about 11 calls).

## Memory (item 5)

What each turn gets, besides the state block:

- the recent log word for word (12 messages before the worker summarizes; less if a local model's budget is tight),
- `RECENT SCENES`: two or three sentences for each of the last three finished scenes. A scene starts when the location or chapter changes (`startScene`),
- `STORY SO FAR` and the DM sheet, rewritten every 10 turns by the memory worker,
- `MEMORY`: pinned facts, then other facts ranked by relevance (lexical, or embeddings past 200 entries),
- lore: facts with keys (`MemoryEntry.keys`) are sent only when one of their keys appears in the last four messages, and are never trimmed then (`src/memory/lorebook.ts`).

The memory worker writes the scene summaries and the keys in the same call that already wrote
the summary, so none of this adds an AI call. Real check:
`NODE_USE_ENV_PROXY=1 npx vite-node scripts/memory-eval.ts` (one call).

## Budget, cache order and samplers (items 6, 7, 9)

- **Budget caps** (`SECTION_CAPS` in `src/memory/promptBuilder.ts`): story so far plus DM sheet 25% of the prompt budget, recent scenes 8%, other memories 15%. The state block, pinned facts and woken lore are never cut. The recent log gets the rest.
- **Cache order**: the player message is memory, then summary, then the log, then the parts that change every turn (state block, director note, engine results, roll). The stable start can be reused by Gemini's implicit cache and by llama.cpp's prompt cache.
- **Samplers** (`src/ai/samplers.ts`): per-family presets for local models (Gemma 4, Mag-Mell, other Mistral Nemo tunes) and a Narration style setting (Steady, Balanced, Wild). Cloud models only get a temperature.
