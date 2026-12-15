import { ltr } from './bidi.ts';
import { h } from './dom.ts';
import { lang } from './i18n.ts';

const pad = (n: number): string => String(n).padStart(2, '0');

// A post time: weekday in the UI language, then "YYYY-MM-DD HH:MM" (local time) kept left to right.
export function timeEl(iso: string): HTMLElement {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat(lang(), { weekday: 'short' }).format(d);
  const text = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return h('span', { class: 'when nowrap' }, day, ' ', ltr(text));
}
