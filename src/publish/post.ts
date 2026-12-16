// One group on one platform: converting → uploading → processing → published (DESIGN §9).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configPath } from '../plan/plan.ts';
import { clearBackoff, setBackoff } from '../pub/backoff.ts';
import { Abort, holdOf, type Config, type Job, type PollResult, type Published } from '../platforms/platform.ts';
import { change, slotHistory, useSlot, type RowFields } from '../store/posts.ts';
import type { Level, PostKey, PostRow, State } from '../store/store.ts';
import { log, type Deps, type Queue } from './deps.ts';
import { findGroup, renameGroups } from './rename.ts';
import { slotView } from './slots.ts';
import { localText } from './time.ts';

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const keyOf = (r: PostRow): PostKey => ({ profile: r.profile, groupId: r.group_id, platform: r.platform });

function rethrowAbort(e: unknown): void {
  if (e instanceof Abort) throw e;
}

// State change with an event; false = the row was not in state `from`.
function move(d: Deps, key: PostKey, from: State, fields: RowFields, level?: Level, message?: string): boolean {
  const note = level && message ? { level, message } : undefined;
  const ok = change(d.store, key, from, fields, d.now(), note);
  if (ok && note) d.print([key.profile, key.groupId, key.platform, level, message].join('  '));
  return ok;
}

export function currentDue(d: Deps, q: Queue): string | null {
  if (!q.rule) return null;
  return slotView(q.rule, slotHistory(d.store, q.profile, q.platform), d.now().getTime(), d.tz).due;
}

export function jobFor(q: Queue, row: PostRow): { job: Job; configFile: string } {
  const g = findGroup(q.dir, row.group_id);
  if (!g) throw new Error('group folder not found');
  const dir = join(q.dir, g.folder);
  const configFile = configPath(dir, q.platform);
  if (!existsSync(configFile)) throw new Error(`config missing: .out/${q.platform}.json`);
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as Config;
  if (config.group !== row.group_id || config.platform !== q.platform || !Array.isArray(config.items)) {
    throw new Error(`config does not match: .out/${q.platform}.json`);
  }
  const job: Job = {
    profile: q.profile, groupId: row.group_id, platform: q.platform, account: q.account, dir, config, containerId: row.container_id,
    publishSentAt: row.publish_sent_at,
  };
  return { job, configFile };
}

// An error: attempts + 1 → pending, or failed at `retries`. The container is dropped; a retry starts a new one.
export function fail(d: Deps, key: PostKey, from: State, attempts: number, message: string, slot: string | null): void {
  const n = attempts + 1;
  const max = d.settings.retries;
  const failed = n >= max;
  const fields: RowFields = {
    state: failed ? 'failed' : 'pending', attempts: n, error: message, container_id: null, publish_sent_at: null,
  };
  const event = failed ? `failed after ${n} attempts: ${message}` : `error on attempt ${n} of ${max}: ${message}`;
  if (!move(d, key, from, fields, 'error', event) || !slot) return;
  const when = localText(slot, d.tz);
  log(d, key, 'info', failed ? `slot ${when} passes to the next group` : `slot ${when} stays open; the next run tries again`);
}

// Auth, rate-limit and tunnel errors: back to pending with attempts unchanged; the slot stays open (DESIGN §9 step 9).
// A tunnel error also starts the tunnel back-off.
export function failOrHold(d: Deps, key: PostKey, from: State, attempts: number, e: unknown, slot: string | null): void {
  const hold = holdOf(e);
  if (!hold) return fail(d, key, from, attempts, text(e), slot);
  if (hold === 'tunnel') setBackoff(d.settings.paths.data, d.now(), text(e));
  const fields: RowFields = { state: 'pending', error: text(e), container_id: null, publish_sent_at: null };
  if (!move(d, key, from, fields, 'error', `error, not counted as an attempt: ${text(e)}`) || !slot) return;
  log(d, key, 'info', `slot ${localText(slot, d.tz)} stays open; the next run tries again`);
}

