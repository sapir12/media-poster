import { existsSync, readFileSync, readdirSync, statSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseProfile, type Profile } from '../config/profile.ts';
import type { Settings } from '../config/settings.ts';
import { PLATFORMS, type Platform, type PostKey, type PostRow, type State, type Store } from '../store/store.ts';
import type { Probe } from '../media/probe.ts';
import { buildGroup, type Outcome } from './build.ts';
import { canonicalJson } from './canonical.ts';
import { IG_DIRECT, inputHash, type FileStat } from './hash.ts';
import { igDirectUpload } from '../config/secrets.ts';
import { moveLooseFiles } from './loose.ts';
import { parseGroupName, type GroupName } from './names.ts';
import { naturalCompare } from './natural.ts';

export interface PlanContext {
  settings: Settings;
  settingsBytes: Buffer;
  store: Store;
  probe: Probe;
  // Whether a profile's Instagram token uploads video straight to Meta (Unified login). Default: read secrets.json.
  igDirect?: (profile: string) => boolean;
}

export interface PlanLine {
  profile: string;
  group: string;
  platform: Platform | null;
  state: State | 'off' | 'error';
  error: string | null;
}

const FROZEN = new Set<State>(['converting', 'uploading', 'processing', 'published']);

export const configPath = (dir: string, p: Platform): string => join(dir, '.out', `${p}.json`);

// Seconds of the still video an image story goes out as (DESIGN §10.1), from .out/instagram.json; else null.
export function storyVideoSeconds(dir: string): number | null {
  try {
    const c = JSON.parse(readFileSync(configPath(dir, 'instagram'), 'utf8')) as { items?: { from_image?: boolean; seconds?: number }[] };
    const it = c.items?.find((x) => x.from_image === true);
    return it && typeof it.seconds === 'number' ? it.seconds : null;
  } catch {
    return null;
  }
}

function readHash(file: string): string | null {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { inputHash?: string }).inputHash ?? null;
  } catch {
    return null;
  }
}

function listDirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(naturalCompare);
}

function listFiles(dir: string): FileStat[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== 'README.md')
    .map((e) => {
      const s = statSync(join(dir, e.name));
      return { name: e.name, size: s.size, mtimeMs: s.mtimeMs };
    });
}

function upToDate(dir: string, hash: string, rows: PostRow[]): boolean {
  const present = PLATFORMS.filter((p) => existsSync(configPath(dir, p)));
  return present.length > 0
    && rows.length === present.length
    && rows.every((r) => r.state !== 'invalid' && present.includes(r.platform) && readHash(configPath(dir, r.platform)) === hash);
}

function apply(ctx: PlanContext, dir: string, key: PostKey, outcome: Outcome, hash: string): PlanLine {
  const row = ctx.store.getPost(key);
  const line = (state: PlanLine['state'], error: string | null): PlanLine =>
    ({ profile: key.profile, group: key.groupId, platform: key.platform, state, error });
  if (row && FROZEN.has(row.state)) return line(row.state, row.error);
  const file = configPath(dir, key.platform);
  if (outcome.kind === 'off') {
    rmSync(file, { force: true });
    if (row) ctx.store.deletePost(key);
    return line('off', outcome.reason);
  }
  if (outcome.kind === 'invalid') {
    rmSync(file, { force: true });
    if (row?.state !== 'invalid' || row.error !== outcome.error) {
      ctx.store.setState(key, 'invalid', outcome.error, { level: 'error', message: outcome.error });
    }
    return line('invalid', outcome.error);
  }
  if (readHash(file) !== hash) {
    mkdirSync(join(dir, '.out'), { recursive: true });
    writeFileSync(file, canonicalJson(outcome.config));
  }
  if (!row || row.state === 'invalid') {
    ctx.store.setState(key, 'pending', null, { level: 'info', message: 'planned' });
    return line('pending', null);
  }
  return line(row.state, row.error);
}

