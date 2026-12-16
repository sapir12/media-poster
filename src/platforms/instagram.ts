// Instagram adapter (DESIGN §9, §9.1, §15): containers from one-time /pub URLs (images; videos with Instagram
// login tokens) or by resumable upload (videos with Unified login tokens), poll, publish once, recover.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Exposer, PublicFiles } from '../pub/expose.ts';
import { Graph, INVALID_TEXT, type GraphOptions, type Params } from './graph.ts';
import { childParams, findPost, isImage, parentParams, singleParams, type IgMedia } from './igMedia.ts';
import type { Config, Job, PlatformAdapter, PollResult, RecoverResult } from './platform.ts';
import { rupload, RuploadError } from './rupload.ts';

type StatusCode = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

// Carousel children are saved as "children:<id>,<id>" until the parent exists; recovery then restarts.
const CHILDREN = 'children:';
const DAY_MS = 24 * 3_600_000;
const UPLOAD_TRIES = 3;

interface UploadState {
  // uploading_phase of the container's video_status; null = not given.
  bytes: number | null;
  complete: boolean;
}

export interface InstagramOptions {
  graph: GraphOptions;
  userId: string;
  exposer: Exposer;
  sleep?: (ms: number) => Promise<void>;
  // Carousel children must be FINISHED before the parent is made.
  childPollMs?: number;
  childWaitMs?: number;
  now?: () => Date;
  // Set when the saved token is marked invalid: the queue is skipped.
  invalidSince?: string | null;
  // true (Unified login tokens, graph.facebook.com): videos go by resumable upload to rupload, not by the tunnel.
  resumable?: boolean;
  // rupload.facebook.com (tests: a local fake).
  ruploadBase?: string;
}

export class InstagramAdapter implements PlatformAdapter {
  private graph: Graph;
  private o: InstagramOptions;
  private exposed = new Map<string, PublicFiles>();

  constructor(o: InstagramOptions) {
    this.o = o;
    this.graph = new Graph(o.graph);
  }

  blocked(): string | null {
    return this.o.invalidSince ? INVALID_TEXT : null;
  }

  // Videos by resumable upload (Unified login); images always by a public URL.
  private byUpload(upload: string): boolean {
    return this.o.resumable === true && !isImage(upload);
  }

  needsTunnel(config: Config): boolean {
    return config.items.some((it) => !this.byUpload(it.upload));
  }

  private sleep(ms: number): Promise<void> {
    return (this.o.sleep ?? ((t) => new Promise((r) => setTimeout(r, t))))(ms);
  }

  private checkAccount(account: string): void {
    if (account !== this.o.userId) {
      throw new Error('profile.yaml instagram.account differs from the account of the saved token; paste the token again in Accounts');
    }
  }

  private async status(id: string): Promise<{ code: StatusCode; text: string }> {
    const r = await this.graph.get<{ status_code?: StatusCode; status?: string }>(id, { fields: 'status_code,status' });
    return { code: r.status_code ?? 'IN_PROGRESS', text: r.status ?? '' };
  }

  private async create(params: Params): Promise<string> {
    return (await this.graph.post<{ id: string }>(`${this.o.userId}/media`, params)).id;
  }

  private async waitFinished(id: string): Promise<void> {
    const until = Date.now() + (this.o.childWaitMs ?? 5 * 60_000);
    for (;;) {
      const s = await this.status(id);
      if (s.code === 'FINISHED') return;
      if (s.code !== 'IN_PROGRESS') throw new Error(`Instagram carousel item ${s.code}: ${s.text}`);
      if (Date.now() >= until) throw new Error('Instagram carousel item still processing; the next attempt starts again');
      await this.sleep(this.o.childPollMs ?? 10_000);
    }
  }

  private async uploadState(id: string): Promise<UploadState> {
    type Phase = { status?: string; bytes_transferred?: number | string };
    const r = await this.graph.get<{ video_status?: { uploading_phase?: Phase } }>(id, { fields: 'video_status' });
    const phase = r.video_status?.uploading_phase;
    const n = Number(phase?.bytes_transferred);
    return { bytes: phase && Number.isFinite(n) ? n : null, complete: phase?.status === 'complete' };
  }

  // Sends the bytes Meta does not hold yet. A network error or 5xx: read bytes_transferred, go on from there
  // (max 3 tries). Unknown offset → the error stands.
  private async sendBytes(id: string, file: string, from: number): Promise<void> {
    const size = statSync(file).size;
    let offset = from;
    for (let i = 1; ; i++) {
      if (offset >= size) return;
      try {
        await rupload({ base: this.o.ruploadBase, token: this.o.graph.token, containerId: id, file, offset, size });
        return;
      } catch (e) {
        if (!(e instanceof RuploadError) || !e.retryable || i >= UPLOAD_TRIES) throw e;
        const st = await this.uploadState(id);
        if (st.complete) return;
        if (st.bytes === null) throw e;
        offset = st.bytes;
      }
    }
  }

  // url null = resumable upload of `file` once the container exists.
  private async item(params: Params, file: string | null, save: (id: string) => void): Promise<string> {
    const id = await this.create(params);
    save(id);
    if (file) await this.sendBytes(id, file, 0);
    return id;
  }