export function record(d: Deps, q: Queue, key: PostKey, from: State, res: Published, slot: string | null): void {
  const now = d.now();
  const fields: RowFields = {
    state: 'published', remote_id: res.remoteId, url: res.url, published_at: now.toISOString(), error: null,
  };
  const done = d.store.transaction(() => {
    if (!move(d, key, from, fields, 'info', `published ${res.url}`)) return false;
    if (slot && useSlot(d.store, q.profile, q.platform, slot, key.groupId, 'published')) {
      log(d, key, 'info', `slot ${localText(slot, d.tz)} used: published`);
    }
    return true;
  });
  if (!done) return;
  if (res.warning) log(d, key, 'warn', res.warning);
  d.onStep?.('recorded', key);
  for (const r of renameGroups(d.store, q.profile, q.dir, d.rename, key.groupId)) {
    d.print(`${q.profile}  ${r.from} → ${r.to}${r.error ? `  failed: ${r.error}` : ''}`);
  }
}

// processing: poll until ready (at most pollMaxMs), then publish once.
export async function processing(d: Deps, q: Queue, key: PostKey, job: Job, attempts: number, slot: string | null): Promise<void> {
  const deadline = d.now().getTime() + d.pollMaxMs;
  for (;;) {
    let r: PollResult;
    try {
      r = await q.adapter.poll(job);
    } catch (e) {
      rethrowAbort(e);
      return failOrHold(d, key, 'processing', attempts, e, slot);
    }
    if (r === 'ready') break;
    if (typeof r === 'object') return fail(d, key, 'processing', attempts, r.error, slot);
    move(d, key, 'processing', {});
    if (d.now().getTime() >= deadline) {
      log(d, key, 'info', `still processing after ${Math.round(d.pollMaxMs / 60_000)} min; the next run goes on`);
      return;
    }
    await d.sleep(d.pollEveryMs);
  }
  if (!move(d, key, 'processing', { publish_sent_at: d.now().toISOString() })) return;
  await sendPublish(d, q, key, job, slot);
}

// The publish call. An error leaves the row in processing with publish_sent_at; the next run asks the platform.
export async function sendPublish(d: Deps, q: Queue, key: PostKey, job: Job, slot: string | null): Promise<void> {
  let res: Published;
  try {
    res = await q.adapter.publish(job);
  } catch (e) {
    rethrowAbort(e);
    move(d, key, 'processing', { error: text(e) }, 'warn', `publish result unknown: ${text(e)}; the next run checks`);
    return;
  }
  record(d, q, key, 'processing', res, slot);
}

// pending → converting → uploading → processing → published.
export async function post(d: Deps, q: Queue, row: PostRow, slot: string | null): Promise<void> {
  const key = keyOf(row);
  if (!move(d, key, 'pending', { state: 'converting', error: null }, 'info', 'converting')) return;
  let state: State = 'converting';
  let job: Job;
  try {
    d.onStep?.('converting', key);
    const found = jobFor(q, row);
    job = found.job;
    await d.convert(job.dir, job.config, found.configFile);
    if (!move(d, key, 'converting', { state: 'uploading' }, 'info', 'uploading')) return;
    state = 'uploading';
    d.onStep?.('uploading', key);
    const id = await q.adapter.start(job, (cid) => { move(d, key, 'uploading', { container_id: cid }); });
    if (q.adapter.needsTunnel?.(job.config)) clearBackoff(d.settings.paths.data);
    if (!move(d, key, 'uploading', { state: 'processing', container_id: id }, 'info', 'processing')) return;
    state = 'processing';
    job.containerId = id;
    d.onStep?.('processing', key);
  } catch (e) {
    rethrowAbort(e);
    return failOrHold(d, key, state, row.attempts, e, slot);
  }
  await processing(d, q, key, job, row.attempts, slot);
}
