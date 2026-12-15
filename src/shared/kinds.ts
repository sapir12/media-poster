// Loaded by Node and by the browser (/shared/kinds.ts). No Node APIs here.
export type Kind = 'video' | 'image';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.avi', '.webm', '.wmv', '.mpg', '.mpeg', '.3gp', '.mts', '.m2ts']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp']);

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function kindOfName(name: string): Kind | null {
  const ext = extOf(name);
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

export const isMediaName = (name: string): boolean => kindOfName(name) !== null;

export const MEDIA_ACCEPT = [...VIDEO_EXT, ...IMAGE_EXT].join(',');
