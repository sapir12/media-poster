// /pub: one-time public URLs for Instagram to fetch media (DESIGN §9.2). Own port, 127.0.0.1 only.
// Only registered entries are served; a URL path is compared as a whole string, never mapped to a file path.
import { randomBytes } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname } from 'node:path';

export const PUB_TTL_MS = 2 * 3_600_000;
export const HEALTH_PATH = '/pub/health';

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
};

export interface PubEntry {
  token: string;
  path: string;
  file: string;
  expiresAt: number;
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export const safeName = (file: string): string => basename(file).replace(/[^A-Za-z0-9._-]/g, '_');

// One range "bytes=a-b", "bytes=a-" or "bytes=-n". null = serve the whole file; 'bad' = 416.
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return header.includes(',') ? null : 'bad';
  const [a, b] = [m[1], m[2]];
  if (a === '' && b === '') return 'bad';
  if (a === '') {
    const n = Number(b);
    if (n === 0 || size === 0) return 'bad';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

export class PubServer {
  private server: Server;
  private entries = new Map<string, PubEntry>();
  private timers = new Map<string, NodeJS.Timeout>();
  private now: () => number;
  private ttlMs: number;
  // Called when the last entry is removed or expires.
  onEmpty: () => void = () => undefined;

  constructor(opts: { now?: () => number; ttlMs?: number } = {}) {
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? PUB_TTL_MS;
    this.server = createServer((req, res) => this.handle(req, res));
  }

  listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve((this.server.address() as AddressInfo).port);
      });
    });
  }

  address(): AddressInfo | null {
    return this.server.address() as AddressInfo | null;
  }

  close(): Promise<void> {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.entries.clear();
    return new Promise((resolve) => {
      if (!this.server.listening) return resolve();
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  get size(): number {
    return this.entries.size;
  }

  add(file: string): PubEntry {
    const token = randomBytes(32).toString('hex');
    const entry = { token, path: `/pub/${token}/${safeName(file)}`, file, expiresAt: this.now() + this.ttlMs };
    this.entries.set(token, entry);
    const timer = setTimeout(() => this.remove(token), this.ttlMs);
    timer.unref();
    this.timers.set(token, timer);
    return entry;
  }

  remove(token: string): void {
    clearTimeout(this.timers.get(token));
    this.timers.delete(token);
    if (this.entries.delete(token) && this.entries.size === 0) this.onEmpty();
  }

  private find(path: string): PubEntry | null {
    const m = /^\/pub\/([0-9a-f]{64})\/[^/]+$/.exec(path);
    const entry = m ? this.entries.get(m[1]) : undefined;
    if (!entry || entry.path !== path) return null;
    if (entry.expiresAt <= this.now()) {
      this.remove(entry.token);
      return null;
    }
    return entry;
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const end = (status: number, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...HEADERS, 'Content-Length': '0', ...extra });
      res.end();
    };
    const path = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, { Allow: 'GET, HEAD' });
    if (path === HEALTH_PATH) return end(204);
    const entry = this.find(path);
    if (!entry) return end(404);
    let size: number;
    try {
      size = statSync(entry.file).size;
    } catch {
      return end(404);
    }
    const range = parseRange(req.headers.range, size);
    if (range === 'bad') return end(416, { 'Content-Range': `bytes */${size}` });
    const type = TYPES[extname(entry.file).toLowerCase()] ?? 'application/octet-stream';
    const { start, end: last } = range ?? { start: 0, end: size - 1 };
    const length = size === 0 ? 0 : last - start + 1;
    const headers: Record<string, string> = {
      ...HEADERS, 'Content-Type': type, 'Content-Length': String(length), 'Accept-Ranges': 'bytes',
    };
    if (range) headers['Content-Range'] = `bytes ${start}-${last}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD' || length === 0) return void res.end();
    const stream = createReadStream(entry.file, { start, end: last });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}
