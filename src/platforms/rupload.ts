// Resumable video upload to an Instagram container (DESIGN §9 step 6, §18): Unified login tokens only.
// POST https://rupload.facebook.com/ig-api-upload/<version>/<container-id>, headers Authorization: OAuth <token>,
// offset (first byte sent), file_size (whole file); body = the bytes from offset on, streamed from disk.
import { createReadStream } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { redact } from '../config/redact.ts';
import { GRAPH_VERSION } from './graph.ts';

export const RUPLOAD_BASE = 'https://rupload.facebook.com';
const TIMEOUT_MS = 10 * 60_000;

export class RuploadError extends Error {
  // Network error or 5xx: the bytes Meta holds can be read from the container and the upload continued.
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(redact(message));
    this.retryable = retryable;
  }
}

export interface RuploadOptions {
  base?: string;
  token: string;
  containerId: string;
  file: string;
  offset: number;
  size: number;
}

export const ruploadUrl = (base: string, containerId: string): string =>
  `${base.replace(/\/$/, '')}/ig-api-upload/${GRAPH_VERSION}/${containerId}`;

export function rupload(o: RuploadOptions): Promise<void> {
  const url = new URL(ruploadUrl(o.base ?? RUPLOAD_BASE, o.containerId));
  const send = url.protocol === 'http:' ? httpRequest : httpsRequest;
  return new Promise((resolve, reject) => {
    const req = send(url, {
      method: 'POST',
      timeout: TIMEOUT_MS,
      headers: {
        Authorization: `OAuth ${o.token}`,
        offset: String(o.offset),
        file_size: String(o.size),
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(o.size - o.offset),
      },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { body += c; });
      res.on('error', (e) => reject(new RuploadError(`Instagram upload: network error (${e.message})`, true)));
      res.on('end', () => {
        const json = (() => {
          try {
            return JSON.parse(body) as { success?: boolean; debug_info?: { message?: string; retriable?: boolean } };
          } catch {
            return null;
          }
        })();
        if (res.statusCode === 200 && json?.success === true) return resolve();
        const status = res.statusCode ?? 0;
        const text = json?.debug_info?.message ?? `HTTP ${status}`;
        reject(new RuploadError(`Instagram upload failed: ${text}`, status >= 500 || json?.debug_info?.retriable === true));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e: NodeJS.ErrnoException) => reject(new RuploadError(`Instagram upload: network error (${e.code ?? e.message})`, true)));
    const body = createReadStream(o.file, { start: o.offset });
    body.on('error', (e) => req.destroy(e));
    body.pipe(req);
  });
}
