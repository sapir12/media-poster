import { join } from 'node:path';
import { Invalid, isObj, obj, str, int, bool, oneOf, strList, fieldError, type Obj } from '../config/fields.ts';
import { PRIVACY, type Profile } from '../config/profile.ts';
import type { Settings } from '../config/settings.ts';
import type { Platform } from '../store/store.ts';
import type { MediaInfo, Probe } from '../media/probe.ts';
import { isMediaName, kindOfName } from '../media/kinds.ts';
import { FIT_MODES, fitItem, imageTarget, uploadPath, verticalTarget, type FitItem } from '../media/fit.ts';
import { GROUP_MAX_FILES } from '../shared/limits.ts';
import { durationFits, durationRange, igTypes, youtubeOff, ytDefaultType } from '../shared/rules.ts';
import type { GroupName } from './names.ts';
import type { FileStat } from './hash.ts';
import { frontMatter } from './readme.ts';
import { naturalCompare } from './natural.ts';
import {
  captionProblems, descriptionProblems, expand, renderTitle, titleProblems, type TextVars,
} from '../shared/text.ts';

export type Outcome =
  | { kind: 'off'; reason: string }
  | { kind: 'config'; config: Obj }
  | { kind: 'invalid'; error: string };

export interface GroupInput {
  profileId: string;
  profile: Profile;
  settings: Settings;
  dir: string;
  name: GroupName;
  readme: Buffer | null;
  files: FileStat[];
  hash: string;
  // The profile's Instagram token uploads video straight to Meta (Unified login, DESIGN §9 step 6).
  igDirect?: boolean;
}

export const OFF_REASONS = {
  notConnected: 'not connected in profile.yaml',
  offInReadme: 'off in README.md',
  multiFile: 'groups of 2+ files are Instagram only',
  videoOnly: 'YouTube accepts video only',
} as const;

type Block = Obj | 'off';

interface Ctx extends GroupInput {
  blocks: Record<Platform, Block>;
  media: string[];
  infos: MediaInfo[];
  vars: TextVars;
}

const message = (e: unknown): string => (e as Error).message;

function rethrowUnlessInvalid(e: unknown): void {
  if (!(e instanceof Invalid)) throw e;
}

export function block(fm: Obj, key: Platform): Block {
  const v = fm[key];
  if (v === 'off' || v === false) return 'off';
  return obj(v, key);
}

export function mediaList(fm: Obj, files: FileStat[], youtube: Block): string[] {
  const thumb = isObj(youtube) && typeof youtube.thumbnail === 'string' ? youtube.thumbnail : null;
  const names = fm.media === undefined || fm.media === null
    ? files.map((f) => f.name).filter((n) => isMediaName(n) && n !== thumb).sort(naturalCompare)
    : strList(fm, 'media', '', []);
  if (names.length === 0) throw new Invalid('no media files');
  if (names.length > GROUP_MAX_FILES) throw fieldError('media', `${names.length} files; max ${GROUP_MAX_FILES}`);
  const present = new Set(files.map((f) => f.name));
  names.forEach((n, i) => {
    if (names.indexOf(n) !== i) throw fieldError('media', `listed twice: ${n}`);
    if (!present.has(n)) throw fieldError('media', `file not found: ${n}`);
    if (!isMediaName(n)) throw fieldError('media', `not a media file: ${n}`);
  });
  return names;
}

async function probeAll(dir: string, media: string[], probe: Probe): Promise<MediaInfo[]> {
  const out: MediaInfo[] = [];
  for (const name of media) {
    try {
      out.push(await probe(join(dir, name)));
    } catch (e) {
      throw new Invalid(`${name}: cannot read media: ${message(e)}`);
    }
  }
  return out;
}

function checkUploads(items: FitItem[]): void {
  const seen = new Set<string>();
  for (const it of items) {
    if (it.upload !== it.src && seen.has(it.upload)) throw new Invalid(`two files convert to the same name: ${it.upload}`);
    seen.add(it.upload);
  }
}

function fail(problems: string[]): void {
  if (problems.length > 0) throw new Invalid(problems.join('; '));
}

function base(c: Ctx, platform: Platform, type: string, items: FitItem[]): Obj {
  return { version: 1, profile: c.profileId, group: c.name.id, platform, type, items, inputHash: c.hash };
}

// DESIGN §10.1: an image story goes out as a still video when the token uploads video directly (no tunnel) and
// story_images_as_video is on (settings.yaml; README instagram.story_images_as_video overrides per group).
function storyImageAsVideo(c: Ctx, b: Obj, type: string): boolean {
  const on = bool(b, 'story_images_as_video', 'instagram', c.settings.instagram.story_images_as_video);
  return on && c.igDirect === true && type === 'story' && c.infos.length === 1 && c.infos[0].kind === 'image';
}

