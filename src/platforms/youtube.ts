// YouTube adapter (DESIGN §9, §9.1, §15): resumable videos.insert, thumbnails.set, recovery from the session URI.
//
// start   = create the upload session (saved before any byte), then send every byte except the final chunk.
// poll    = make sure the server holds every byte except the final chunk (after a crash: resume from its offset).
// publish = send the final chunk (only this can create the video), then thumbnails.set.
// recover = ask the session: 200/201 → published · 308 → resume · 404/410 → look in the uploads playlist.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { GoogleApi, GoogleError, latestUploads, networkError, toGoogleError, YT_AUTH_TEXT, type GoogleApiOptions } from './google.ts';
import type { Config, Job, PlatformAdapter, PollResult, Published, RecoverResult } from './platform.ts';
import { COST, type QuotaLedger } from './ytQuota.ts';

// Every chunk but the last is a multiple of 256 KiB (Google's rule).
export const QUANTUM = 256 * 1024;
export const DEFAULT_CHUNK = 32 * QUANTUM;
const MAX_TRIES = 5;
const MATCH_SLACK_MS = 2 * 60_000;
// A video may show in the uploads playlist a little late; until then a gone session is asked again.
const LOOKUP_GRACE_MS = 15 * 60_000;

export interface VideoMeta {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: string;
  madeForKids: boolean;
}

export function videoMeta(config: Config): VideoMeta {
  return {
    title: String(config.title ?? ''),
    description: String(config.description ?? ''),
    tags: Array.isArray(config.tags) ? config.tags.map(String) : [],
    categoryId: String(config.category ?? 22),
    privacyStatus: String(config.privacy ?? 'public'),
    madeForKids: config.made_for_kids === true,
  };
}

export const videoUrl = (id: string): string => `https://youtu.be/${id}`;

// Start of the final chunk: the largest multiple of the chunk size below the size.
// So every chunk but the final one has the same size, as Google's guide asks.
export const finalStart = (size: number, chunk: number): number => Math.floor((size - 1) / chunk) * chunk;

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };
const IMAGE_MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

type Status = { kind: 'done'; video: { id?: string } } | { kind: 'offset'; offset: number } | { kind: 'gone'; status: number };

export interface YouTubeOptions {
  api: GoogleApiOptions;
  channelId: string;
  uploadsPlaylist: string;
  ledger: QuotaLedger;
  // Local time zone for the quota reset text.
  tz: string;
  invalidSince?: string | null;
  chunkBytes?: number;
  now?: () => Date;
}

export class YouTubeAdapter implements PlatformAdapter {
  readonly api: GoogleApi;
  private o: YouTubeOptions;
  private chunk: number;
  // Sessions whose bytes up to the final chunk were sent by this process.
  private ready = new Set<string>();

  constructor(o: YouTubeOptions) {
    this.o = o;
    this.api = new GoogleApi(o.api);
    const c = o.chunkBytes ?? DEFAULT_CHUNK;
    if (c < QUANTUM || c % QUANTUM !== 0) throw new Error('chunk size must be a multiple of 256 KiB');
    this.chunk = c;
  }

  blocked(): string | null {
    return this.o.invalidSince ? YT_AUTH_TEXT : null;
  }

  limitText(): string {
    return this.o.ledger.reachedText(this.o.tz);
  }

  private now(): number {
    return (this.o.now ?? (() => new Date()))().getTime();
  }

  private checkAccount(account: string): void {
    if (account !== this.o.channelId) {
      throw new Error('profile.yaml youtube.channel differs from the connected channel; Connect again in Accounts');
    }
  }

  private file(job: Job): { path: string; size: number } {
    const upload = job.config.items[0]?.upload;
    if (!upload || job.config.items.length !== 1) throw new Error('YouTube takes one video per group');
    const path = join(job.dir, upload);
    if (!existsSync(path)) throw new Error(`file missing: ${upload}`);
    const size = statSync(path).size;
    if (size === 0) throw new Error(`file is empty: ${upload}`);
    return { path, size };
  }

  private sessionOk(uri: string): void {
    if (new URL(uri).origin !== new URL(this.api.urls.upload).origin) throw new Error('YouTube gave an upload address on another host');
  }

