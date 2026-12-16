// One publish run (DESIGN §9): per profile, per platform: recover → slot → limits → pick → post.
import { existsSync } from 'node:fs';
import { Abort } from '../platforms/platform.ts';
import { activeBackoff } from '../pub/backoff.ts';
import { change, slotHistory, useSlot } from '../store/posts.ts';
import { PLATFORMS, type Platform, type PostRow } from '../store/store.ts';
import { log, STALE_MS, type Deps, type Queue } from './deps.ts';
import { acquireLock } from './lock.ts';
import { currentDue, fail, failOrHold, jobFor, keyOf, post, processing, record, sendPublish } from './post.ts';
import { accountOf, listProfileInfos, ruleOf, type ProfileInfo } from './profiles.ts';
import { inFlight, isPickable, ordered } from './queue.ts';
import { groupFolders, renameGroups } from './rename.ts';
import { slotView } from './slots.ts';
import { localText } from './time.ts';

export interface Target {
  profile: string;
  groupId: string;
  platform: Platform;
}

export type RunResult = { status: 'done' } | { status: 'locked' } | { status: 'refused'; reason: string };

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// processing + publish sent: ask the platform; never publish the same container again (§9.1).
// true = the row is back in the queue; go on to the slot step.
async function checkPublished(d: Deps, q: Queue, row: PostRow): Promise<boolean> {
  const key = keyOf(row);
  try {
    const { job } = jobFor(q, row);
    const r = await q.adapter.recover(job);
    if (r.kind === 'published') {
      record(d, q, key, 'processing', r, currentDue(d, q));
      return false;
    }
    if (r.kind === 'resume' && r.noPostYet) {
      // YouTube: the session holds no video yet (308); sending the rest makes at most one (§9.1).
      log(d, key, 'info', 'upload continues in the same session');
      await sendPublish(d, q, key, { ...job, publishSentAt: row.publish_sent_at }, currentDue(d, q));
      return false;
    }
    fail(d, key, 'processing', row.attempts, 'publish was sent but the post is not live; it is not sent again', null);
    return true;
  } catch (e) {
    if (e instanceof Abort) throw e;
    log(d, key, 'warn', `recover failed: ${text(e)}; the next run tries again`);
    return false;
  }
}

// uploading with a saved container. true = the row is back in the queue; go on to the slot step.
async function recoverContainer(d: Deps, q: Queue, row: PostRow): Promise<boolean> {
  const key = keyOf(row);
  try {
    const { job } = jobFor(q, row);
    const r = await q.adapter.recover(job);
    if (r.kind === 'published') {
      record(d, q, key, 'uploading', r, currentDue(d, q));
      return false;
    }
    if (r.kind === 'restart') {
      fail(d, key, 'uploading', row.attempts, `upload lost: ${r.reason}`, null);
      return true;
    }
    if (!change(d.store, key, 'uploading', { state: 'processing' }, d.now())) return false;
    log(d, key, 'info', 'processing');
    await processing(d, q, key, job, row.attempts, currentDue(d, q));
    return false;
  } catch (e) {
    if (e instanceof Abort) throw e;
    failOrHold(d, key, 'uploading', row.attempts, e, null);
    return true;
  }
}

// Step 1. true = go on to the slot step.
async function recover(d: Deps, q: Queue): Promise<boolean> {
  for (const row of inFlight(d.store, q.profile, q.platform)) {
    const key = keyOf(row);
    if (row.state === 'processing' && row.container_id) {
      if (row.publish_sent_at) {
        if (await checkPublished(d, q, row)) continue;
      } else {
        try {
          const { job } = jobFor(q, row);
          await processing(d, q, key, job, row.attempts, currentDue(d, q));
        } catch (e) {
          if (e instanceof Abort) throw e;
          failOrHold(d, key, 'processing', row.attempts, e, null);
        }
      }
      return false;
    }
    if (d.now().getTime() - Date.parse(row.updated_at) < STALE_MS) {
      d.print(`${q.profile}  ${row.group_id}  ${q.platform}  busy: ${row.state} since ${row.updated_at}; queue skipped`);
      return false;
    }
    if (row.container_id) {
      if (!(await recoverContainer(d, q, row))) return false;
      continue;
    }
    fail(d, key, row.state, row.attempts, `run stopped during ${row.state}`, null);
  }
  return true;
}

