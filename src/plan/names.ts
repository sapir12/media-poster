import { Invalid } from '../config/fields.ts';

export const PREFIXES = ['', 'LIVE-IG', 'LIVE-YT', 'LIVE'] as const;
export type Prefix = (typeof PREFIXES)[number];

export interface GroupName {
  id: string;
  prefix: Prefix;
  slug: string;
  date: string;
  time: string;
  counter: string;
}

const PATTERN = /^(?:(LIVE-IG|LIVE-YT|LIVE)_)?((\d{4})-(\d{2})-(\d{2})_((\d{2})(\d{2})(\d{2}))-(\d{2}))(?:_([\p{L}\p{M}\p{Nd}-]+))?$/u;

export function parseGroupName(name: string): GroupName {
  const m = PATTERN.exec(name);
  if (!m) throw new Invalid(`folder name does not match [PREFIX_]YYYY-MM-DD_HHMMSS-NN[_slug]: ${name}`);
  const [, prefix = '', id, y, mo, d, time, hh, mi, ss, counter, slug = ''] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  const validDate = date.getFullYear() === Number(y) && date.getMonth() === Number(mo) - 1 && date.getDate() === Number(d);
  if (!validDate || Number(hh) > 23 || Number(mi) > 59 || Number(ss) > 59 || counter === '00') {
    throw new Invalid(`folder name has an invalid date, time or counter: ${name}`);
  }
  return { id, prefix: prefix as Prefix, slug, date: `${y}-${mo}-${d}`, time, counter };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

export function groupIdFor(when: Date, counter: number): string {
  const date = `${when.getFullYear()}-${pad2(when.getMonth() + 1)}-${pad2(when.getDate())}`;
  const time = `${pad2(when.getHours())}${pad2(when.getMinutes())}${pad2(when.getSeconds())}`;
  return `${date}_${time}-${pad2(counter)}`;
}
