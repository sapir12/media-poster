import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Profile } from '../config/profile.ts';
import { isMediaName, kindOfName } from '../media/kinds.ts';
import { block, OFF_REASONS } from '../plan/build.ts';
import { frontMatter } from '../plan/readme.ts';
import type { Platform } from '../store/store.ts';

// Why plan leaves a platform off for a group, without running ffprobe. null = no known reason.
export function offReason(profile: Profile | null, dir: string, platform: Platform): string | null {
  if (!profile) return null;
  const connected = platform === 'instagram' ? profile.instagram.account : profile.youtube.channel;
  if (connected === '') return OFF_REASONS.notConnected;
  let fm;
  try {
    const readme = join(dir, 'README.md');
    fm = frontMatter(existsSync(readme) ? readFileSync(readme) : null);
    if (block(fm, platform) === 'off') return OFF_REASONS.offInReadme;
  } catch {
    return null;
  }
  if (platform !== 'youtube') return null;
  const media = Array.isArray(fm.media)
    ? fm.media.filter((m): m is string => typeof m === 'string')
    : readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && isMediaName(e.name)).map((e) => e.name);
  if (media.length > 1) return OFF_REASONS.multiFile;
  if (media.length === 1 && kindOfName(media[0]) === 'image') return OFF_REASONS.videoOnly;
  return null;
}
