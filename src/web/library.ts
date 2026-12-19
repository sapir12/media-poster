import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parseProfile, type Profile } from '../config/profile.ts';
import { parseGroupName } from '../plan/names.ts';
import { naturalCompare } from '../plan/natural.ts';
import { configPath, storyVideoSeconds } from '../plan/plan.ts';
import { PLATFORMS, type Platform, type PostRow, type Store } from '../store/store.ts';
import { shownError } from '../shared/shownError.ts';
import { HttpError } from './http.ts';
import { offReason } from './offReason.ts';
import type { GroupFiles, LibraryGroup, LibraryProfile, PlatformState } from './types.ts';

const BUSY = new Set(['converting', 'uploading', 'processing']);

export function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(naturalCompare);
}

function readProfile(dir: string, id: string): { profile: Profile | null; error: string | null } {
  const file = join(dir, 'profile.yaml');
  if (!existsSync(file)) return { profile: null, error: 'profile.yaml missing' };
  try {
    return { profile: parseProfile(readFileSync(file, 'utf8'), id), error: null };
  } catch (e) {
    return { profile: null, error: `profile.yaml: ${(e as Error).message}` };
  }
}

function platformStates(rows: PostRow[]): Record<Platform, PlatformState | null> {
  const out = {} as Record<Platform, PlatformState | null>;
  for (const p of PLATFORMS) {
    const r = rows.find((x) => x.platform === p);
    out[p] = r ? { state: r.state, error: shownError(r.state, r.error), paused: r.paused === 1, url: r.url } : null;
  }
  return out;
}

function listGroups(dir: string, profileId: string, profile: Profile | null, store: Store): LibraryGroup[] {
  const none = { instagram: null, youtube: null };
  const parsed = listDirs(dir).map((folder) => {
    try {
      return { folder, id: parseGroupName(folder).id, error: null as string | null };
    } catch (e) {
      return { folder, id: null, error: (e as Error).message };
    }
  });
  const count = new Map<string, number>();
  for (const g of parsed) if (g.id) count.set(g.id, (count.get(g.id) ?? 0) + 1);
  const groups: LibraryGroup[] = parsed.map((g) => {
    if (!g.id) return { ...g, broken: true, platforms: none, offReasons: none, storyVideoSeconds: null };
    if (count.get(g.id)! > 1) {
      return {
        ...g, error: `duplicate group ID ${g.id}; both ignored`, broken: true, platforms: none, offReasons: none, storyVideoSeconds: null,
      };
    }
    const platforms = platformStates(store.listPosts(profileId, g.id));
    const reason = (p: Platform) => (platforms[p] ? null : offReason(profile, join(dir, g.folder), p));
    return {
      ...g, broken: false, platforms, offReasons: { instagram: reason('instagram'), youtube: reason('youtube') },
      storyVideoSeconds: platforms.instagram ? storyVideoSeconds(join(dir, g.folder)) : null,
    };
  });
  const key = (g: LibraryGroup): string => g.id ?? `~${g.folder}`;
  return groups.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

export function listLibrary(media: string, store: Store): LibraryProfile[] {
  return listDirs(media).map((id) => {
    const dir = join(media, id);
    const { profile, error } = readProfile(dir, id);
    return { id, error, groups: listGroups(dir, id, profile, store) };
  });
}

const readOrNull = (file: string): string | null => (existsSync(file) ? readFileSync(file, 'utf8') : null);

export function readGroup(dir: string): GroupFiles {
  return {
    readme: readOrNull(join(dir, 'README.md')),
    configs: { instagram: readOrNull(configPath(dir, 'instagram')), youtube: readOrNull(configPath(dir, 'youtube')) },
  };
}

function freeName(trash: string, folder: string): string {
  if (!existsSync(join(trash, folder))) return folder;
  let n = 2;
  while (existsSync(join(trash, `${folder}~${n}`))) n++;
  return `${folder}~${n}`;
}

// Moves the group folder to <profile>/.trash/. SQLite rows stay, so a restored group is not posted twice.
export function trashGroup(store: Store, profileId: string, profileDir: string, folder: string): string {
  let id: string | null = null;
  try {
    id = parseGroupName(folder).id;
  } catch {
    id = null;
  }
  if (id && store.listPosts(profileId, id).some((r) => BUSY.has(r.state))) {
    throw new HttpError(409, 'groupBusy', 'a platform is posting this group now');
  }
  const trash = join(profileDir, '.trash');
  mkdirSync(trash, { recursive: true });
  const target = freeName(trash, folder);
  renameSync(join(profileDir, folder), join(trash, target));
  store.logEvent({ profile: profileId, groupId: id ?? undefined }, 'info', `moved ${folder} to .trash/${target}`);
  return target;
}
