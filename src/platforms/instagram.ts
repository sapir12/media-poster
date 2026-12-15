// Instagram adapter (DESIGN §9, §9.1, §15): containers from one-time /pub URLs, poll, publish once, recover.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Exposer, PublicFiles } from '../pub/expose.ts';
import { Graph, INVALID_TEXT, type GraphOptions, type Params } from './graph.ts';
import { childParams, findPost, isImage, parentParams, singleParams, type IgMedia } from './igMedia.ts';
import type { Job, PlatformAdapter, PollResult, RecoverResult } from './platform.ts';

type StatusCode = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

// Carousel children are saved as "children:<id>,<id>" until the parent exists; recovery then restarts.
const CHILDREN = 'children:';
const DAY_MS = 24 * 3_600_000;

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

  private async containers(job: Job, urls: string[], save: (id: string) => void): Promise<string> {
    const { config } = job;
    const uploads = config.items.map((it) => it.upload);
    if (config.type !== 'carousel') {
      const id = await this.create(singleParams(config, uploads[0], urls[0]));
      save(id);
      return id;
    }
    const children: string[] = [];
    for (const [i, upload] of uploads.entries()) {
      children.push(await this.create(childParams(upload, urls[i])));
      save(CHILDREN + children.join(','));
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
    const pub = await this.o.exposer.expose(files);
    try {
      const id = await this.containers(job, pub.urls, saveContainer);
      this.exposed.set(id, pub);
      return id;
    } catch (e) {
      await pub.release();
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
