// The `converting` state (DESIGN §10, §10.1): one ffmpeg run per item whose upload file differs from its source.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { Settings } from '../config/settings.ts';
import { filterFor, type FitItem, type Target } from '../media/fit.ts';
import { kindOfName } from '../media/kinds.ts';
import { IMAGE_VIDEO_DEFAULT_S, IMAGE_VIDEO_FPS } from '../shared/limits.ts';
import type { Config } from '../platforms/platform.ts';

const run = promisify(execFile);

export type Convert = (dir: string, config: Config, configFile: string) => Promise<void>;

export function parseTarget(target: string): Target {
  const m = /^(\d+)x(\d+)$/.exec(target);
  if (!m) throw new Error(`bad target size: ${target}`);
  const width = Number(m[1]);
  const height = Number(m[2]);
  return { width, height, ratio: width / height };
}

// ffmpeg -q:v runs 2 (best) to 31; settings quality runs 1 to 100.
export const jpegQscale = (quality: number): number => Math.min(31, Math.max(2, Math.round(31 - (quality / 100) * 29)));

function filterArgs(it: FitItem): string[] {
  return it.fit === 'none' ? [] : ['-filter_complex', filterFor(it.fit, parseTarget(it.target))];
}

// DESIGN §10.1: a story image as a still video. The image is fitted to its target (§10), held for `seconds`, with a
// silent stereo track (the command tested live in Dec 2026).
export function stillVideoArgs(src: string, out: string, it: FitItem): string[] {
  const secs = String(it.seconds ?? IMAGE_VIDEO_DEFAULT_S);
  const fps = String(IMAGE_VIDEO_FPS);
  const t = parseTarget(it.target);
  const fit = it.fit === 'none' ? `scale=${t.width}:${t.height}` : filterFor(it.fit, t);
  const filter = `${fit.startsWith('[') ? '' : '[0:v]'}${fit}[v]`;
  return ['-v', 'error', '-y',
    '-loop', '1', '-framerate', fps, '-t', secs, '-i', src,
    '-f', 'lavfi', '-t', secs, '-i', 'anullsrc=r=48000:cl=stereo',
    '-filter_complex', filter, '-map', '[v]', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', fps,
    '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', '-f', 'mp4', out];
}

export function ffmpegArgs(src: string, out: string, it: FitItem, enc: Settings['encode']): string[] {
  if (it.from_image) return stillVideoArgs(src, out, it);
  const head = ['-v', 'error', '-y', '-i', src, ...filterArgs(it)];
  if (kindOfName(it.upload) === 'image') {
    return [...head, '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', String(jpegQscale(enc.image.quality)), '-f', 'image2', '-update', '1', out];
  }
  const v = enc.video;
  const a = enc.audio;
  return [...head,
    '-c:v', v.codec, '-profile:v', v.profile, '-pix_fmt', v.pix_fmt, '-crf', String(v.crf),
    '-maxrate', v.maxrate, '-bufsize', v.bufsize, '-fpsmax', String(v.fps_max),
    '-c:a', a.codec, '-ar', String(a.rate), '-b:a', a.bitrate, '-ac', String(a.channels),
    ...(v.faststart ? ['-movflags', '+faststart'] : []), '-f', 'mp4', out];
}

// Up to date: the output is newer than its source and than the config (a changed fit rewrites the config).
export function upToDate(src: string, out: string, configFile: string): boolean {
  if (!existsSync(out)) return false;
  const t = statSync(out).mtimeMs;
  return t > statSync(src).mtimeMs && (!existsSync(configFile) || t > statSync(configFile).mtimeMs);
}

export function ffmpegConvert(enc: Settings['encode']): Convert {
  return async (dir, config, configFile) => {
    for (const it of config.items) {
      if (it.upload === it.src) continue;
      const src = join(dir, it.src);
      const out = join(dir, it.upload);
      if (upToDate(src, out, configFile)) continue;
      mkdirSync(dirname(out), { recursive: true });
      const part = `${out}.part`;
      try {
        await run('ffmpeg', ffmpegArgs(src, part, it, enc), { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      } catch (e) {
        rmSync(part, { force: true });
        throw new Error(`convert ${it.src} failed: ${(e as Error).message.split('\n').filter(Boolean).slice(-1)[0] ?? ''}`);
      }
      renameSync(part, out);
    }
  };
}
