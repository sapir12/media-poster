import { translate, type Key, type Lang } from './strings.ts';

export type { Key };

export const lang = (): Lang => (document.documentElement.lang as Lang) || 'en';

export const t = (key: Key): string => translate(lang(), key);

export function hasKey(key: string): key is Key {
  return translate(lang(), key as Key) !== undefined;
}

// t() with {name} placeholders filled in. Placeholders not given stay as they are.
export function tf(key: Key, vars: Record<string, string | number>): string {
  return t(key).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
