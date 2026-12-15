// data/publish.lock (DESIGN §11): one publish run at a time.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_MAX_AGE_MS = 2 * 3_600_000;

interface LockData {
  pid: number;
  started: string;
}

export interface Lock {
  release(): void;
}

export const lockFile = (dataDir: string): string => join(dataDir, 'publish.lock');

function read(file: string): LockData | null {
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')) as LockData;
    return Number.isInteger(d.pid) && typeof d.started === 'string' ? d : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// Held: the file names a live process and is younger than 2 h.
export function lockHeld(dataDir: string, now: Date): boolean {
  const file = lockFile(dataDir);
  if (!existsSync(file)) return false;
  const d = read(file);
  return d !== null && alive(d.pid) && now.getTime() - Date.parse(d.started) < LOCK_MAX_AGE_MS;
}

function create(file: string, data: LockData): boolean {
  let fd: number;
  try {
    fd = openSync(file, 'wx');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  writeSync(fd, JSON.stringify(data));
  closeSync(fd);
  return true;
}

// Moves a stale lock away. Another run may have replaced it meanwhile: then it is put back.
function takeOver(file: string, stale: string): void {
  const aside = `${file}.${process.pid}.${Date.now()}.stale`;
  try {
    renameSync(file, aside);
  } catch {
    return;
  }
  if (readFileSync(aside, 'utf8') === stale) rmSync(aside, { force: true });
  else if (!existsSync(file)) renameSync(aside, file);
  else rmSync(aside, { force: true });
}

// null = another run holds the lock.
export function acquireLock(dataDir: string, now: Date): Lock | null {
  mkdirSync(dataDir, { recursive: true });
  const file = lockFile(dataDir);
  const mine: LockData = { pid: process.pid, started: now.toISOString() };
  for (let i = 0; i < 2; i++) {
    if (create(file, mine)) {
      const text = JSON.stringify(mine);
      return {
        release: () => {
          try {
            if (readFileSync(file, 'utf8') === text) rmSync(file, { force: true });
          } catch {
            // already gone
          }
        },
      };
    }
    if (lockHeld(dataDir, now)) return null;
    let stale = '';
    try {
      stale = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    takeOver(file, stale);
  }
  return null;
}
