import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from './config/home.ts';
import { loadSettings } from './config/settings.ts';
import { registry } from './platforms/registry.ts';
import { closeProcessExposer } from './pub/expose.ts';
import { stopOrphanTunnel } from './pub/orphan.ts';
import { makeDeps } from './publish/deps.ts';
import { dryRunLines } from './publish/dryRun.ts';
import { publishRun, type Target } from './publish/run.ts';
import { localZone } from './publish/time.ts';
import { refreshTokens } from './platforms/refresh.ts';
import { redact } from './config/redact.ts';
import { open, PLATFORMS, type Platform } from './store/store.ts';

export const PUBLISH_USAGE = 'publish [--dry-run] | publish --group <profile>/<group id> --platform instagram|youtube';

export interface PublishArgs {
  dryRun: boolean;
  target?: Target;
}

export function parsePublishArgs(args: string[]): PublishArgs | null {
  let dryRun = false;
  let group: string | undefined;
  let platform: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--group' && args[i + 1]) group = args[++i];
    else if (args[i] === '--platform' && args[i + 1]) platform = args[++i];
    else return null;
  }
  if (group === undefined && platform === undefined) return { dryRun };
  const m = /^([^/]+)\/(.+)$/.exec(group ?? '');
  if (dryRun || !m || !PLATFORMS.includes(platform as Platform)) return null;
  return { dryRun, target: { profile: m[1], groupId: m[2], platform: platform as Platform } };
}

// Exit code: 0 done, 1 refused, 3 another run holds the lock.
export async function runPublishCli(args: PublishArgs): Promise<number> {
  const { settings } = loadSettings(homeDir());
  const dbPath = join(settings.paths.data, 'state.sqlite');
  if (args.dryRun) {
    const store = existsSync(dbPath) ? open(dbPath, { readOnly: true }) : open(':memory:');
    try {
      for (const line of dryRunLines(settings.paths.media, store, registry(settings), Date.now(), localZone())) console.log(line);
    } finally {
      store.close();
    }
    return 0;
  }
  const store = open(dbPath);
  try {
    await stopOrphanTunnel(settings.paths.data, (m) => store.logEvent({}, 'warn', m));
    const result = await publishRun(makeDeps(settings, store), args.target);
    return result.status === 'done' ? 0 : result.status === 'locked' ? 3 : 1;
  } finally {
    await closeProcessExposer();
    store.close();
  }
}

// Exit code 0 even when one profile fails; each result is printed.
export async function runRefreshCli(): Promise<number> {
  const { settings } = loadSettings(homeDir());
  const store = open(join(settings.paths.data, 'state.sqlite'));
  try {
    await refreshTokens({ dataDir: settings.paths.data, now: () => new Date(), print: (l) => console.log(redact(l)), store });
  } finally {
    store.close();
  }
  return 0;
}
