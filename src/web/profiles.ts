import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAYS, PRIVACY, parseProfile, type Profile } from '../config/profile.ts';
import type { Obj } from '../config/fields.ts';
import { HttpError } from './http.ts';
import { bodyObj, has } from './input.ts';
import { listDirs } from './library.ts';
import { existingDir } from './paths.ts';
import { editYaml, type Edit } from './yamlEdit.ts';
import type { ProfileEntry } from './types.ts';

const PROFILE_ID = /^[\p{L}\p{N}_-]{1,64}$/u;

export function defaultProfile(id: string): Profile {
  return {
    name: id,
    instagram: { account: '', slots: { at: ['18:00'], days: [...DAYS] } },
    youtube: { channel: '', slots: { every: '72h' } },
    templates: { caption: ['{slug}'], title: ['{slug}'], description: [''] },
    defaults: { youtube_privacy: PRIVACY[0], youtube_category: 22, made_for_kids: false },
  };
}

export function listProfiles(media: string): ProfileEntry[] {
  return listDirs(media).map((id) => {
    const file = join(media, id, 'profile.yaml');
    if (!existsSync(file)) return { id, profile: null, error: 'profile.yaml missing' };
    try {
      return { id, profile: parseProfile(readFileSync(file, 'utf8'), id), error: null };
    } catch (e) {
      return { id, profile: null, error: (e as Error).message };
    }
  });
}

export function createProfile(media: string, body: unknown): ProfileEntry {
  const id = bodyObj(body).id;
  if (typeof id !== 'string' || !PROFILE_ID.test(id)) throw new HttpError(400, 'profileId', 'id: letters, digits, - and _ only', 'id');
  const dir = join(media, id);
  if (existsSync(dir)) throw new HttpError(409, 'profileExists', 'id: a profile with this name exists', 'id');
  const p = defaultProfile(id);
  const edits: Edit[] = [
    { path: ['name'], value: p.name },
    { path: ['instagram', 'account'], value: p.instagram.account },
    { path: ['instagram', 'slots'], value: p.instagram.slots, flow: true },
    { path: ['youtube', 'channel'], value: p.youtube.channel },
    { path: ['youtube', 'slots'], value: p.youtube.slots, flow: true },
    { path: ['templates'], value: p.templates },
    { path: ['defaults'], value: p.defaults },
  ];
  mkdirSync(dir, { recursive: true });
  const text = editYaml(join(dir, 'profile.yaml'), edits, (t) => parseProfile(t, id));
  return { id, profile: parseProfile(text, id), error: null };
}

function slotsValue(v: unknown, path: string): Obj {
  const o = bodyObj(v, path);
  if (has(o, 'every')) return { every: o.every };
  return { at: o.at, days: o.days };
}

function settingsEdits(body: unknown): Edit[] {
  const b = bodyObj(body);
  const edits: Edit[] = [];
  for (const p of ['instagram', 'youtube'] as const) {
    if (!has(b, p)) continue;
    const block = bodyObj(b[p], p);
    if (has(block, 'slots')) edits.push({ path: [p, 'slots'], value: slotsValue(block.slots, `${p}.slots`), flow: true });
  }
  if (has(b, 'templates')) {
    const t = bodyObj(b.templates, 'templates');
    for (const k of ['caption', 'title', 'description']) if (has(t, k)) edits.push({ path: ['templates', k], value: t[k] });
  }
  if (has(b, 'defaults')) {
    const d = bodyObj(b.defaults, 'defaults');
    for (const k of ['youtube_privacy', 'youtube_category', 'made_for_kids']) {
      if (has(d, k)) edits.push({ path: ['defaults', k], value: d[k] });
    }
  }
  return edits;
}

function accountEdits(body: unknown): Edit[] {
  const b = bodyObj(body);
  const edits: Edit[] = [];
  if (has(b, 'instagram')) {
    const ig = bodyObj(b.instagram, 'instagram');
    if (has(ig, 'account')) edits.push({ path: ['instagram', 'account'], value: ig.account });
  }
  if (has(b, 'youtube')) {
    const yt = bodyObj(b.youtube, 'youtube');
    if (has(yt, 'channel')) edits.push({ path: ['youtube', 'channel'], value: yt.channel });
  }
  return edits;
}

function saveProfile(media: string, id: string, edits: Edit[]): ProfileEntry {
  const dir = existingDir(media, id, 'profile');
  const text = editYaml(join(dir, 'profile.yaml'), edits, (t) => parseProfile(t, id));
  return { id, profile: parseProfile(text, id), error: null };
}

export const saveProfileSettings = (media: string, id: string, body: unknown): ProfileEntry =>
  saveProfile(media, id, settingsEdits(body));

export const saveAccounts = (media: string, id: string, body: unknown): ProfileEntry =>
  saveProfile(media, id, accountEdits(body));
