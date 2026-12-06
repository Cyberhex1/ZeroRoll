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
