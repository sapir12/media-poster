import { parse } from 'yaml';
import { obj, Invalid, type Obj } from '../config/fields.ts';

export function frontMatter(readme: Buffer | null): Obj {
  if (!readme) return {};
  const lines = readme.toString('utf8').replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return {};
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (end < 0) throw new Invalid('README.md: front matter has no closing ---');
  try {
    return obj(parse(lines.slice(1, end).join('\n')), '');
  } catch (e) {
    throw new Invalid(`README.md: ${(e as Error).message.split('\n')[0]}`);
  }
}

// The text after the front matter (for people; plan ignores it).
export function readmeBody(readme: string): string {
  const lines = readme.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return lines.join('\n');
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  return end < 0 ? '' : lines.slice(end + 1).join('\n');
}
