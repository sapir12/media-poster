import type { FitItem } from '../shared/fit.ts';
import type { Platform } from '../store/store.ts';

// .out/<platform>.json as plan wrote it (DESIGN §6).
export interface Config {
  version: number;
  profile: string;
  group: string;
  platform: Platform;
  type: string;
  items: FitItem[];
  [key: string]: unknown;
}

export interface Job {
  profile: string;
  groupId: string;
  platform: Platform;
  // Instagram user ID or YouTube channel ID from profile.yaml.
  account: string;
  // The group folder; upload paths in config.items are relative to it.
  dir: string;
  config: Config;
  containerId: string | null;
  // When publish was sent (DESIGN §9.1); recovery looks for the post from this time on.
  publishSentAt?: string | null;
}

export type PollResult = 'processing' | 'ready' | { error: string };

// A post that is live. warning: something after the post failed (e.g. the YouTube thumbnail); logged, not an error.
export interface Published {
  remoteId: string;
  url: string;
  warning?: string | null;
}

export type RecoverResult =
  | ({ kind: 'published' } & Published)
  // noPostYet: the platform states that no post exists yet and that finishing this container makes at most one
  // (YouTube: the session answers 308). Then an unfinished publish may go on even after publish_sent_at (§9.1).
  | { kind: 'resume'; noPostYet?: boolean }
  | { kind: 'restart'; reason: string };

// One platform API (DESIGN §15). The run calls: start → poll … → publish; recover after a crash.
export interface PlatformAdapter {
  // Calls saveContainer as soon as the platform gives an ID (YouTube: before sending bytes).
  start(job: Job, saveContainer: (containerId: string) => void): Promise<string>;
  poll(job: Job): Promise<PollResult>;
  // Called at most once per container; again only after recover() answered resume with noPostYet.
  publish(job: Job): Promise<Published>;
  // published: the post is live · resume: the container is usable · restart: it is gone.
  recover(job: Job): Promise<RecoverResult>;
  // Posts the account may still make now.
  quotaLeft(account: string): Promise<number>;
  // A reason the account cannot post now (e.g. token marked invalid); the run skips the queue.
  blocked?(): string | null;
  // The text logged when quotaLeft() is 0; default "limit reached".
  limitText?(): string;
  // true when start() needs the public tunnel for this config (the tunnel back-off then holds it).
  needsTunnel?(config: Config): boolean;
}

// auth: token invalid or missing a permission · rate: rate or publishing limit · tunnel: the quick tunnel did not
// start or cloudflared is missing (also starts the tunnel back-off, pub/backoff.ts).
// Such an error does not count as an attempt; the row goes back to pending and the slot stays open.
export type Hold = 'auth' | 'rate' | 'tunnel';

export function holdOf(e: unknown): Hold | null {
  const h = e && typeof e === 'object' ? (e as { hold?: unknown }).hold : null;
  return h === 'auth' || h === 'rate' || h === 'tunnel' ? h : null;
}

// null = no adapter for this platform, or the profile has no token.
export type Registry = (platform: Platform, profile: string) => PlatformAdapter | null;

// Stops the run at once and leaves the state as it is, like a killed process. Used by tests.
export class Abort extends Error {}
