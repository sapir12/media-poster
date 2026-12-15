import { basename, extname } from 'node:path';
import type { Kind } from './kinds.ts';

export * from '../shared/fit.ts';

export function uploadPath(src: string, platform: 'instagram' | 'youtube', kind: Kind): string {
  const base = basename(src, extname(src));
  if (platform === 'youtube') return `.out/${base}.yt.mp4`;
  return `.out/${base}.ig.${kind === 'image' ? 'jpg' : 'mp4'}`;
}