function instagram(c: Ctx): Obj {
  const b = c.blocks.instagram as Obj;
  const P = 'instagram';
  const types = igTypes(c.infos);
  const type = oneOf(b, 'type', P, types, types[0]);
  const mode = oneOf(b, 'fit', P, FIT_MODES, 'auto');
  const caption = expand(str(b, 'caption', P, c.profile.templates.caption[0]), c.vars);
  const problems = captionProblems(caption);
  const range = durationRange('instagram', type);
  c.infos.forEach((info, i) => {
    if (!range || durationFits('instagram', type, info)) return;
    const d = info.duration;
    problems.push(type === 'reel'
      ? `${c.media[i]}: ${d} s; reel needs ${range.min} s to ${range.max} s`
      : `${c.media[i]}: ${d} s; ${type} max ${range.max} s`);
  });
  fail(problems);
  const first = c.infos[0];
  const target = type === 'reel' || type === 'story'
    ? verticalTarget()
    : imageTarget(first.width, first.height, c.settings.encode.image.max_width);
  const asVideo = storyImageAsVideo(c, b, type);
  const items = c.media.map((src, i) =>
    fitItem(src, c.infos[i], target, mode, c.settings.fit_crop_max, uploadPath(src, 'instagram', asVideo ? 'video' : c.infos[i].kind)));
  if (asVideo) Object.assign(items[0], { kind: 'video', from_image: true, seconds: c.settings.instagram.image_video_seconds });
  checkUploads(items);
  const config: Obj = { ...base(c, 'instagram', type, items), caption };
  if (type === 'reel') {
    config.share_to_feed = bool(b, 'share_to_feed', P, true);
    config.thumb_offset_ms = int(b, 'thumb_offset_ms', P, 0, 0);
  }
  return config;
}

function thumbnail(c: Ctx, b: Obj, type: string, problems: string[]): string | null {
  const v = b.thumbnail;
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw fieldError('youtube.thumbnail', 'expected a file name');
  if (type !== 'video') problems.push('youtube.thumbnail: only for type video');
  if (!c.files.some((f) => f.name === v)) problems.push(`youtube.thumbnail: file not found: ${v}`);
  else if (kindOfName(v) !== 'image') problems.push(`youtube.thumbnail: not an image: ${v}`);
  return v;
}

function youtube(c: Ctx): Obj {
  const b = c.blocks.youtube as Obj;
  const P = 'youtube';
  const info = c.infos[0];
  const src = c.media[0];
  const type = oneOf(b, 'type', P, ['short', 'video'], ytDefaultType(info));
  const mode = oneOf(b, 'fit', P, FIT_MODES, 'auto');
  const title = renderTitle(str(b, 'title', P, c.profile.templates.title[0]), c.vars);
  if (title === '') throw new Invalid('youtube.title is empty');
  const description = expand(str(b, 'description', P, c.profile.templates.description[0]), c.vars);
  const d = c.profile.defaults;
  const privacy = oneOf(b, 'privacy', P, PRIVACY, d.youtube_privacy);
  const category = int(b, 'category', P, d.youtube_category, 1);
  const madeForKids = bool(b, 'made_for_kids', P, d.made_for_kids);
  const tags = strList(b, 'tags', P, []);
  const problems = [...titleProblems(title), ...descriptionProblems(description)];
  const thumb = thumbnail(c, b, type, problems);
  if (!durationFits('youtube', type, info)) {
    problems.push(`${src}: ${info.duration} s; short max ${durationRange('youtube', type)!.max} s`);
  }
  fail(problems);
  let item: FitItem;
  if (type === 'short') {
    item = fitItem(src, info, verticalTarget(), mode, c.settings.fit_crop_max, uploadPath(src, 'youtube', 'video'));
    if (item.loss === 0) item.upload = src;
  } else {
    item = { src, upload: src, fit: 'none', target: `${info.width}x${info.height}`, loss: 0 };
  }
  return {
    ...base(c, 'youtube', type, [item]),
    title, description, privacy, category, made_for_kids: madeForKids, tags, thumbnail: thumb,
  };
}

const BUILDERS: Record<Platform, (c: Ctx) => Obj> = { instagram, youtube };

function notAllowed(platform: Platform, infos: MediaInfo[]): string | null {
  if (platform !== 'youtube') return null;
  const off = youtubeOff(infos);
  return off ? OFF_REASONS[off] : null;
}

export async function buildGroup(g: GroupInput, probe: Probe): Promise<Record<Platform, Outcome>> {
  const connected = { instagram: g.profile.instagram.account !== '', youtube: g.profile.youtube.channel !== '' };
  let blocks: Record<Platform, Block> | null = null;
  const each = (fn: (p: Platform) => Outcome): Record<Platform, Outcome> => ({ instagram: fn('instagram'), youtube: fn('youtube') });
  const gate = (p: Platform): Outcome | null => {
    if (!connected[p]) return { kind: 'off', reason: OFF_REASONS.notConnected };
    if (blocks?.[p] === 'off') return { kind: 'off', reason: OFF_REASONS.offInReadme };
    return null;
  };
  const groupError = (e: unknown): Record<Platform, Outcome> => {
    rethrowUnlessInvalid(e);
    return each((p) => gate(p) ?? { kind: 'invalid', error: message(e) });
  };

  let media: string[];
  let infos: MediaInfo[];
  try {
    const fm = frontMatter(g.readme);
    blocks = { instagram: block(fm, 'instagram'), youtube: block(fm, 'youtube') };
    media = mediaList(fm, g.files, blocks.youtube);
    infos = await probeAll(g.dir, media, probe);
  } catch (e) {
    return groupError(e);
  }

  const vars: TextVars = { slug: g.name.slug, date: g.name.date, counter: g.name.counter, profile: g.profile.name };
  const ctx: Ctx = { ...g, blocks, media, infos, vars };
  return each((p) => {
    const gated = gate(p);
    if (gated) return gated;
    const reason = notAllowed(p, infos);
    if (reason) return { kind: 'off', reason };
    try {
      return { kind: 'config', config: BUILDERS[p](ctx) };
    } catch (e) {
      rethrowUnlessInvalid(e);
      return { kind: 'invalid', error: message(e) };
    }
  });
}
