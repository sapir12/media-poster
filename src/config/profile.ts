import { parse } from 'yaml';
import { obj, str, int, bool, oneOf, strList, fieldError, join, type Obj } from './fields.ts';

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Day = (typeof DAYS)[number];
export const PRIVACY = ['public', 'unlisted', 'private'] as const;
export type Privacy = (typeof PRIVACY)[number];

export type Slots = { every: string } | { at: string[]; days: Day[] };

export interface Profile {
  name: string;
  instagram: { account: string; slots: Slots | null };
  youtube: { channel: string; slots: Slots | null };
  templates: { caption: string[]; title: string[]; description: string[] };
  defaults: { youtube_privacy: Privacy; youtube_category: number; made_for_kids: boolean };
}

function slots(v: unknown, path: string): Slots | null {
  if (v === undefined || v === null) return null;
  const o = obj(v, path);
  if (o.every !== undefined && o.at !== undefined) throw fieldError(path, 'use either every or at, not both');
  if (o.every !== undefined) {
    const every = str(o, 'every', path, '');
    if (!/^[1-9]\d*[hm]$/.test(every)) throw fieldError(join(path, 'every'), 'expected a duration like 8h or 90m');
    return { every };
  }
  if (o.at === undefined) throw fieldError(path, 'expected every or at');
  const at = strList(o, 'at', path, []);
  if (at.length === 0) throw fieldError(join(path, 'at'), 'expected at least one time');
  at.forEach((t, i) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw fieldError(join(join(path, 'at'), i), 'expected HH:MM');
  });
  const days = strList(o, 'days', path, [...DAYS]);
  days.forEach((d, i) => {
    if (!DAYS.includes(d as Day)) throw fieldError(join(join(path, 'days'), i), `expected one of: ${DAYS.join(', ')}`);
  });
  return { at, days: days as Day[] };
}

function templates(o: Obj, key: string, def: string[]): string[] {
  const list = strList(o, key, 'templates', def);
  if (list.length === 0) throw fieldError(join('templates', key), 'expected at least one template');
  return list;
}

export function parseProfile(text: string, folderName: string): Profile {
  const root = obj(parse(text), '');
  const ig = obj(root.instagram, 'instagram');
  const yt = obj(root.youtube, 'youtube');
  const t = obj(root.templates, 'templates');
  const d = obj(root.defaults, 'defaults');
  return {
    name: str(root, 'name', '', folderName),
    instagram: { account: str(ig, 'account', 'instagram', ''), slots: slots(ig.slots, 'instagram.slots') },
    youtube: { channel: str(yt, 'channel', 'youtube', ''), slots: slots(yt.slots, 'youtube.slots') },
    templates: {
      caption: templates(t, 'caption', ['{slug}']),
      title: templates(t, 'title', ['{slug}']),
      description: templates(t, 'description', ['']),
    },
    defaults: {
      youtube_privacy: oneOf(d, 'youtube_privacy', 'defaults', PRIVACY, 'public'),
      youtube_category: int(d, 'youtube_category', 'defaults', 22, 1),
      made_for_kids: bool(d, 'made_for_kids', 'defaults', false),
    },
  };
}
