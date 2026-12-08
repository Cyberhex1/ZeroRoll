/** Dice for the engine, with the random source passed in so every rule can be tested. */
export type Rand = () => number;

export interface Rolled {
  total: number;
  rolls: number[];
}

/**
 * Rolls "2d6+3", "1d8", "3d4+3" or a flat "1". With `crit`, the dice are rolled twice as
 * many times (5e critical hit) and the modifier is added once.
 */
export function roll(formula: string, rand: Rand = Math.random, crit = false): Rolled {
  const f = formula.replace(/\s+/g, '').toLowerCase();
  const m = f.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!m) {
    const flat = parseInt(f, 10);
    return { total: Number.isFinite(flat) ? flat : 0, rolls: [] };
  }
  const count = (parseInt(m[1] || '1', 10) || 1) * (crit ? 2 : 1);
  const sides = parseInt(m[2], 10);
  const mod = m[3] ? parseInt(m[3], 10) : 0;
  const rolls: number[] = [];
  for (let i = 0; i < count; i++) rolls.push(Math.floor(rand() * sides) + 1);
  return { total: rolls.reduce((a, b) => a + b, 0) + mod, rolls };
}

/** One d20, or the better or worse of two. */
export function d20(rand: Rand = Math.random, mode: 'normal' | 'advantage' | 'disadvantage' = 'normal'): { natural: number; rolls: number[] } {
  const a = Math.floor(rand() * 20) + 1;
  if (mode === 'normal') return { natural: a, rolls: [a] };
  const b = Math.floor(rand() * 20) + 1;
  return { natural: mode === 'advantage' ? Math.max(a, b) : Math.min(a, b), rolls: [a, b] };
}

/** "1d6+2" with a modifier added: "1d6+5". */
export function withMod(dice: string, mod: number): string {
  if (!mod) return dice;
  const m = dice.match(/^(.*?)([+-]\d+)?$/);
  const base = m?.[1] ?? dice;
  const total = (m?.[2] ? parseInt(m[2], 10) : 0) + mod;
  return total ? `${base}${total > 0 ? '+' : ''}${total}` : base;
}
