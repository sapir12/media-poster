import { IG_CAPTION_MAX_CHARS, IG_HASHTAGS_MAX, YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX_CHARS } from '../limits.ts';

export interface TextVars {
  slug: string;
  date: string;
  counter: string;
  profile: string;
}

export function expand(template: string, vars: TextVars): string {
  return template.replace(/\{(slug|date|counter|profile)\}/g, (_, k: keyof TextVars) => vars[k]);
}

export const charCount = (s: string): number => [...s].length;
export const byteCount = (s: string): number => Buffer.byteLength(s, 'utf8');
export const hashtagCount = (s: string): number => (s.match(/#[\p{L}\p{M}\p{Nd}_]+/gu) ?? []).length;

const angle = (s: string): boolean => /[<>]/.test(s);

export function captionProblems(s: string): string[] {
  const out: string[] = [];
  if (charCount(s) > IG_CAPTION_MAX_CHARS) out.push(`caption has ${charCount(s)} characters; max ${IG_CAPTION_MAX_CHARS}`);
  if (hashtagCount(s) > IG_HASHTAGS_MAX) out.push(`caption has ${hashtagCount(s)} hashtags; max ${IG_HASHTAGS_MAX}`);
  return out;
}

export function titleProblems(s: string): string[] {
  const out: string[] = [];
  if (charCount(s) > YT_TITLE_MAX_CHARS) out.push(`title has ${charCount(s)} characters; max ${YT_TITLE_MAX_CHARS}`);
  if (angle(s)) out.push('title contains < or >');
  return out;
}

export function descriptionProblems(s: string): string[] {
  const out: string[] = [];
  if (byteCount(s) > YT_DESCRIPTION_MAX_BYTES) out.push(`description has ${byteCount(s)} bytes; max ${YT_DESCRIPTION_MAX_BYTES}`);
  if (angle(s)) out.push('description contains < or >');
  return out;
}
