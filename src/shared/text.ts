// Loaded by plan (Node) and by the browser (/shared/text.ts). No Node APIs here.
import { IG_CAPTION_MAX_CHARS, IG_HASHTAGS_MAX, YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX_CHARS } from './limits.ts';

export interface TextVars {
  slug: string;
  date: string;
  counter: string;
  profile: string;
}

export function expand(template: string, vars: TextVars): string {
  return template.replace(/\{(slug|date|counter|profile)\}/g, (_, k: keyof TextVars) => vars[k]);
}

// An empty rendered title falls back to the date; an empty template stays empty (an error).
export function renderTitle(template: string, vars: TextVars): string {
  return expand(template, vars) || (template === '' ? '' : vars.date);
}

const encoder = new TextEncoder();

export const charCount = (s: string): number => [...s].length;
export const byteCount = (s: string): number => encoder.encode(s).length;
export const hashtagCount = (s: string): number => (s.match(/#[\p{L}\p{M}\p{Nd}_]+/gu) ?? []).length;

export type TextField = 'caption' | 'title' | 'description';

export type TextIssue =
  | { code: 'chars' | 'hashtags' | 'bytes'; count: number; max: number }
  | { code: 'angle' }
  | { code: 'empty' };

const angle = (s: string): boolean => /[<>]/.test(s);

export function captionIssues(s: string): TextIssue[] {
  const out: TextIssue[] = [];
  if (charCount(s) > IG_CAPTION_MAX_CHARS) out.push({ code: 'chars', count: charCount(s), max: IG_CAPTION_MAX_CHARS });
  if (hashtagCount(s) > IG_HASHTAGS_MAX) out.push({ code: 'hashtags', count: hashtagCount(s), max: IG_HASHTAGS_MAX });
  return out;
}

export function titleIssues(s: string): TextIssue[] {
  const out: TextIssue[] = [];
  if (s === '') out.push({ code: 'empty' });
  if (charCount(s) > YT_TITLE_MAX_CHARS) out.push({ code: 'chars', count: charCount(s), max: YT_TITLE_MAX_CHARS });
  if (angle(s)) out.push({ code: 'angle' });
  return out;
}

export function descriptionIssues(s: string): TextIssue[] {
  const out: TextIssue[] = [];
  if (byteCount(s) > YT_DESCRIPTION_MAX_BYTES) out.push({ code: 'bytes', count: byteCount(s), max: YT_DESCRIPTION_MAX_BYTES });
  if (angle(s)) out.push({ code: 'angle' });
  return out;
}

export const ISSUES: Record<TextField, (s: string) => TextIssue[]> = {
  caption: captionIssues, title: titleIssues, description: descriptionIssues,
};

const UNITS = { chars: 'characters', hashtags: 'hashtags', bytes: 'bytes' } as const;

export function issueText(field: TextField, i: TextIssue): string {
  if (i.code === 'angle') return `${field} contains < or >`;
  if (i.code === 'empty') return `${field} is empty`;
  return `${field} has ${i.count} ${UNITS[i.code]}; max ${i.max}`;
}

const problems = (field: TextField) => (s: string): string[] =>
  ISSUES[field](s).filter((i) => i.code !== 'empty').map((i) => issueText(field, i));

export const captionProblems = problems('caption');
export const titleProblems = problems('title');
export const descriptionProblems = problems('description');
