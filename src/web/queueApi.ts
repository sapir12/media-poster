// Queue page API (DESIGN §12): order, pause, skip, retry, post now.
import { Invalid } from '../config/fields.ts';
import { makeDeps } from '../publish/deps.ts';
import { lockHeld } from '../publish/lock.ts';
import { moveToEnd, setOrder } from '../publish/queue.ts';
import { publishRun } from '../publish/run.ts';
import { queueViews } from '../publish/view.ts';
import { registry } from '../platforms/registry.ts';
import { change, setFields } from '../store/posts.ts';
import { PLATFORMS, type Platform, type PostKey, type PostRow } from '../store/store.ts';
import type { WebContext } from './context.ts';
import { HttpError } from './http.ts';
import { bodyObj } from './input.ts';
import { existingDir } from './paths.ts';
import type { Req, Router } from './router.ts';
import type { QueueList } from './types.ts';

function platformOf(v: string): Platform {
  if (!PLATFORMS.includes(v as Platform)) throw new HttpError(400, 'badRequest', 'platform: instagram or youtube', 'platform');
  return v as Platform;
}

export function registerQueue(r: Router, ctx: WebContext): void {
  const settings = () => ctx.load().settings;
  const adapters = () => ctx.publishOverrides.adapters
    ?? registry(settings(), { graphBases: ctx.graphBases, googleBase: ctx.googleBase, store: ctx.store, tz: ctx.tz, now: ctx.now });
  const busy = () => ctx.publishing !== null || lockHeld(settings().paths.data, ctx.now());

  const queueOf = (q: Req): { profile: string; platform: Platform } => {
    existingDir(ctx.media(), q.params[0], 'profile');
    return { profile: q.params[0], platform: platformOf(q.params[1]) };
  };
  const rowOf = (q: Req): { key: PostKey; row: PostRow } => {
    const key = { ...queueOf(q), groupId: q.params[2] };
    const row = ctx.store.getPost(key);
    if (!row || row.state === 'published') throw new HttpError(404, 'notFound', 'group: not in this queue', 'group');
    return { key, row };
  };

  r.on('GET', '/api/queue', (): QueueList => ({
    busy: busy(),
    retries: settings().retries,
    queues: queueViews(ctx.media(), ctx.store, adapters(), ctx.now().getTime(), ctx.tz),
  }));

  r.on('PUT', '/api/queue/:profile/:platform/order', (q) => {
    const { profile, platform } = queueOf(q);
    const groups = bodyObj(q.body).groups;
    if (!Array.isArray(groups) || !groups.every((g) => typeof g === 'string')) {
      throw new HttpError(400, 'badRequest', 'groups: a list of group IDs', 'groups');
    }
    setOrder(ctx.store, profile, platform, groups as string[]);
    ctx.store.logEvent({ profile, platform }, 'info', 'queue order changed');
    return {};
  });

  r.on('POST', '/api/queue/:profile/:platform/:group/pause', (q) => {
    const { key } = rowOf(q);
    const paused = bodyObj(q.body).paused;
    if (typeof paused !== 'boolean') throw new Invalid('paused: expected true or false');
    setFields(ctx.store, key, { paused: paused ? 1 : 0 });
    ctx.store.logEvent(key, 'info', paused ? 'paused' : 'unpaused');
    return {};
  });

  r.on('POST', '/api/queue/:profile/:platform/:group/skip', (q) => {
    const { key } = rowOf(q);
    moveToEnd(ctx.store, key.profile, key.platform, key.groupId);
    ctx.store.logEvent(key, 'info', 'moved to the end of the queue');
    return {};
  });

  r.on('POST', '/api/queue/:profile/:platform/:group/retry', (q) => {
    const { key } = rowOf(q);
    const note = { level: 'info' as const, message: 'retry: back to pending' };
    if (!change(ctx.store, key, 'failed', { state: 'pending', attempts: 0, error: null }, ctx.now(), note)) {
      throw new HttpError(409, 'notFailed', 'only a failed group can be retried');
    }
    return {};
  });

  r.on('POST', '/api/queue/:profile/:platform/:group/post-now', (q) => {
    const { key, row } = rowOf(q);
    if (busy()) throw new HttpError(409, 'publishBusy', 'a publish run is working now');
    if (row.state !== 'pending') throw new HttpError(409, 'notPending', `the group is ${row.state}`);
    if (row.paused) throw new HttpError(409, 'paused', 'the group is paused');
    const adapter = adapters()(key.platform, key.profile);
    if (!adapter) {
      if (key.platform === 'instagram') throw new HttpError(409, 'noToken', 'no Instagram token saved for this profile');
      throw new HttpError(409, 'noYoutube', 'no YouTube account connected for this profile');
    }
    const stop = adapter.blocked?.();
    if (stop) throw new HttpError(409, 'blocked', stop);
    const deps = makeDeps(settings(), ctx.store, {
      now: ctx.now, tz: ctx.tz, print: () => undefined, adapters: adapters(), ...ctx.publishOverrides,
    });
    ctx.publishing = publishRun(deps, key)
      .catch((e: unknown) => ctx.store.logEvent(key, 'error', `publish: ${(e as Error).message}`))
      .finally(() => { ctx.publishing = null; });
    return { started: true };
  });
}
