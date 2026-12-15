import { basename, extname } from 'node:path';
import { IG_IMAGE_RATIO_MAX, IG_IMAGE_RATIO_MIN, VERTICAL_HEIGHT, VERTICAL_WIDTH } from '../limits.ts';
import type { Kind } from './kinds.ts';

export const FIT_MODES = ['auto', 'crop', 'pad'] as const;
export type FitMode = (typeof FIT_MODES)[number];
export type Fit = 'crop' | 'pad';

export interface Target {
  width: number;
  height: number;
  ratio: number;
}

export interface FitItem {
  src: string;
  upload: string;
  fit: Fit | 'none';
  target: string;
  loss: number;
}

const even = (n: number): number => Math.max(2, 2 * Math.floor(n / 2));
const evenRound = (n: number): number => Math.max(2, 2 * Math.round(n / 2));

export function verticalTarget(): Target {
  return { width: VERTICAL_WIDTH, height: VERTICAL_HEIGHT, ratio: VERTICAL_WIDTH / VERTICAL_HEIGHT };
}

export function imageTarget(width: number, height: number, maxWidth: number): Target {
  const ratio = Math.min(Math.max(width / height, IG_IMAGE_RATIO_MIN), IG_IMAGE_RATIO_MAX);
  const w = even(Math.min(width, maxWidth));
  return { width: w, height: evenRound(w / ratio), ratio };
}

export function lossOf(r: number, R: number): number {
  return 1 - Math.min(r, R) / Math.max(r, R);
}

export function chooseFit(mode: FitMode, loss: number, cropMax: number): Fit {
  if (mode !== 'auto') return mode;
  return loss <= cropMax ? 'crop' : 'pad';
}

const fmt = (n: number): string => String(Number(n.toFixed(6)));

export function cropFilter(t: Target): string {
  const R = fmt(t.width / t.height);
  return `crop='min(iw,ih*${R})':'min(ih,iw/${R})',scale=${t.width}:${t.height}`;
}

export function padFilter(t: Target): string {
  const { width: W, height: H } = t;
  return `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20[bg];`
    + `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];`
    + `[bg][fg]overlay=(${W}-w)/2:(${H}-h)/2`;
}

export function filterFor(fit: Fit, t: Target): string {
  return fit === 'crop' ? cropFilter(t) : padFilter(t);
}

export function uploadPath(src: string, platform: 'instagram' | 'youtube', kind: Kind): string {
  const base = basename(src, extname(src));
  if (platform === 'youtube') return `.out/${base}.yt.mp4`;
  return `.out/${base}.ig.${kind === 'image' ? 'jpg' : 'mp4'}`;
}

export function fitItem(
  src: string, size: { width: number; height: number }, target: Target, mode: FitMode, cropMax: number, upload: string,
): FitItem {
  const loss = lossOf(size.width / size.height, target.ratio);
  return {
    src,
    upload,
    fit: chooseFit(mode, loss, cropMax),
    target: `${target.width}x${target.height}`,
    loss: Math.round(loss * 1000) / 1000,
  };
}
