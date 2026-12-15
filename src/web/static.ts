import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import type { ServerResponse } from 'node:http';
import { sendFile } from './http.ts';

export const CLIENT_DIR = fileURLToPath(new URL('./client/', import.meta.url));
export const SHARED_DIR = fileURLToPath(new URL('../shared/', import.meta.url));

const MIME: Record<string, string> = {
  '.ts': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const cache = new Map<string, { mtime: number; code: string }>();

function compile(file: string): string {
  const mtime = statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.code;
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8'));
  cache.set(file, { mtime, code });
  return code;
}

function serveFrom(prefix: string, dir: string, path: string, res: ServerResponse): boolean {
  if (!path.startsWith(prefix)) return false;
  let rel: string;
  try {
    rel = decodeURIComponent(path.slice(prefix.length));
  } catch {
    return false;
  }
  const file = normalize(join(dir, rel));
  if (!file.startsWith(normalize(dir))) return false;
  const ext = extname(file);
  if (!MIME[ext] || !existsSync(file) || !statSync(file).isFile()) return false;
  sendFile(res, MIME[ext], ext === '.ts' ? compile(file) : readFileSync(file));
  return true;
}

// Serves /app/<file> from src/web/client/ and /shared/<file> from src/shared/ (code used by both sides).
// TypeScript is sent as JavaScript with the types removed.
export function serveClient(path: string, res: ServerResponse): boolean {
  return serveFrom('/app/', CLIENT_DIR, path, res) || serveFrom('/shared/', SHARED_DIR, path, res);
}