  private async containers(job: Job, files: string[], urls: (string | null)[], save: (id: string) => void): Promise<string> {
    const { config } = job;
    const uploads = config.items.map((it) => it.upload);
    const fileOf = (i: number): string | null => (urls[i] === null ? files[i] : null);
    if (config.type !== 'carousel') return this.item(singleParams(config, uploads[0], urls[0]), fileOf(0), save);
    const children: string[] = [];
    for (const [i, upload] of uploads.entries()) {
      // Saved before the bytes go, so a crash leaves "children:…" and recovery restarts.
      await this.item(childParams(upload, urls[i]), fileOf(i), (c) => {
        children.push(c);
        save(CHILDREN + children.join(','));
      });
    }
    for (const c of children) await this.waitFinished(c);
    const id = await this.create(parentParams(config, children));
    save(id);
    return id;
  }

  async start(job: Job, saveContainer: (id: string) => void): Promise<string> {
    this.checkAccount(job.account);
    const files = job.config.items.map((it) => {
      if (!existsSync(join(job.dir, it.upload))) throw new Error(`file missing: ${it.upload}`);
      if (job.config.type === 'image' && !isImage(it.upload)) throw new Error(`Instagram takes JPEG images only: ${it.upload}`);
      return join(job.dir, it.upload);
    });
    const viaUrl = job.config.items.map((it) => !this.byUpload(it.upload));
    const pub = viaUrl.some(Boolean) ? await this.o.exposer.expose(files.filter((_, i) => viaUrl[i])) : null;
    let k = 0;
    const urls = viaUrl.map((v) => (v ? pub!.urls[k++] : null));
    try {
      const id = await this.containers(job, files, urls, saveContainer);
      if (pub) this.exposed.set(id, pub);
      return id;
    } catch (e) {
      await pub?.release();
      throw e;
    }
  }

  private async release(id: string | null): Promise<void> {
    if (!id) return;
    await this.exposed.get(id)?.release();
    this.exposed.delete(id);
  }

  async poll(job: Job): Promise<PollResult> {
    const id = job.containerId;
    if (!id || id.startsWith(CHILDREN)) return { error: 'no Instagram container' };
    const s = await this.status(id);
    if (s.code === 'IN_PROGRESS') return 'processing';
    await this.release(id);
    if (s.code === 'ERROR' || s.code === 'EXPIRED') return { error: `Instagram container ${s.code}: ${s.text || 'no details'}` };
    return 'ready';
  }

  private async permalink(mediaId: string): Promise<string> {
    return (await this.graph.get<{ permalink?: string }>(mediaId, { fields: 'permalink' })).permalink ?? '';
  }

  // A container already PUBLISHED is looked up, never sent again.
  async publish(job: Job): Promise<{ remoteId: string; url: string }> {
    const id = job.containerId ?? '';
    await this.release(id);
    if ((await this.status(id)).code === 'PUBLISHED') {
      const found = await this.find(job);
      if (!found) throw new Error('Instagram container is published but the post was not found yet');
      return found;
    }
    const r = await this.graph.post<{ id: string }>(`${this.o.userId}/media_publish`, { creation_id: id });
    return { remoteId: r.id, url: await this.permalink(r.id) };
  }

  private async find(job: Job): Promise<{ remoteId: string; url: string } | null> {
    const edge = job.config.type === 'story' ? 'stories' : 'media';
    const fields = 'id,caption,timestamp,permalink';
    const r = await this.graph.get<{ data?: IgMedia[] }>(`${this.o.userId}/${edge}`, { fields, limit: '25' });
    const now = (this.o.now ?? (() => new Date()))();
    const sentAt = job.publishSentAt ?? new Date(now.getTime() - DAY_MS).toISOString();
    const hit = findPost(r.data ?? [], job.config, sentAt);
    if (!hit) return null;
    return { remoteId: hit.id, url: hit.permalink ?? (await this.permalink(hit.id)) };
  }

  async recover(job: Job): Promise<RecoverResult> {
    const id = job.containerId;
    if (!id) return { kind: 'restart', reason: 'no Instagram container' };
    if (id.startsWith(CHILDREN)) return { kind: 'restart', reason: 'carousel stopped before its parent container was made' };
    this.checkAccount(job.account);
    const s = await this.status(id);
    if (s.code === 'PUBLISHED') {
      const found = await this.find(job);
      if (!found) throw new Error('Instagram container is published but the post was not found yet');
      return { kind: 'published', ...found };
    }
    if (s.code === 'ERROR' || s.code === 'EXPIRED') return { kind: 'restart', reason: `Instagram container ${s.code}: ${s.text || 'no details'}` };
    if (s.code === 'IN_PROGRESS' && job.config.type !== 'carousel' && this.byUpload(job.config.items[0].upload)) {
      return this.finishUpload(job, id);
    }
    return { kind: 'resume' };
  }

  // A resumable container whose upload may have stopped: video_status gives the bytes Meta holds; the rest is
  // sent to the same container (never published, so no second post). Not given → restart with a new container.
  private async finishUpload(job: Job, id: string): Promise<RecoverResult> {
    const file = join(job.dir, job.config.items[0].upload);
    if (!existsSync(file)) return { kind: 'restart', reason: `file missing: ${job.config.items[0].upload}` };
    const st = await this.uploadState(id);
    if (st.complete) return { kind: 'resume' };
    if (st.bytes === null) return { kind: 'restart', reason: 'Instagram upload state unknown' };
    await this.sendBytes(id, file, st.bytes);
    return { kind: 'resume' };
  }

  async quotaLeft(account: string): Promise<number> {
    this.checkAccount(account);
    const r = await this.graph.get<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(
      `${this.o.userId}/content_publishing_limit`, { fields: 'quota_usage,config' });
    const row = r.data?.[0];
    if (!row || typeof row.quota_usage !== 'number') throw new Error('Instagram: content_publishing_limit gave no quota_usage');
    return (row.config?.quota_total ?? 50) - row.quota_usage;
  }
}