async function planGroup(
  ctx: PlanContext, profileId: string, profile: Profile, profileBytes: Buffer, dir: string, name: GroupName,
): Promise<PlanLine[]> {
  const files = listFiles(dir);
  const readmePath = join(dir, 'README.md');
  const readme = existsSync(readmePath) ? readFileSync(readmePath) : null;
  const igDirect = (ctx.igDirect ?? ((p) => igDirectUpload(ctx.settings.paths.data, p)))(profileId);
  const hash = inputHash(readme, files, profileBytes, ctx.settingsBytes, igDirect ? IG_DIRECT : '');
  const rows = ctx.store.listPosts(profileId, name.id);
  if (upToDate(dir, hash, rows)) {
    return PLATFORMS.map((p) => {
      const r = rows.find((x) => x.platform === p);
      return { profile: profileId, group: name.id, platform: p, state: r?.state ?? 'off', error: r?.error ?? null };
    });
  }
  const outcomes = await buildGroup(
    { profileId, profile, settings: ctx.settings, dir, name, readme, files, hash, igDirect }, ctx.probe);
  return PLATFORMS.map((p) => apply(ctx, dir, { profile: profileId, groupId: name.id, platform: p }, outcomes[p], hash));
}

interface Folder {
  folder: string;
  name: GroupName | null;
  error: string | null;
}

function scan(profileDir: string): Folder[] {
  return listDirs(profileDir).map((folder) => {
    try {
      return { folder, name: parseGroupName(folder), error: null };
    } catch (e) {
      return { folder, name: null, error: (e as Error).message };
    }
  });
}

export async function planProfile(ctx: PlanContext, profileDir: string): Promise<PlanLine[]> {
  const profileId = basename(profileDir);
  const errorLine = (group: string, error: string): PlanLine =>
    ({ profile: profileId, group, platform: null, state: 'error', error });
  const yamlPath = join(profileDir, 'profile.yaml');
  if (!existsSync(yamlPath)) return [errorLine('-', 'profile.yaml missing')];
  const profileBytes = readFileSync(yamlPath);
  let profile: Profile;
  try {
    profile = parseProfile(profileBytes.toString('utf8'), profileId);
  } catch (e) {
    return [errorLine('-', `profile.yaml: ${(e as Error).message}`)];
  }

  const ids = new Set(scan(profileDir).flatMap((f) => (f.name ? [f.name.id] : [])));
  for (const m of moveLooseFiles(profileDir, ids)) {
    ctx.store.logEvent({ profile: profileId, groupId: m.group }, 'info', `moved loose file ${m.file} into ${m.group}`);
  }

  const folders = scan(profileDir);
  const count = new Map<string, number>();
  for (const f of folders) if (f.name) count.set(f.name.id, (count.get(f.name.id) ?? 0) + 1);

  const lines: PlanLine[] = [];
  const groups: { folder: string; name: GroupName }[] = [];
  for (const f of folders) {
    if (!f.name) lines.push(errorLine(f.folder, f.error ?? 'invalid folder name'));
    else if (count.get(f.name.id)! > 1) lines.push(errorLine(f.folder, `duplicate group ID ${f.name.id}; both ignored`));
    else groups.push({ folder: f.folder, name: f.name });
  }
  groups.sort((a, b) => (a.name.id < b.name.id ? -1 : a.name.id > b.name.id ? 1 : 0));
  for (const g of groups) {
    lines.push(...await planGroup(ctx, profileId, profile, profileBytes, join(profileDir, g.folder), g.name));
  }
  return lines;
}

export async function planAll(ctx: PlanContext): Promise<PlanLine[]> {
  const root = ctx.settings.paths.media;
  if (!existsSync(root)) throw new Error(`media folder not found: ${root}`);
  const lines: PlanLine[] = [];
  for (const dir of listDirs(root)) lines.push(...await planProfile(ctx, join(root, dir)));
  return lines;
}
