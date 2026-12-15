// The wizard's choices for one group, the defaults (DESIGN §5.2) and the rules a group must pass.
// Loaded by the server and by the browser (/shared/draft.ts). No Node APIs here.
import { FIT_MODES, type FitMode } from './fit.ts';
import { GROUP_MAX_FILES } from './limits.ts';
import { durationFits, typesFor, youtubeOff, ytDefaultType, type Facts, type Platform } from './rules.ts';
import { expand, ISSUES, renderTitle, type TextField, type TextIssue, type TextVars } from './text.ts';

export const PRIVACY_VALUES = ['public', 'unlisted', 'private'] as const;
export const YT_CATEGORIES = [1, 2, 10, 15, 17, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29] as const;
export const SLUG_MAX = 60;

export interface TextChoice {
  mode: 'template' | 'free';
  index: number;
  text: string;
}

export interface IgDraft {
  on: boolean;
  type: string;
  fit: FitMode;
  caption: TextChoice;
}

export interface YtDraft {
  on: boolean;
  type: string;
  fit: FitMode;
  title: TextChoice;
  description: TextChoice;
  privacy: string;
  category: number;
  made_for_kids: boolean;
  thumbnail: string | null;
}

export interface DraftGroup {
  files: string[];
  slug: string;
  instagram: IgDraft;
  youtube: YtDraft;
}

export interface ProfileLike {
  name: string;
  instagram: { account: string };
  youtube: { channel: string };
  templates: { caption: string[]; title: string[]; description: string[] };
  defaults: { youtube_privacy: string; youtube_category: number; made_for_kids: boolean };
}

export interface Problem {
  // Relative to the group, e.g. "youtube", "instagram.caption".
  path: string;
  code: string;
  issue?: TextIssue;
}

export const connected = (p: ProfileLike, platform: Platform): boolean =>
  (platform === 'instagram' ? p.instagram.account : p.youtube.channel) !== '';

// DESIGN §5.2: a platform block is on if connected and §5.1 allows it.
export const defaultOn = (p: ProfileLike, platform: Platform, items: Facts[]): boolean =>
  connected(p, platform) && (platform === 'instagram' || youtubeOff(items) === null);

export const templateChoice = (index = 0): TextChoice => ({ mode: 'template', index, text: '' });

export function textRaw(c: TextChoice, list: string[]): string {
  return c.mode === 'free' ? c.text : list[c.index] ?? list[0];
}

export function choiceOf(g: DraftGroup, field: TextField): TextChoice {
  return field === 'caption' ? g.instagram.caption : field === 'title' ? g.youtube.title : g.youtube.description;
}

export function rawText(g: DraftGroup, field: TextField, p: ProfileLike): string {
  return textRaw(choiceOf(g, field), p.templates[field]);
}

// The text plan will send, with the same rules plan uses.
export function renderText(g: DraftGroup, field: TextField, p: ProfileLike, vars: TextVars): string {
  const raw = rawText(g, field, p);
  return field === 'title' ? renderTitle(raw, vars) : expand(raw, vars);
}

export function slugify(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{M}\p{Nd}-]/gu, '').replace(/-{2,}/g, '-')
    .slice(0, SLUG_MAX);
}

export const slugOk = (s: string): boolean => s === slugify(s);

export const folderName = (groupId: string, slug: string): string => (slug ? `${groupId}_${slug}` : groupId);

export function defaultGroup(files: string[], items: Facts[], p: ProfileLike): DraftGroup {
  return {
    files: [...files],
    slug: '',
    instagram: { on: defaultOn(p, 'instagram', items), type: typesFor('instagram', items)[0], fit: 'auto', caption: templateChoice() },
    youtube: {
      on: defaultOn(p, 'youtube', items),
      type: ytDefaultType(items[0]),
      fit: 'auto',
      title: templateChoice(),
      description: templateChoice(),
      privacy: p.defaults.youtube_privacy,
      category: p.defaults.youtube_category,
      made_for_kids: p.defaults.made_for_kids,
      thumbnail: null,
    },
  };
}

function textProblems(g: DraftGroup, p: ProfileLike, vars: TextVars): Problem[] {
  const out: Problem[] = [];
  const check = (platform: Platform, field: TextField): void => {
    const c = choiceOf(g, field);
    const list = p.templates[field];
    if (c.mode === 'template' && (c.index < 0 || c.index >= list.length)) {
      out.push({ path: `${platform}.${field}`, code: 'badTemplate' });
      return;
    }
    for (const issue of ISSUES[field](renderText(g, field, p, vars))) out.push({ path: `${platform}.${field}`, code: 'text', issue });
  };
  if (g.instagram.on) check('instagram', 'caption');
  if (g.youtube.on) {
    check('youtube', 'title');
    check('youtube', 'description');
  }
  return out;
}

// items[i] = facts of g.files[i]. Empty list = the group can be saved.
export function groupProblems(g: DraftGroup, items: Facts[], p: ProfileLike, vars: TextVars): Problem[] {
  const out: Problem[] = [];
  const add = (path: string, code: string): void => { out.push({ path, code }); };
  if (g.files.length === 0) return [{ path: 'files', code: 'noFiles' }];
  if (g.files.length > GROUP_MAX_FILES) add('files', 'tooManyFiles');
  if (new Set(g.files).size !== g.files.length) add('files', 'fileTwice');
  if (!slugOk(g.slug)) add('slug', 'slug');
  if (g.files.length > 1 && !g.instagram.on) add('instagram', 'multiNeedsInstagram');
  else if (!g.instagram.on && !g.youtube.on) add('instagram', 'noPlatform');
  if (g.youtube.on && youtubeOff(items) === 'multiFile') add('youtube', 'multiYoutube');
  if (g.youtube.on && youtubeOff(items) === 'videoOnly') add('youtube', 'imageYoutube');
  for (const platform of ['instagram', 'youtube'] as const) {
    const d = g[platform];
    if (!d.on) continue;
    if (!connected(p, platform)) add(platform, 'notConnected');
    if (!typesFor(platform, items).includes(d.type)) add(`${platform}.type`, 'badType');
    else if (!items.every((f) => durationFits(platform, d.type, f))) add(`${platform}.type`, 'duration');
    if (!FIT_MODES.includes(d.fit)) add(`${platform}.fit`, 'badFit');
  }
  const yt = g.youtube;
  if (yt.on) {
    if (!PRIVACY_VALUES.includes(yt.privacy as never)) add('youtube.privacy', 'badPrivacy');
    if (!Number.isInteger(yt.category) || yt.category < 1) add('youtube.category', 'badCategory');
    if (yt.thumbnail !== null && yt.type !== 'video') add('youtube.thumbnail', 'thumbnailType');
  }
  return [...out, ...textProblems(g, p, vars)];
}
