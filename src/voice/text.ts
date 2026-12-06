/**
 * Turns a Game Master message (markdown) into plain text a voice can read: no markdown marks,
 * no links, no code, no emoji or decoration, and no stray control blocks.
 */
export function speakableText(markdown: string): string {
  let t = markdown || '';
  t = t.replace(/```[\s\S]*?```/g, ' '); // code blocks
  t = t.replace(/`([^`]*)`/g, '$1'); // inline code
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' '); // images
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); // links keep their text
  t = t.replace(/<[^>]+>/g, ' '); // html tags
  t = t.replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, '$1.'); // headings become a sentence
  t = t.replace(/^\s*>\s?/gm, ''); // quotes
  t = t.replace(/^\s*([-*+]|\d+[.)])\s+/gm, ''); // list marks
  t = t.replace(/^\s*([-*_]\s*){3,}$/gm, ' '); // rules
  t = t.replace(/(\*\*|__)(.*?)\1/g, '$2'); // bold
  t = t.replace(/(\*|_)(\S(?:.*?\S)?)\1/g, '$2'); // italics
  t = t.replace(/~~(.*?)~~/g, '$1');
  t = t.replace(/\[[A-Z_]{3,}[^\]]*\]/g, ' '); // [LOCATION: ...] style control tags
  t = t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, ' '); // emoji
  t = t.replace(/[*_#|~]+/g, ' '); // leftover marks
  t = t.replace(/[–—]/g, ', ');
  t = t.replace(/\.{3,}|…/g, '...');
  // Line breaks between paragraphs become sentence breaks when the line had no end mark.
  t = t
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;,"'”’)]$/.test(line) ? line : `${line}.`))
    .join(' ');
  return t.replace(/\s+([,.!?;:])/g, '$1').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Splits speakable text into the pieces a voice makes one at a time. The first piece is kept
 * short (cut at its first comma when the sentence is long) so the first sound comes quickly;
 * the rest are whole sentences, with very long ones cut at commas.
 */
export function speechPieces(text: string): string[] {
  const sentences = (text.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) || []).map((s) => s.trim()).filter(Boolean);
  const pieces: string[] = [];
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
  sentences.forEach((s, i) => {
    const limit = i === 0 ? 8 : 30;
    if (words(s) <= limit) {
      pieces.push(s);
      return;
    }
    // Cut at clause marks, keeping each part at least 3 words.
    const parts = s.split(/(?<=[,;:])\s+/);
    let cur = '';
    for (const p of parts) {
      const next = cur ? `${cur} ${p}` : p;
      if (cur && words(cur) >= 3 && words(next) > (pieces.length === 0 ? 8 : limit)) {
        pieces.push(cur);
        cur = p;
      } else cur = next;
    }
    if (cur) pieces.push(cur);
  });
  return pieces;
}