async function runQueue(d: Deps, q: Queue): Promise<void> {
  const qkey = { profile: q.profile, platform: q.platform };
  const blocked = q.adapter.blocked?.();
  if (blocked) return log(d, qkey, 'warn', `${blocked}; queue skipped`);
  if (!(await recover(d, q)) || !q.rule) return;
  const view = slotView(q.rule, slotHistory(d.store, q.profile, q.platform), d.now().getTime(), d.tz);
  if (view.skip) {
    if (useSlot(d.store, q.profile, q.platform, view.skip, null, 'skipped')) {
      log(d, qkey, 'info', `slot ${localText(view.skip, d.tz)} skipped: first run of this queue`);
    }
    return;
  }
  if (!view.due) return;
  const when = localText(view.due, d.tz);
  let left: number;
  try {
    left = await q.adapter.quotaLeft(q.account);
  } catch (e) {
    if (e instanceof Abort) throw e;
    return log(d, qkey, 'error', `limit check failed: ${text(e)}`);
  }
  if (left <= 0) return log(d, qkey, 'warn', q.adapter.limitText?.() ?? `limit reached; slot ${when} waits`);
  const present = new Set(groupFolders(q.dir).map((g) => g.name.id));
  const row = ordered(d.store, q.profile, q.platform).find((r) => isPickable(r) && present.has(r.group_id));
  if (!row) {
    if (useSlot(d.store, q.profile, q.platform, view.due, null, 'empty')) log(d, qkey, 'info', `slot ${when} used: queue empty`);
    return;
  }
  if (tunnelWait(d, q, row, qkey)) return;
  await post(d, q, row, view.due);
}

// Tunnel back-off: the group waits (queue order kept, slot open); one warn event per queue per run.
function tunnelWait(d: Deps, q: Queue, row: PostRow, qkey: { profile: string; platform: Platform }): boolean {
  const b = activeBackoff(d.settings.paths.data, d.now());
  if (!b || !q.adapter.needsTunnel) return false;
  let needs: boolean;
  try {
    needs = q.adapter.needsTunnel(jobFor(q, row).job.config);
  } catch {
    return false;
  }
  if (!needs) return false;
  log(d, qkey, 'warn', `tunnel failed (${b.reason}); uploads that need it wait until ${localText(b.until, d.tz)}; queue skipped`);
  return true;
}

function renames(d: Deps, p: ProfileInfo): void {
  for (const r of renameGroups(d.store, p.id, p.dir, d.rename)) {
    d.print(`${p.id}  ${r.from} → ${r.to}${r.error ? `  failed: ${r.error}` : ''}`);
  }
}

export const noAdapterText = (platform: Platform): string =>
  (platform === 'instagram' ? 'no token saved' : 'no YouTube account connected');

// quiet: no line when the adapter is missing (Post now gives its own reason).
function queueOf(d: Deps, p: ProfileInfo, platform: Platform, quiet = false): Queue | null {
  if (!p.profile) return null;
  const account = accountOf(p.profile, platform);
  if (!account) return null;
  const adapter = d.adapters(platform, p.id);
  if (!adapter) {
    if (!quiet) d.print(`${p.id}  ${platform}: ${noAdapterText(platform)}; see Accounts; queue skipped`);
    return null;
  }
  return { profile: p.id, dir: p.dir, platform, account, rule: ruleOf(p.profile, platform), adapter };
}

async function runAll(d: Deps): Promise<RunResult> {
  const media = d.settings.paths.media;
  if (!existsSync(media)) {
    d.print(`media folder not found: ${media}`);
    return { status: 'done' };
  }
  for (const p of listProfileInfos(media)) {
    if (!p.profile) {
      d.print(`${p.id}  ${p.error}`);
      continue;
    }
    renames(d, p);
    for (const platform of PLATFORMS) {
      try {
        const q = queueOf(d, p, platform);
        if (q) await runQueue(d, q);
      } catch (e) {
        if (e instanceof Abort) throw e;
        log(d, { profile: p.id, platform }, 'error', `publish: ${text(e)}`);
      }
    }
  }
  return { status: 'done' };
}

// "Post now": one group, slot ignored; lock, limits and state rules kept.
async function postNow(d: Deps, t: Target): Promise<RunResult> {
  const refuse = (reason: string): RunResult => {
    log(d, t, 'warn', `post now refused: ${reason}`);
    return { status: 'refused', reason };
  };
  const p = listProfileInfos(d.settings.paths.media).find((x) => x.id === t.profile);
  if (!p?.profile) return refuse('profile not found');
  if (!accountOf(p.profile, t.platform)) return refuse('not connected');
  const q = queueOf(d, p, t.platform, true);
  if (!q) return refuse(noAdapterText(t.platform));
  const blocked = q.adapter.blocked?.();
  if (blocked) return refuse(blocked);
  const row = d.store.getPost(t);
  if (!row) return refuse('no such group on this platform');
  if (row.state !== 'pending') return refuse(`state is ${row.state}`);
  if (row.paused) return refuse('paused');
  if (inFlight(d.store, t.profile, t.platform).length > 0) return refuse('another group of this queue is posting');
  let left: number;
  try {
    left = await q.adapter.quotaLeft(q.account);
  } catch (e) {
    if (e instanceof Abort) throw e;
    return refuse(`limit check failed: ${text(e)}`);
  }
  if (left <= 0) return refuse(q.adapter.limitText?.() ?? 'limit reached');
  log(d, t, 'info', 'post now');
  await post(d, q, row, null);
  return { status: 'done' };
}

export async function publishRun(d: Deps, target?: Target): Promise<RunResult> {
  const lock = acquireLock(d.settings.paths.data, d.now());
  if (!lock) {
    d.print('another publish run holds the lock; nothing done');
    return { status: 'locked' };
  }
  try {
    return target ? await postNow(d, target) : await runAll(d);
  } finally {
    lock.release();
  }
}
