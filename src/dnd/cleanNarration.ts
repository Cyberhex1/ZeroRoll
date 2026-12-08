/**
 * Code checks on a narrator reply before it reaches the player (AGENTS.md §10: deterministic
 * checks, no extra AI call). Both were seen on Gemma 4 12B in the 2026-12-08 campaign test.
 */

const sentences = (text: string) => text.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [text];
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Drops sentences copied word for word from the previous narration (a small model sometimes
 * repeats its last paragraph before going on). Short sentences ("You wait.") may repeat.
 */
export function dropEcho(text: string, previous?: string): string {
  if (!previous) return text;
  const seen = new Set(sentences(previous).map(norm).filter((s) => s.split(' ').length >= 6));
  if (!seen.size) return text;
  const kept = text.split(/(\n+)/).map((part) => (/^\n+$/.test(part) ? part : sentences(part).filter((s) => !seen.has(norm(s))).join('')));
  const out = kept.join('').replace(/\n{3,}/g, '\n\n').trim();
  // Never return less than a real reply: if everything was a repeat, keep it as it was.
  return out.split(/\s+/).length >= 12 ? out : text;
}

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/g;

/** Removes a few stray CJK characters from an otherwise Latin-script reply ("with a sharp刺"). */
export function dropStrayScript(text: string): string {
  const stray = text.match(CJK)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (!stray || stray > 8 || latin < stray * 20) return text;
  return text.replace(CJK, '').replace(/ {2,}/g, ' ').replace(/ ([.,!?;:])/g, '$1');
}

export function cleanNarration(text: string, previous?: string): string {
  return dropEcho(dropStrayScript(text), previous);
}
