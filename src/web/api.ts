import { planAll, type PlanLine } from '../plan/plan.ts';
import type { WebContext } from './context.ts';
import { globalSettings, saveGlobalSettings } from './globals.ts';
import { listLibrary, readGroup, trashGroup } from './library.ts';
import { existingDir } from './paths.ts';
import { createProfile, listProfiles, saveAccounts, saveProfileSettings } from './profiles.ts';
import type { Router } from './router.ts';

function rescanner(ctx: WebContext): () => Promise<PlanLine[]> {
  let running: Promise<PlanLine[]> | null = null;
  return () => {
    if (!running) {
      const { settings, bytes } = ctx.load();
      running = planAll({ settings, settingsBytes: bytes, store: ctx.store, probe: ctx.probe })
        .finally(() => { running = null; });
    }
    return running;
  };
}

export function registerApi(r: Router, ctx: WebContext): void {
  const rescan = rescanner(ctx);
  const query = (url: URL, key: string): string | undefined => url.searchParams.get(key) || undefined;

  r.on('GET', '/api/meta', () => ({ language: ctx.load().settings.language }));

  r.on('GET', '/api/settings', () => globalSettings(ctx.load().settings));
  r.on('PUT', '/api/settings', (q) => saveGlobalSettings(ctx.home, q.body));

  r.on('GET', '/api/profiles', () => listProfiles(ctx.media()));
  r.on('POST', '/api/profiles', (q) => createProfile(ctx.media(), q.body));
  r.on('PUT', '/api/profiles/:id/settings', (q) => saveProfileSettings(ctx.media(), q.params[0], q.body));
  r.on('PUT', '/api/profiles/:id/accounts', (q) => saveAccounts(ctx.media(), q.params[0], q.body));

  r.on('GET', '/api/library', () => listLibrary(ctx.media(), ctx.store));
  r.on('POST', '/api/library/rescan', async () => {
    await rescan();
    return listLibrary(ctx.media(), ctx.store);
  });
  r.on('GET', '/api/library/:profile/:folder', (q) => {
    const profileDir = existingDir(ctx.media(), q.params[0], 'profile');
    return readGroup(existingDir(profileDir, q.params[1], 'folder'));
  });
  r.on('DELETE', '/api/library/:profile/:folder', (q) => {
    const profileDir = existingDir(ctx.media(), q.params[0], 'profile');
    existingDir(profileDir, q.params[1], 'folder');
    return { trashed: trashGroup(ctx.store, q.params[0], profileDir, q.params[1]) };
  });

  r.on('GET', '/api/events', (q) => ctx.store.queryEvents({
    profile: query(q.url, 'profile'),
    platform: query(q.url, 'platform'),
    level: query(q.url, 'level'),
    limit: Math.min(Number(query(q.url, 'limit') ?? 500) || 500, 5000),
  }));
}
