import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { kindOfName } from '../media/kinds.ts';
import { groupIdFor, parseGroupName } from '../plan/names.ts';
import { folderName, groupProblems, type DraftGroup } from '../shared/draft.ts';
import type { Facts } from '../shared/rules.ts';
import type { Store } from '../store/store.ts';
import type { WebContext } from './context.ts';
import { parseDraft, problemError } from './draftInput.ts';
import {
  dryBuild, fileStat, loadProfile, moveFile, planLines, probeFacts, rejectInvalid, type LoadedProfile,
} from './groupBuild.ts';
import { HttpError } from './http.ts';
import { nextSlots } from './nextSlot.ts';
import { safeName } from './paths.ts';
import { readmeText } from './readmeWrite.ts';
import { batchDir } from './staging.ts';
import type { GroupPreview, SaveResult } from './types.ts';

const COUNTER_MAX = 99;

interface Planned {
  id: string;
  folder: string;
  readme: string;
  // Files to move from staging: media, then the thumbnail.
  move: string[];
}

interface Prepared {
  p: LoadedProfile;
  staging: string;
  groups: Planned[];
}

function takenIds(profileDir: string): Set<string> {
  const ids = new Set<string>();
  const scan = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      try {
        ids.add(parseGroupName(e.name.replace(/^\.wizard-/, '').replace(/~\d+$/, '')).id);
      } catch {
        // not a group folder
      }
    }
  };
  scan(profileDir);
  scan(join(profileDir, '.trash'));
  return ids;
}

// The save time, moved on by whole seconds until no group ID is taken on disk, in .trash or in SQLite.
export function freeTime(profileDir: string, store: Store, profileId: string, start: Date, count: number): Date {
  const taken = takenIds(profileDir);
  for (let s = 0; s < 3600; s++) {
    const t = new Date(start.getTime() + s * 1000);
    const ids = Array.from({ length: count }, (_, i) => groupIdFor(t, i + 1));
    if (ids.every((id) => !taken.has(id) && store.listPosts(profileId, id).length === 0)) return t;
  }
  throw new HttpError(409, 'busy', 'no free folder name; try again');
}

function checkFiles(groups: DraftGroup[]): void {
  const used = new Set<string>();
  groups.forEach((g, i) => {
    const thumb = g.youtube.on && g.youtube.thumbnail !== null ? [g.youtube.thumbnail] : [];
    for (const f of [...g.files, ...thumb]) {
      const field = `groups[${i}].files`;
      safeName(f, field);
      if (used.has(f)) throw new HttpError(400, 'fileTwice', `${field}: a file is used twice: ${f}`, field);
      used.add(f);
    }
  });
}

function thumbnailOf(staging: string, g: DraftGroup, field: string): string[] {
  const t = g.youtube.thumbnail;
  if (!g.youtube.on || t === null || g.youtube.type !== 'video') return [];
  if (kindOfName(t) !== 'image' || !existsSync(join(staging, t))) {
    throw new HttpError(400, 'badThumbnail', `${field}: thumbnail must be an uploaded image: ${t}`, field);
  }
  return [t];
}

async function prepare(ctx: WebContext, body: unknown): Promise<Prepared> {
  const d = parseDraft(body);
  if (d.groups.length > COUNTER_MAX) throw new HttpError(400, 'badRequest', `max ${COUNTER_MAX} groups`, 'groups');
  const p = loadProfile(ctx.media(), d.profile);
  const staging = batchDir(ctx.uploads(), d.batch);
  checkFiles(d.groups);
  const facts = await probeFacts(ctx, staging, d.groups.flatMap((g) => g.files), 'files');
  const time = freeTime(p.dir, ctx.store, p.id, ctx.now(), d.groups.length);
  const groups = d.groups.map((g, i): Planned => {
    const path = `groups[${i}]`;
    const id = groupIdFor(time, i + 1);
    const name = parseGroupName(id);
    const items: Facts[] = g.files.map((f) => facts.get(f)!);
    const vars = { slug: g.slug, date: name.date, counter: name.counter, profile: p.profile.name };
    const problems = groupProblems(g, items, p.profile, vars);
    if (problems.length > 0) throw problemError(path, problems[0]);
    const thumb = thumbnailOf(staging, g, `${path}.youtube.thumbnail`);
    return { id, folder: folderName(id, g.slug), readme: readmeText(g, items, p.profile), move: [...g.files, ...thumb] };
  });
  return { p, staging, groups };
}

async function buildAll(ctx: WebContext, prep: Prepared): Promise<GroupPreview[]> {
  const built = [];
  for (const g of prep.groups) {
    const files = g.move.map((f) => fileStat(prep.staging, f));
    built.push({ id: g.id, folder: g.folder, readme: g.readme, configs: await dryBuild(ctx, prep.p, prep.staging, g.folder, g.readme, files) });
  }
  const slots = nextSlots(ctx, prep.p, built);
  return built.map(({ folder, readme, configs }, i) => ({ folder, readme, configs, nextSlot: slots[i] }));
}

export async function previewNew(ctx: WebContext, body: unknown): Promise<GroupPreview[]> {
  return buildAll(ctx, await prepare(ctx, body));
}

async function writeGroups(prep: Prepared): Promise<void> {
  const moved: [string, string][] = [];
  const temps = prep.groups.map((g) => join(prep.p.dir, `.wizard-${g.folder}`));
  try {
    for (const [i, g] of prep.groups.entries()) {
      mkdirSync(temps[i]);
      for (const f of g.move) {
        await moveFile(join(prep.staging, f), join(temps[i], f));
        moved.push([join(prep.staging, f), join(temps[i], f)]);
      }
      writeFileSync(join(temps[i], 'README.md'), g.readme);
    }
  } catch (e) {
    for (const [from, to] of moved.reverse()) await moveFile(to, from).catch(() => undefined);
    for (const t of temps) rmSync(t, { recursive: true, force: true });
    throw e;
  }
  prep.groups.forEach((g, i) => renameSync(temps[i], join(prep.p.dir, g.folder)));
}

// Validates everything again, writes one folder per group, then runs plan for them.
export async function saveNew(ctx: WebContext, body: unknown): Promise<SaveResult> {
  const prep = await prepare(ctx, body);
  const built = await buildAll(ctx, prep);
  built.forEach((b, i) => rejectInvalid(b.configs, `groups[${i}]`));
  await writeGroups(prep);
  rmSync(prep.staging, { recursive: true, force: true });
  for (const g of prep.groups) ctx.store.logEvent({ profile: prep.p.id, groupId: g.id }, 'info', `created ${g.folder}`);
  const lines = await planLines(ctx, prep.p, new Set(prep.groups.map((g) => g.id)));
  return { folders: prep.groups.map((g) => g.folder), lines };
}
