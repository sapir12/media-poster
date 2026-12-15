import { extname } from 'node:path';

export type Kind = 'video' | 'image';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.avi', '.webm', '.wmv', '.mpg', '.mpeg', '.3gp', '.mts', '.m2ts']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp']);

export function kindOfName(name: string): Kind | null {
  const ext = extname(name).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

export const isMediaName = (name: string): boolean => kindOfName(name) !== null;
