// DESIGN §5.1: what each group can become. Loaded by plan (Node) and by the browser (/shared/rules.ts).
import { IG_REEL_MAX_S, IG_REEL_MIN_S, IG_STORY_MAX_S, YT_SHORT_MAX_S } from './limits.ts';

export type Kind = 'video' | 'image';
export type Platform = 'instagram' | 'youtube';
export const PLATFORM_LIST: readonly Platform[] = ['instagram', 'youtube'];

export interface Facts {
  kind: Kind;
  width: number;
  height: number;
  duration: number;
}

export type OffReason = 'multiFile' | 'videoOnly';

// First value = default.
export function igTypes(items: Facts[]): string[] {
  if (items.length > 1) return ['carousel'];
  return items[0].kind === 'video' ? ['reel', 'story'] : ['image', 'story'];
}

export function ytDefaultType(f: Facts): 'short' | 'video' {
  return f.height >= f.width && f.duration <= YT_SHORT_MAX_S ? 'short' : 'video';
}

export function ytTypes(items: Facts[]): string[] {
  return ytDefaultType(items[0]) === 'short' ? ['short', 'video'] : ['video', 'short'];
}

export function typesFor(platform: Platform, items: Facts[]): string[] {
  return platform === 'instagram' ? igTypes(items) : ytTypes(items);
}

// Why YouTube cannot take this group, or null.
export function youtubeOff(items: Facts[]): OffReason | null {
  if (items.length > 1) return 'multiFile';
  if (items[0].kind !== 'video') return 'videoOnly';
  return null;
}

export interface Range {
  min: number;
  max: number;
}

// Allowed video duration in seconds for a type, or null = no rule.
export function durationRange(platform: Platform, type: string): Range | null {
  if (platform === 'instagram' && type === 'reel') return { min: IG_REEL_MIN_S, max: IG_REEL_MAX_S };
  if (platform === 'instagram' && type === 'story') return { min: 0, max: IG_STORY_MAX_S };
  if (platform === 'youtube' && type === 'short') return { min: 0, max: YT_SHORT_MAX_S };
  return null;
}

export function durationFits(platform: Platform, type: string, f: Facts): boolean {
  const r = durationRange(platform, type);
  return f.kind !== 'video' || r === null || (f.duration >= r.min && f.duration <= r.max);
}

// YouTube type video is uploaded as it is; every other type is fitted (DESIGN §10).
export const hasFit = (platform: Platform, type: string): boolean => platform === 'instagram' || type === 'short';
