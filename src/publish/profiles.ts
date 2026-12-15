import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseProfile, type Profile, type Slots } from '../config/profile.ts';
import { naturalCompare } from '../plan/natural.ts';
import type { Platform } from '../store/store.ts';

export interface ProfileInfo {
  id: string;
  dir: string;
  profile: Profile | null;
  error: string | null;
}

export function listProfileInfos(media: string): ProfileInfo[] {
  if (!existsSync(media)) return [];
  return readdirSync(media, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(naturalCompare)
    .map((id) => {
      const dir = join(media, id);
      const file = join(dir, 'profile.yaml');
      if (!existsSync(file)) return { id, dir, profile: null, error: 'profile.yaml missing' };
      try {
        return { id, dir, profile: parseProfile(readFileSync(file, 'utf8'), id), error: null };
      } catch (e) {
        return { id, dir, profile: null, error: `profile.yaml: ${(e as Error).message}` };
      }
    });
}

export const accountOf = (p: Profile, platform: Platform): string =>
  platform === 'instagram' ? p.instagram.account : p.youtube.channel;

export const ruleOf = (p: Profile, platform: Platform): Slots | null =>
  platform === 'instagram' ? p.instagram.slots : p.youtube.slots;
