import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { isObj, type Obj } from '../config/fields.ts';
import { kindOfName } from '../media/kinds.ts';
import { block, mediaList } from '../plan/build.ts';
import type { FileStat } from '../plan/hash.ts';
import { parseGroupName, type GroupName } from '../plan/names.ts';
import { frontMatter, readmeBody } from '../plan/readme.ts';
import {
  groupProblems, PRIVACY_VALUES, templateChoice, defaultGroup, type DraftGroup, type ProfileLike, type TextChoice,
} from '../shared/draft.ts';
import { FIT_MODES, type FitMode } from '../shared/fit.ts';
import { typesFor, type Facts, type Platform } from '../shared/rules.ts';
import type { State } from '../store/store.ts';
import type { WebContext } from './context.ts';
import { parseGroup, problemError } from './draftInput.ts';
import {
  dryBuild, fileStat, listFileStats, loadProfile, moveFile, planLines, probeFacts, rejectInvalid, type LoadedProfile,
} from './groupBuild.ts';
import { HttpError } from './http.ts';
import { bodyObj } from './input.ts';
import { nextSlots } from './nextSlot.ts';
import { existingDir, safeName, writeAtomic } from './paths.ts';
import { keptFrom, readmeText } from './readmeWrite.ts';
import { batchDir } from './staging.ts';
import type { EditData, GroupPreview, SaveResult } from './types.ts';

export const FROZEN = new Set<State>(['converting', 'uploading', 'processing', 'published']);

interface Group {
  p: LoadedProfile;
  dir: string;
  folder: string;
  name: GroupName;
  readme: string | null;
  fm: Obj;
  files: FileStat[];
  media: string[];
  facts: Map<string, Facts>;
}

async function openGroup(ctx: WebContext, profileId: string, folder: string): Promise<Group> {
  const p = loadProfile(ctx.media(), profileId);
  const dir = existingDir(p.dir, folder, 'folder');
  const name = parseGroupName(folder);
  if (ctx.store.listPosts(p.id, name.id).some((r) => FROZEN.has(r.state))) {
    throw new HttpError(409, 'frozen', 'a platform has started posting this group; it cannot be edited');
  }
  const file = join(dir, 'README.md');
  const readme = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const fm = frontMatter(readme === null ? null : Buffer.from(readme));
  const files = listFileStats(dir);
  const media = mediaList(fm, files, block(fm, 'youtube'));
  return { p, dir, folder, name, readme, fm, files, media, facts: await probeFacts(ctx, dir, media, 'media') };
}

function choiceFrom(v: unknown, list: string[]): TextChoice {
  if (typeof v !== 'string') return templateChoice();
  const i = list.indexOf(v);
  return i >= 0 ? templateChoice(i) : { mode: 'free', index: 0, text: v };
}

const pick = <T>(v: unknown, ok: (x: unknown) => boolean, def: T): T => (ok(v) ? (v as T) : def);

// The wizard state for a README: unknown or broken values fall back to the defaults.
export function draftFrom(fm: Obj, media: string[], items: Facts[], p: ProfileLike, slug: string): DraftGroup {
  const g = defaultGroup(media, items, p);
  g.slug = slug;
  const blockOf = (platform: Platform): Obj | 'off' => {
    const v = fm[platform];
    return v === 'off' || v === false ? 'off' : isObj(v) ? v : {};
  };
  const ig = blockOf('instagram');
  const yt = blockOf('youtube');
  const typeOk = (platform: Platform) => (v: unknown) => typesFor(platform, items).includes(v as string);
  const fitOk = (v: unknown) => FIT_MODES.includes(v as FitMode);
  if (ig === 'off') g.instagram.on = false;
  else {
    g.instagram.type = pick(ig.type, typeOk('instagram'), g.instagram.type);
    g.instagram.fit = pick(ig.fit, fitOk, g.instagram.fit);
    g.instagram.caption = choiceFrom(ig.caption, p.templates.caption);
  }
  if (yt === 'off') g.youtube.on = false;
  else {
    const y = g.youtube;
    y.type = pick(yt.type, typeOk('youtube'), y.type);
    y.fit = pick(yt.fit, fitOk, y.fit);
    y.title = choiceFrom(yt.title, p.templates.title);
    y.description = choiceFrom(yt.description, p.templates.description);
    y.privacy = pick(yt.privacy, (v) => PRIVACY_VALUES.includes(v as never), y.privacy);
    y.category = pick(yt.category, (v) => Number.isInteger(v) && (v as number) >= 1, y.category);
    y.made_for_kids = pick(yt.made_for_kids, (v) => typeof v === 'boolean', y.made_for_kids);
    y.thumbnail = pick(yt.thumbnail, (v) => typeof v === 'string', null);
  }
  return g;
}