  // Creates the upload session. No video exists until its final byte arrives.
  async createSession(size: number, mime: string, meta: VideoMeta): Promise<string> {
    const body = JSON.stringify({
      snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId: meta.categoryId },
      status: { privacyStatus: meta.privacyStatus, selfDeclaredMadeForKids: meta.madeForKids },
    });
    this.o.ledger.add('uploads', COST.insert);
    const url = `${this.api.urls.upload}/videos?uploadType=resumable&part=snippet,status`;
    let a;
    try {
      a = await this.api.raw('POST', url, {
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(size),
          'X-Upload-Content-Type': mime,
        },
        body,
      });
    } catch (e) {
      throw networkError(e);
    }
    if (a.status !== 200 && a.status !== 201) {
      if ((a.json as { error?: { errors?: { reason?: string }[] } } | null)?.error?.errors?.[0]?.reason === 'quotaExceeded') this.o.ledger.fill('uploads');
      this.api.fail(a.status, a.json);
    }
    const uri = a.headers.get('location');
    if (!uri) throw new Error('YouTube gave no upload address');
    this.sessionOk(uri);
    return uri;
  }

  // PUT with Content-Range bytes */size: what the server holds.
  async status(uri: string, size: number): Promise<Status> {
    this.sessionOk(uri);
    const a = await this.api.raw('PUT', uri, { headers: { 'Content-Range': `bytes */${size}` }, body: new Uint8Array(0) });
    return this.read(a.status, a.headers, a.json);
  }

  private read(status: number, headers: Headers, json: unknown): Status {
    if (status === 200 || status === 201) return { kind: 'done', video: (json ?? {}) as { id?: string } };
    if (status === 308) {
      const m = /^bytes=0-(\d+)$/.exec(headers.get('range') ?? '');
      return { kind: 'offset', offset: m ? Number(m[1]) + 1 : 0 };
    }
    if (status === 404 || status === 410) return { kind: 'gone', status };
    return this.api.fail(status, json);
  }

  // Sends bytes from the server's offset up to `until` (exclusive). Only `until` = size can finish the video.
  // Network and 5xx errors: ask the offset again and go on, at most MAX_TRIES times.
  async sendUntil(uri: string, path: string, size: number, until: number, first?: Status, touch?: () => void): Promise<Status> {
    let st: Status = first ?? (await this.status(uri, size));
    let tries = 0;
    const fh = await open(path, 'r');
    try {
      while (st.kind === 'offset' && st.offset < until) {
        const from = st.offset;
        const len = Math.min(this.chunk, until - from);
        const buf = Buffer.alloc(len);
        const { bytesRead } = await fh.read(buf, 0, len, from);
        if (bytesRead !== len) throw new Error('the video file changed during the upload');
        let a;
        try {
          a = await this.api.raw('PUT', uri, { headers: { 'Content-Range': `bytes ${from}-${from + len - 1}/${size}` }, body: buf });
          if (a.status >= 500) throw toGoogleError(a.status, a.json);
        } catch (e) {
          if (!(e instanceof GoogleError) || !e.retryable || ++tries >= MAX_TRIES) throw e;
          await this.api.sleep(1000 * 2 ** tries);
          st = await this.status(uri, size);
          continue;
        }
        st = this.read(a.status, a.headers, a.json);
        touch?.();
      }
    } finally {
      await fh.close();
    }
    return st;
  }

  private async prefix(uri: string, path: string, size: number, first?: Status, touch?: () => void): Promise<Status> {
    const st = await this.sendUntil(uri, path, size, finalStart(size, this.chunk), first, touch);
    if (st.kind === 'offset') this.ready.add(uri);
    return st;
  }

  async start(job: Job, saveContainer: (id: string) => void): Promise<string> {
    this.checkAccount(job.account);
    const { path, size } = this.file(job);
    if (!this.o.ledger.canUpload(Boolean(job.config.thumbnail))) {
      throw new GoogleError(this.limitText(), 403, 'quotaExceeded', { hold: 'rate' });
    }
    const uri = await this.createSession(size, MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', videoMeta(job.config));
    saveContainer(uri);
    const st = await this.prefix(uri, path, size, { kind: 'offset', offset: 0 }, () => saveContainer(uri));
    if (st.kind === 'gone') throw new Error('YouTube upload session ended during the upload');
    return uri;
  }

  async poll(job: Job): Promise<PollResult> {
    const uri = job.containerId;
    if (!uri) return { error: 'no YouTube upload session' };
    if (this.ready.has(uri)) return 'ready';
    const { path, size } = this.file(job);
    const st = await this.prefix(uri, path, size);
    // publish_sent_at is not set yet, so the final chunk was never sent: no video can exist.
    if (st.kind === 'gone') return { error: 'YouTube upload session expired; the upload starts again' };
    return 'ready';
  }

  // The final chunk. Asks the offset first: a session that already finished is read, never sent again.
  async publish(job: Job): Promise<Published> {
    const uri = job.containerId ?? '';
    const { path, size } = this.file(job);
    let st = await this.status(uri, size);
    if (st.kind === 'offset') st = await this.sendUntil(uri, path, size, size, st);
    if (st.kind === 'gone') throw new Error('YouTube upload session gone before the upload finished');
    if (st.kind === 'offset') throw new Error('YouTube did not take the final bytes');
    return this.finish(job, st.video);
  }

  private async finish(job: Job, video: { id?: string }): Promise<Published> {
    if (!video.id) throw new Error('YouTube: upload finished but the answer has no video ID');
    return { remoteId: video.id, url: videoUrl(video.id), warning: await this.thumbnail(job, video.id) };
  }

  // A thumbnail failure never fails the post: the video is live. Returns a warning text or null.
  async thumbnail(job: Job, videoId: string): Promise<string | null> {
    const name = job.config.thumbnail;
    if (typeof name !== 'string' || name === '') return null;
    try {
      const file = join(job.dir, name);
      if (!existsSync(file)) throw new Error(`file missing: ${name}`);
      if (!this.o.ledger.canSpend(COST.thumbnail)) throw new Error(this.limitText());
      this.o.ledger.add('units', COST.thumbnail);
      const q = new URLSearchParams({ videoId, uploadType: 'media' });
      await this.api.call('POST', `${this.api.urls.upload}/thumbnails/set?${q.toString()}`, {
        headers: { 'Content-Type': IMAGE_MIME[extname(name).toLowerCase()] ?? 'application/octet-stream' },
        body: readFileSync(file),
      });
      return null;
    } catch (e) {
      return `YouTube thumbnail not set: ${(e as Error).message}`;
    }
  }

  private async lookup(job: Job, sentAt: string): Promise<Published | null> {
    this.o.ledger.add('units', COST.list);
    const from = Date.parse(sentAt) - MATCH_SLACK_MS;
    const title = String(job.config.title ?? '');
    const hit = (await latestUploads(this.api, this.o.uploadsPlaylist))
      .filter((v) => v.title === title && Date.parse(v.publishedAt) >= from)
      .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))[0];
    if (!hit) return null;
    return { remoteId: hit.videoId, url: videoUrl(hit.videoId), warning: await this.thumbnail(job, hit.videoId) };
  }

  async recover(job: Job): Promise<RecoverResult> {
    const uri = job.containerId;
    if (!uri) return { kind: 'restart', reason: 'no YouTube upload session' };
    this.checkAccount(job.account);
    const { size } = this.file(job);
    const st = await this.status(uri, size);
    if (st.kind === 'done') return { kind: 'published', ...(await this.finish(job, st.video)) };
    if (st.kind === 'offset') return { kind: 'resume', noPostYet: true };
    // Gone. Without publish_sent_at the final chunk was never sent: no video exists.
    if (!job.publishSentAt) return { kind: 'restart', reason: 'YouTube upload session expired' };
    const found = await this.lookup(job, job.publishSentAt);
    if (found) return { kind: 'published', ...found };
    if (this.now() - Date.parse(job.publishSentAt) < LOOKUP_GRACE_MS) {
      throw new Error('YouTube upload session gone and the video is not in the uploads list yet');
    }
    return { kind: 'restart', reason: 'YouTube upload session gone; no video with this title on the channel' };
  }

  async quotaLeft(account: string): Promise<number> {
    this.checkAccount(account);
    return this.o.ledger.uploadsLeft();
  }

  // Accounts page "Test upload" (a connection test): one private video in one call, no queue row.
  async uploadFile(path: string, meta: VideoMeta): Promise<Published> {
    const size = statSync(path).size;
    if (!this.o.ledger.canUpload(false)) throw new GoogleError(this.limitText(), 403, 'quotaExceeded', { hold: 'rate' });
    const uri = await this.createSession(size, MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', meta);
    const st = await this.sendUntil(uri, path, size, size);
    if (st.kind !== 'done' || !st.video.id) throw new Error('YouTube did not finish the test upload');
    return { remoteId: st.video.id, url: videoUrl(st.video.id) };
  }
}
