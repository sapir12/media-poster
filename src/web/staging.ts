import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { extname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { kindOfName } from '../media/kinds.ts';
import { UPLOAD_MAX_BYTES } from '../shared/limits.ts';
import type { Probe } from '../media/probe.ts';
import { HttpError } from './http.ts';
import { safeName } from './paths.ts';
import type { StagedFile } from './types.ts';

export const STAGING_MAX_AGE_MS = 24 * 3600_000;
const BATCH = /^[0-9a-f]{32}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const NAME_MAX = 100;

export function newBatch(root: string): string {
  const id = randomBytes(16).toString('hex');
  mkdirSync(join(root, id), { recursive: true });
  return id;
}

export function batchDir(root: string, id: string): string {
  if (!BATCH.test(id)) throw new HttpError(400, 'badRequest', 'batch: not valid', 'batch');
  const dir = join(root, id);
  if (!existsSync(dir)) throw new HttpError(404, 'batchGone', 'batch: not found; upload the files again', 'batch');
  return dir;
}

// Keeps the last path part only, replaces characters Windows forbids, trims dots and spaces.
export function cleanName(raw: string): string {
  const last = raw.split(/[\\/]/).pop() ?? '';
  const name = last.normalize('NFC').replace(/[:*?"<>|\x00-\x1f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  const ext = extname(name);
  let stem = [...name.slice(0, name.length - ext.length)].slice(0, NAME_MAX).join('') || 'file';
  if (RESERVED.test(stem)) stem = `_${stem}`;
  return stem + ext;
}

export function mediaName(raw: string): string {
  const name = cleanName(raw);
  if (!kindOfName(name)) throw new HttpError(400, 'badFileType', `${name}: not a photo or video file`, 'name');
  return safeName(name, 'name');
}

function freeName(dir: string, name: string): string {
  const taken = (n: string) => existsSync(join(dir, n)) || existsSync(join(dir, `${n}.part`));
  if (!taken(name)) return name;
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let n = 2;
  while (taken(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}

// Streams the request body to <dir>/<name>, then runs ffprobe. Never holds the whole file in memory.
export async function receive(
  req: IncomingMessage, dir: string, rawName: string, probe: Probe, max = UPLOAD_MAX_BYTES,
): Promise<StagedFile> {
  const declared = Number(req.headers['content-length']);
  if (declared > max) throw new HttpError(413, 'fileTooLarge', `file larger than ${max} bytes`);
  const name = freeName(dir, mediaName(rawName));
  const part = join(dir, `${name}.part`);
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      if (size > max) done(new HttpError(413, 'fileTooLarge', `file larger than ${max} bytes`));
      else done(null, chunk);
    },
  });
  try {
    await pipeline(req, limit, createWriteStream(part, { flags: 'wx' }));
  } catch (e) {
    rmSync(part, { force: true });
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'uploadBroken', `upload stopped: ${(e as Error).message}`);
  }
  const file = join(dir, name);
  renameSync(part, file);
  try {
    const info = await probe(file);
    return { name, size, kind: info.kind, width: info.width, height: info.height, duration: info.duration };
  } catch (e) {
    rmSync(file, { force: true });
    throw new HttpError(400, 'badMedia', `${name}: cannot read media: ${(e as Error).message}`, 'name');
  }
}

export function removeStaged(dir: string, rawName: string): void {
  rmSync(join(dir, safeName(rawName, 'name')), { force: true });
}

function newest(dir: string): number {
  let t = statSync(dir).mtimeMs;
  for (const e of readdirSync(dir)) t = Math.max(t, statSync(join(dir, e)).mtimeMs);
  return t;
}

// Deletes staging folders not touched for 24 h. Runs when the server starts.
export function cleanStaging(root: string, nowMs: number): string[] {
  if (!existsSync(root)) return [];
  const removed: string[] = [];
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = join(root, e.name);
    try {
      if (nowMs - newest(dir) <= STAGING_MAX_AGE_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      removed.push(e.name);
    } catch {
      // a file is open (Windows); the next start tries again
    }
  }
  return removed;
}