export async function loadEdit(ctx: WebContext, profileId: string, folder: string): Promise<EditData> {
  const g = await openGroup(ctx, profileId, folder);
  const items = g.media.map((m) => g.facts.get(m)!);
  return {
    profile: g.p.id,
    folder,
    files: g.media.map((m, i) => ({ name: m, size: g.files.find((f) => f.name === m)!.size, ...items[i] })),
    group: draftFrom(g.fm, g.media, items, g.p.profile, g.name.slug),
  };
}

interface Staged {
  from: string;
  name: string;
}

function freeIn(dir: string, name: string): string {
  if (!existsSync(join(dir, name))) return name;
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let n = 2;
  while (existsSync(join(dir, `${stem}-${n}${ext}`))) n++;
  return `${stem}-${n}${ext}`;
}

// A new thumbnail comes from the upload batch; an old one is a file in the folder.
function thumbnail(ctx: WebContext, g: Group, d: DraftGroup, batch: string): Staged | null {
  const t = d.youtube.thumbnail;
  if (!d.youtube.on || t === null || d.youtube.type !== 'video') return null;
  const field = 'group.youtube.thumbnail';
  safeName(t, field);
  if (kindOfName(t) !== 'image') throw new HttpError(400, 'badThumbnail', `${field}: not an image: ${t}`, field);
  if (batch) {
    const from = join(batchDir(ctx.uploads(), batch), t);
    if (existsSync(from)) {
      const name = freeIn(g.dir, t);
      d.youtube.thumbnail = name;
      return { from, name };
    }
  }
  if (!existsSync(join(g.dir, t))) throw new HttpError(400, 'badThumbnail', `${field}: file not found: ${t}`, field);
  return null;
}

interface Prepared {
  g: Group;
  readme: string;
  staged: Staged | null;
  configs: GroupPreview['configs'];
}

async function prepare(ctx: WebContext, profileId: string, folder: string, body: unknown): Promise<Prepared> {
  const g = await openGroup(ctx, profileId, folder);
  const b = bodyObj(body);
  const d = parseGroup(b.group, 'group');
  d.slug = g.name.slug;
  if (d.files.length !== g.media.length || [...d.files].sort().join('\n') !== [...g.media].sort().join('\n')) {
    throw new HttpError(400, 'filesFixed', 'group.files: the files of a saved group cannot change; only their order', 'group.files');
  }
  const items = d.files.map((f) => g.facts.get(f)!);
  const vars = { slug: g.name.slug, date: g.name.date, counter: g.name.counter, profile: g.p.profile.name };
  const problems = groupProblems(d, items, g.p.profile, vars);
  if (problems.length > 0) throw problemError('group', problems[0]);
  const staged = thumbnail(ctx, g, d, typeof b.batch === 'string' ? b.batch : '');
  const readme = readmeText(d, items, g.p.profile, keptFrom(g.fm), g.readme === null ? '' : readmeBody(g.readme));
  const files = staged ? [...g.files, fileStat(dirname(staged.from), basename(staged.from), staged.name)] : g.files;
  const configs = await dryBuild(ctx, g.p, g.dir, folder, readme, files);
  return { g, readme, staged, configs };
}

export async function previewEdit(ctx: WebContext, profileId: string, folder: string, body: unknown): Promise<GroupPreview[]> {
  const { g, readme, configs } = await prepare(ctx, profileId, folder, body);
  const [nextSlot] = nextSlots(ctx, g.p, [{ id: g.name.id, configs }]);
  return [{ folder, readme, configs, nextSlot }];
}

// Rewrites README.md in place, then runs plan for the group.
export async function saveEdit(ctx: WebContext, profileId: string, folder: string, body: unknown): Promise<SaveResult> {
  const { g, readme, staged, configs } = await prepare(ctx, profileId, folder, body);
  rejectInvalid(configs, 'group');
  if (staged) await moveFile(staged.from, join(g.dir, staged.name));
  writeAtomic(join(g.dir, 'README.md'), readme);
  ctx.store.logEvent({ profile: g.p.id, groupId: g.name.id }, 'info', `edited ${folder}`);
  return { folders: [folder], lines: await planLines(ctx, g.p, new Set([g.name.id])) };
}
