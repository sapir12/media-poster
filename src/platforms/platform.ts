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
}

export type PollResult = 'processing' | 'ready' | { error: string };

export type RecoverResult =
  | { kind: 'published'; remoteId: string; url: string }
  | { kind: 'resume' }
  | { kind: 'restart'; reason: string };

// One platform API (DESIGN §15). The run calls: start → poll … → publish; recover after a crash.
export interface PlatformAdapter {
  // Calls saveContainer as soon as the platform gives an ID (YouTube: before sending bytes).
  start(job: Job, saveContainer: (containerId: string) => void): Promise<string>;
  poll(job: Job): Promise<PollResult>;
  // Called at most once per container.
  publish(job: Job): Promise<{ remoteId: string; url: string }>;
  // published: the post is live · resume: the container is usable · restart: it is gone.
  recover(job: Job): Promise<RecoverResult>;
  // Posts the account may still make now.
  quotaLeft(account: string): Promise<number>;
}

export type Registry = (platform: Platform) => PlatformAdapter | null;

// Stops the run at once and leaves the state as it is, like a killed process. Used by tests.
export class Abort extends Error {}
