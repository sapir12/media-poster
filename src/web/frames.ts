import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { filterFor, type Fit } from '../media/fit.ts';
import type { MediaInfo, Probe } from '../media/probe.ts';
import { HttpError } from './http.ts';

export const FRAME_WIDTH = 270;
const SIZE_MAX = 8192;
const PARALLEL = 2;

export interface FrameSpec {
  fit: Fit | 'none';
  width: number;
  height: number;
}

const run = promisify(execFile);

export function parseSpec(url: URL): FrameSpec {
  const fit = url.searchParams.get('fit') ?? 'none';
  if (fit !== 'crop' && fit !== 'pad' && fit !== 'none') throw new HttpError(400, 'badRequest', 'fit: crop, pad or none', 'fit');
  const size = (key: string): number => {
    const n = Number(url.searchParams.get(key) ?? 2);
    if (!Number.isInteger(n) || n < 2 || n > SIZE_MAX) throw new HttpError(400, 'badRequest', `${key}: 2 to ${SIZE_MAX}`, key);
    return n;
  };
  return { fit, width: size('w'), height: size('h') };
}

// Video: the frame at 1 s, or the middle if shorter. Filters: the same strings as the real conversion (DESIGN §10).
export function frameArgs(src: string, out: string, info: MediaInfo, spec: FrameSpec): string[] {
  const seek = info.kind === 'video' ? ['-ss', String(info.duration >= 1 ? 1 : info.duration / 2)] : [];
  const target = { width: spec.width, height: spec.height, ratio: spec.width / spec.height };
  const fit = spec.fit === 'none' ? '' : `${filterFor(spec.fit, target)},`;
  return ['-v', 'error', '-y', ...seek, '-i', src, '-filter_complex', `${fit}scale=${FRAME_WIDTH}:-2`,
    '-frames:v', '1', '-q:v', '4', out];
}

let active = 0;
const waiting: (() => void)[] = [];
const inFlight = new Map<string, Promise<string>>();

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

// Returns the path of a cached JPEG preview of src, made with ffmpeg if missing.
export function frame(src: string, cacheDir: string, spec: FrameSpec, probe: Probe): Promise<string> {
  const st = statSync(src);
  const key = createHash('sha1').update(JSON.stringify([src, st.size, st.mtimeMs, spec])).digest('hex');
  const out = join(cacheDir, `${key}.jpg`);
  if (existsSync(out)) return Promise.resolve(out);
  const pending = inFlight.get(out);
  if (pending) return pending;
  const job = limited(async () => {
    mkdirSync(cacheDir, { recursive: true });
    const tmp = join(cacheDir, `${key}.tmp.jpg`);
    try {
      await run('ffmpeg', frameArgs(src, tmp, await probe(src), spec), { windowsHide: true });
      renameSync(tmp, out);
      return out;
    } catch (e) {
      rmSync(tmp, { force: true });
      throw new HttpError(500, 'noPreview', `preview failed: ${(e as Error).message.split('\n')[0]}`);
    }
  }).finally(() => inFlight.delete(out));
  inFlight.set(out, job);
  return job;
}
