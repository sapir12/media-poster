import { mkdtempSync, rmSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { MediaInfo, Probe } from '../src/media/probe.ts';

export function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'media-poster-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const FIXED_TIME = new Date('2026-12-15T12:00:00Z');

export function write(file: string, content: string | Buffer, when = FIXED_TIME): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  utimesSync(file, when, when);
}

export const video = (width: number, height: number, duration: number): MediaInfo =>
  ({ kind: 'video', width, height, duration, codec: 'h264' });
export const image = (width: number, height: number): MediaInfo =>
  ({ kind: 'image', width, height, duration: 0, codec: 'mjpeg' });

export function fakeProbe(table: Record<string, MediaInfo>): Probe & { calls: number } {
  const probe = async (file: string): Promise<MediaInfo> => {
    probe.calls++;
    const info = table[basename(file)];
    if (!info) throw new Error('unknown file');
    return info;
  };
  probe.calls = 0;
  return probe;
}
