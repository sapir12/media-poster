import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseProfile, type Profile } from '../config/profile.ts';
import { isMediaName } from '../media/kinds.ts';
import { buildGroup, type Outcome } from '../plan/build.ts';
import { canonicalJson } from '../plan/canonical.ts';
import { IG_DIRECT, inputHash, type FileStat } from '../plan/hash.ts';
import { igDirectUpload } from '../config/secrets.ts';
import { parseGroupName } from '../plan/names.ts';
import { planProfile } from '../plan/plan.ts';
import type { Facts, Platform } from '../shared/rules.ts';
import type { WebContext } from './context.ts';
import { shownError } from '../shared/shownError.ts';
import { HttpError } from './http.ts';
import { existingDir } from './paths.ts';
import type { ConfigPreview, SaveLine } from './types.ts';

export interface LoadedProfile {
  id: string;
  dir: string;
  profile: Profile;
  bytes: Buffer;
}

export function loadProfile(media: string, id: string): LoadedProfile {
  const dir = existingDir(media, id, 'profile');
  const file = join(dir, 'profile.yaml');
  if (!existsSync(file)) throw new HttpError(400, 'invalid', 'profile.yaml missing', 'profile');
  const bytes = readFileSync(file);
  return { id, dir, profile: parseProfile(bytes.toString('utf8'), id), bytes };
}

export function fileStat(dir: string, name: string, as = name): FileStat {
  const s = statSync(join(dir, name));
  return { name: as, size: s.size, mtimeMs: s.mtimeMs };
}

export function listFileStats(dir: string): FileStat[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== 'README.md')
    .map((e) => fileStat(dir, e.name));
}

export async function probeFacts(ctx: WebContext, dir: string, names: string[], field: string): Promise<Map<string, Facts>> {
  const out = new Map<string, Facts>();
  for (const name of names) {
    const file = join(dir, name);
    if (!isMediaName(name) || !existsSync(file)) throw new HttpError(400, 'fileMissing', `${field}: file not found: ${name}`, field);
    try {
      const i = await ctx.probe(file);
      out.set(name, { kind: i.kind, width: i.width, height: i.height, duration: i.duration });
    } catch (e) {
      throw new HttpError(400, 'badMedia', `${name}: cannot read media: ${(e as Error).message}`, field);
    }
  }
  return out;
}

function preview(o: Outcome): ConfigPreview {
  if (o.kind === 'config') return { kind: 'config', text: canonicalJson(o.config) };
  if (o.kind === 'off') return { kind: 'off', reason: o.reason };
  return { kind: 'invalid', error: o.error };
}

// Runs plan's build on files that are not in place yet (or not changed yet). Writes nothing.
export async function dryBuild(
  ctx: WebContext, p: LoadedProfile, dir: string, folder: string, readme: string, files: FileStat[],
): Promise<Record<Platform, ConfigPreview>> {
  const { settings, bytes } = ctx.load();
  const buf = Buffer.from(readme, 'utf8');
  const igDirect = igDirectUpload(settings.paths.data, p.id);
  const hash = inputHash(buf, files, p.bytes, bytes, igDirect ? IG_DIRECT : '');
  const out = await buildGroup({
    profileId: p.id, profile: p.profile, settings, dir, name: parseGroupName(folder), readme: buf, files, hash, igDirect,
  }, ctx.probe);
  return { instagram: preview(out.instagram), youtube: preview(out.youtube) };
}

export function rejectInvalid(configs: Record<Platform, ConfigPreview>, field: string): void {
  for (const c of Object.values(configs)) {
    if (c.kind === 'invalid') throw new HttpError(400, 'invalid', `${field}: ${c.error}`, field);
  }
}

// Rename; across drives: copy (keeping the modified time), then delete.
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    const s = statSync(from);
    await copyFile(from, to);
    utimesSync(to, s.atime, s.mtime);
    rmSync(from);
  }
}

export async function planLines(ctx: WebContext, p: LoadedProfile, ids: Set<string>): Promise<SaveLine[]> {
  const { settings, bytes } = ctx.load();
  const lines = await planProfile({ settings, settingsBytes: bytes, store: ctx.store, probe: ctx.probe }, p.dir);
  return lines.filter((l) => ids.has(l.group))
    .map((l) => ({ group: l.group, platform: l.platform, state: l.state, error: shownError(l.state, l.error) }));
}
