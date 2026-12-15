import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Platform } from '../store/store.ts';
import { Abort, type Job, type PlatformAdapter, type PollResult, type RecoverResult } from './platform.ts';

type Status = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR';

interface Container {
  profile: string;
  group: string;
  platform: Platform;
  status: Status;
  polls: number;
  remoteId: string | null;
}

interface FakeState {
  next: number;
  containers: Record<string, Container>;
  // Real publishes per "profile/group/platform".
  publishes: Record<string, number>;
  // publish() calls per container ID.
  calls: Record<string, number>;
}

// publishLost: the post goes live, then the call throws (the answer is lost).
export type FakeCall = 'start' | 'poll' | 'publish' | 'publishLost' | 'recover' | 'quota';
// start: before a container exists · afterStart: container saved · poll: while processing · afterPublish: live, not recorded.
export type CrashPoint = 'start' | 'afterStart' | 'poll' | 'afterPublish';

export interface FakeOptions {
  // State on disk, shared by separate processes (e.g. `serve` and `publish`).
  file?: string;
  // Polls that answer "processing" before "ready".
  pollsUntilReady?: number;
  // Posts allowed in total.
  quota?: number;
  // The next N calls of a kind throw an error.
  fail?: Partial<Record<FakeCall, number>>;
  // The next N polls report a processing error.
  pollErrors?: number;
  // The next N passes through a point throw Abort.
  crash?: Partial<Record<CrashPoint, number>>;
}

const empty = (): FakeState => ({ next: 1, containers: {}, publishes: {}, calls: {} });
const keyOf = (profile: string, group: string, platform: Platform): string => `${profile}/${group}/${platform}`;

export class FakePlatform implements PlatformAdapter {
  options: FakeOptions;
  private memory: FakeState = empty();

  constructor(options: FakeOptions = {}) {
    this.options = options;
  }

  private load(): FakeState {
    const f = this.options.file;
    if (!f) return this.memory;
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as FakeState) : empty();
  }

  private save(s: FakeState): void {
    const f = this.options.file;
    if (!f) return;
    writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 2));
    renameSync(`${f}.tmp`, f);
  }

  private take(map: Partial<Record<string, number>> | undefined, key: string): boolean {
    if (!map || !map[key]) return false;
    map[key]--;
    return true;
  }

  private failIf(call: FakeCall): void {
    if (this.take(this.options.fail, call)) throw new Error(`fake ${call} error`);
  }

  private crashIf(point: CrashPoint): void {
    if (this.take(this.options.crash, point)) throw new Abort(`fake crash at ${point}`);
  }

  published(profile: string, group: string, platform: Platform): number {
    return this.load().publishes[keyOf(profile, group, platform)] ?? 0;
  }

  // The most publish() calls any one container got.
  maxCallsPerContainer(): number {
    return Math.max(0, ...Object.values(this.load().calls));
  }

  async start(job: Job, saveContainer: (id: string) => void): Promise<string> {
    for (const it of job.config.items) {
      if (!existsSync(join(job.dir, it.upload))) throw new Error(`fake: file missing: ${it.upload}`);
    }
    this.failIf('start');
    this.crashIf('start');
    const s = this.load();
    const id = `c${s.next++}`;
    s.containers[id] = { profile: job.profile, group: job.groupId, platform: job.platform, status: 'IN_PROGRESS', polls: 0, remoteId: null };
    this.save(s);
    saveContainer(id);
    this.crashIf('afterStart');
    return id;
  }

  async poll(job: Job): Promise<PollResult> {
    this.failIf('poll');
    this.crashIf('poll');
    const s = this.load();
    const c = job.containerId ? s.containers[job.containerId] : undefined;
    if (!c) return { error: 'fake: container not found' };
    if (this.options.pollErrors) {
      this.options.pollErrors--;
      c.status = 'ERROR';
    } else if (c.status === 'IN_PROGRESS' && ++c.polls > (this.options.pollsUntilReady ?? 0)) {
      c.status = 'FINISHED';
    }
    this.save(s);
    if (c.status === 'ERROR') return { error: 'fake: processing error' };
    return c.status === 'IN_PROGRESS' ? 'processing' : 'ready';
  }

  async publish(job: Job): Promise<{ remoteId: string; url: string }> {
    const s = this.load();
    const id = job.containerId ?? '';
    s.calls[id] = (s.calls[id] ?? 0) + 1;
    this.save(s);
    const c = s.containers[id];
    if (!c || c.status !== 'FINISHED') throw new Error(`fake: container ${c ? c.status : 'not found'}`);
    this.failIf('publish');
    c.status = 'PUBLISHED';
    c.remoteId = `m${s.next++}`;
    const key = keyOf(c.profile, c.group, c.platform);
    s.publishes[key] = (s.publishes[key] ?? 0) + 1;
    this.save(s);
    this.crashIf('afterPublish');
    this.failIf('publishLost');
    return { remoteId: c.remoteId, url: `https://fake.invalid/${c.platform}/${c.remoteId}` };
  }

  async recover(job: Job): Promise<RecoverResult> {
    this.failIf('recover');
    const c = job.containerId ? this.load().containers[job.containerId] : undefined;
    if (!c) return { kind: 'restart', reason: 'fake: container not found' };
    if (c.status === 'PUBLISHED' && c.remoteId) {
      return { kind: 'published', remoteId: c.remoteId, url: `https://fake.invalid/${c.platform}/${c.remoteId}` };
    }
    if (c.status === 'ERROR') return { kind: 'restart', reason: 'fake: container error' };
    return { kind: 'resume' };
  }

  async quotaLeft(): Promise<number> {
    this.failIf('quota');
    const used = Object.values(this.load().publishes).reduce((a, b) => a + b, 0);
    return (this.options.quota ?? 50) - used;
  }
}
