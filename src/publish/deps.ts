import { renameSync } from 'node:fs';
import type { Slots } from '../config/profile.ts';
import { redact } from '../config/redact.ts';
import type { Settings } from '../config/settings.ts';
import type { PlatformAdapter, Registry } from '../platforms/platform.ts';
import { registry } from '../platforms/registry.ts';
import type { Level, Platform, PostKey, Store } from '../store/store.ts';
import { ffmpegConvert, type Convert } from './convert.ts';
import type { RenameFn } from './rename.ts';
import { localZone } from './time.ts';

// Test seam: called after each committed step. Throwing Abort there acts like a crash.
export type Step = 'converting' | 'uploading' | 'processing' | 'recorded';

export interface Deps {
  settings: Settings;
  store: Store;
  adapters: Registry;
  now: () => Date;
  tz: string;
  sleep: (ms: number) => Promise<void>;
  convert: Convert;
  rename: RenameFn;
  print: (line: string) => void;
  pollEveryMs: number;
  pollMaxMs: number;
  onStep?: (step: Step, key: PostKey) => void;
}

export interface Queue {
  profile: string;
  dir: string;
  platform: Platform;
  account: string;
  rule: Slots | null;
  adapter: PlatformAdapter;
}

export const STALE_MS = 3_600_000;

export function makeDeps(settings: Settings, store: Store, over: Partial<Deps> = {}): Deps {
  return {
    settings,
    store,
    adapters: registry(settings, { warn: (m) => store.logEvent({}, 'warn', m), store, tz: over.tz, now: over.now }),
    now: () => new Date(),
    tz: localZone(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    convert: ffmpegConvert(settings.encode),
    rename: renameSync,
    print: (line) => console.log(redact(line)),
    pollEveryMs: 30_000,
    pollMaxMs: 10 * 60_000,
    ...over,
  };
}

export function log(d: Deps, key: Partial<PostKey>, level: Level, message: string): void {
  d.store.logEvent(key, level, message);
  d.print([key.profile ?? '-', key.groupId ?? '-', key.platform ?? '-', level, redact(message)].join('  '));
}
