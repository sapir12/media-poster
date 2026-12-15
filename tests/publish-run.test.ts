import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { acquireLock, lockFile } from '../src/publish/lock.ts';
import { dryRunLines } from '../src/publish/dryRun.ts';
import { folderFor, wantedPrefix } from '../src/publish/rename.ts';
import { parseGroupName } from '../src/plan/names.ts';
import { useSlot } from '../src/store/posts.ts';
import type { PostRow } from '../src/store/store.ts';
import { A, B, C, events, fixture, local, state, TZ } from './publish.helpers.ts';

const AT = '{ at: ["18:00"] }';

test('errors: attempts < retries → pending and the slot stays open; = retries → failed; the slot passes to the next group', async (t) => {
  const f = await fixture(t, { slots: AT });
  useSlot(f.store, 'cooking', 'instagram', new Date(local(2026, 12, 14, 18)).toISOString(), null, 'empty');
  f.fake.options.fail = { start: 3 };
  for (let i = 1; i <= 3; i++) {
    await f.run();
    const row = state(f, A, 'instagram')!;
    assert.equal(row.attempts, i);
    assert.equal(row.state, i < 3 ? 'pending' : 'failed');
    assert.match(row.error ?? '', /fake start error/);
    assert.equal(row.container_id, null);
    f.clock.t += 5 * 60_000;
  }
  const msgs = events(f);
  assert.ok(msgs.includes('slot 2026-12-15 18:00 stays open; the next run tries again'));
  assert.ok(msgs.includes('slot 2026-12-15 18:00 passes to the next group'));
  assert.ok(msgs.some((m) => /^failed after 3 attempts: fake start error$/.test(m)));
  await f.run();
  assert.equal(state(f, B, 'instagram')?.state, 'published');
  assert.equal(f.fake.published('cooking', B, 'instagram'), 1);
  await f.run();
  assert.equal(f.fake.published('cooking', B, 'instagram'), 1, 'one post per slot');
});

test('retries comes from settings.yaml', async (t) => {
  const f = await fixture(t, { settings: 'retries: 1\n' });
  f.fake.options.fail = { start: 1 };
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'failed');
});

test('at: first run skips the past slot; empty queue uses the slot; PC off → one post only', async (t) => {
  const f = await fixture(t, { slots: AT, groups: [A, B, C], now: local(2026, 12, 15, 10) });
  await f.run();
  assert.equal(f.fake.published('cooking', A, 'instagram'), 0);
  assert.ok(events(f).includes('slot 2026-12-14 18:00 skipped: first run of this queue'));
  f.clock.t = local(2026, 12, 18, 20);
  await f.run();
  await f.run();
  assert.equal(f.fake.published('cooking', A, 'instagram'), 1);
  assert.equal(f.fake.published('cooking', B, 'instagram'), 0, 'no burst after days off');
  assert.equal(f.fake.published('cooking', A, 'youtube'), 1);
  f.clock.t = local(2026, 12, 19, 18, 1);
  await f.run();
  f.clock.t = local(2026, 12, 20, 18, 1);
  await f.run();
  f.clock.t = local(2026, 12, 21, 18, 1);
  await f.run();
  assert.equal(f.fake.published('cooking', C, 'instagram'), 1);
  assert.ok(events(f).includes('slot 2026-12-21 18:00 used: queue empty'), 'YouTube queue empty on day 3');
});

test('paused and queue_pos are honoured by the pick', async (t) => {
  const f = await fixture(t);
  f.store.setPaused({ profile: 'cooking', groupId: A, platform: 'instagram' }, true);
  await f.run();
  assert.equal(f.fake.published('cooking', A, 'instagram'), 0);
  assert.equal(f.fake.published('cooking', B, 'instagram'), 1);
  assert.equal(f.fake.published('cooking', A, 'youtube'), 1);
});

test('limit reached → nothing posts; the slot waits', async (t) => {
  const f = await fixture(t, { slots: AT });
  useSlot(f.store, 'cooking', 'instagram', new Date(local(2026, 12, 14, 18)).toISOString(), null, 'empty');
  f.fake.options.quota = 0;
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'pending');
  assert.ok(events(f).includes('limit reached; slot 2026-12-15 18:00 waits'));
});

test('post now: ignores the slot, keeps state rules and limits', async (t) => {
  const f = await fixture(t, { slots: AT, now: local(2026, 12, 15, 10) });
  assert.deepEqual(await f.run({ profile: 'cooking', groupId: B, platform: 'youtube' }), { status: 'done' });
  assert.equal(state(f, B, 'youtube')?.state, 'published');
  assert.equal(f.fake.published('cooking', A, 'youtube'), 0);
  assert.equal(f.folder(B), `LIVE-YT_${B}`);
  assert.deepEqual(await f.run({ profile: 'cooking', groupId: B, platform: 'youtube' }), { status: 'refused', reason: 'state is published' });
  f.store.setPaused({ profile: 'cooking', groupId: A, platform: 'youtube' }, true);
  assert.deepEqual(await f.run({ profile: 'cooking', groupId: A, platform: 'youtube' }), { status: 'refused', reason: 'paused' });
  f.fake.options.quota = 0;
  assert.equal((await f.run({ profile: 'cooking', groupId: A, platform: 'instagram' })).status, 'refused');
});

test('with no adapter the queues are skipped: Instagram has no token, YouTube has no connected account', async (t) => {
  const f = await fixture(t);
  f.deps.adapters = () => null;
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'pending');
  assert.equal(f.lines.filter((l) => /instagram: no token saved/.test(l)).length, 1);
  assert.equal(f.lines.filter((l) => /youtube: no YouTube account connected/.test(l)).length, 1);
});

test('lock: a live lock stops a second run; a dead or old lock is taken over', async (t) => {
  const f = await fixture(t);
  const lock = acquireLock(f.settings.paths.data, new Date(f.clock.t))!;
  assert.deepEqual(await f.run(), { status: 'locked' });
  assert.equal(state(f, A, 'instagram')?.state, 'pending');
  lock.release();

  const dead = spawnSync(process.execPath, ['-e', '']).pid!;
  writeFileSync(lockFile(f.settings.paths.data), JSON.stringify({ pid: dead, started: new Date(f.clock.t).toISOString() }));
  assert.deepEqual(await f.run(), { status: 'done' });
  assert.equal(state(f, A, 'instagram')?.state, 'published');

  writeFileSync(lockFile(f.settings.paths.data), JSON.stringify({ pid: process.pid, started: new Date(f.clock.t - 3 * 3_600_000).toISOString() }));
  assert.deepEqual(await f.run(), { status: 'done' });
  assert.deepEqual(readdirSync(f.settings.paths.data).filter((n) => n.includes('lock')), []);
});

test('two runs at the same time: one works, the other exits', async (t) => {
  const f = await fixture(t);
  const [a, b] = await Promise.all([f.run(), f.run()]);
  assert.deepEqual([a.status, b.status].sort(), ['done', 'locked']);
  assert.equal(f.fake.published('cooking', A, 'instagram'), 1);
});

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p)] = `${statSync(p).mtimeMs}:${readFileSync(p).toString('base64')}`;
    }
  };
  walk(dir);
  return out;
}

test('dry run writes nothing (DB and files byte for byte)', async (t) => {
  const f = await fixture(t, { fileDb: true });
  const db = join(f.settings.paths.data, 'state.sqlite');
  const before = snapshot(f.home);
  const { open } = await import('../src/store/store.ts');
  const ro = open(db, { readOnly: true });
  const lines = dryRunLines(f.settings.paths.media, ro, () => f.fake, f.clock.t, TZ);
  ro.close();
  assert.deepEqual(snapshot(f.home), before);
  assert.deepEqual(lines, [
    `cooking  instagram  slot due 2026-12-15 18:05  next group: ${A}`,
    `cooking  youtube  slot due 2026-12-15 18:05  next group: ${A}`,
  ]);
  assert.deepEqual(dryRunLines(join(f.home, 'nothing'), ro, () => null, f.clock.t, TZ), [`media folder not found: ${join(f.home, 'nothing')}`]);
});

test('rename: every prefix combination', () => {
  const row = (platform: 'instagram' | 'youtube', state: string) => ({ platform, state }) as PostRow;
  assert.equal(wantedPrefix([row('instagram', 'pending'), row('youtube', 'pending')]), null);
  assert.equal(wantedPrefix([row('instagram', 'published'), row('youtube', 'pending')]), 'LIVE-IG');
  assert.equal(wantedPrefix([row('instagram', 'failed'), row('youtube', 'published')]), 'LIVE-YT');
  assert.equal(wantedPrefix([row('instagram', 'published'), row('youtube', 'published')]), 'LIVE');
  assert.equal(wantedPrefix([row('instagram', 'published')]), 'LIVE');
  assert.equal(wantedPrefix([row('youtube', 'published')]), 'LIVE');
  const name = parseGroupName(`LIVE-IG_${A}_יום-בים`);
  assert.equal(folderFor(name, 'LIVE'), `LIVE_${A}_יום-בים`);
  assert.equal(folderFor(name, ''), `${A}_יום-בים`);
});

test('rename blocked (file open) → the post stays recorded; the next run renames', async (t) => {
  const f = await fixture(t);
  let blocked = true;
  f.deps.rename = (from, to) => {
    if (blocked) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    renameSync(from, to);
  };
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'published');
  assert.equal(f.folder(A), A);
  assert.ok(events(f).some((m) => /^rename .+ failed: EBUSY; the next run tries again$/.test(m)));
  blocked = false;
  f.clock.t += 60_000;
  await f.run();
  assert.equal(f.folder(A), `LIVE_${A}`);
  assert.equal(f.fake.published('cooking', A, 'instagram'), 1);
});


test('a group whose folder is gone (moved to .trash) is passed over', async (t) => {
  const f = await fixture(t);
  renameSync(join(f.profileDir, A), join(f.profileDir, `.trash-${A}`));
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'pending');
  assert.equal(f.fake.published('cooking', B, 'instagram'), 1);
});

test('post now on a fresh `at` queue: the next run posts nothing for yesterday; the 18:00 slot posts the next group', async (t) => {
  const f = await fixture(t, { slots: AT, groups: [A, B, C], now: local(2026, 12, 15, 13, 55) });
  await f.run({ profile: 'cooking', groupId: A, platform: 'instagram' });
  const lines = () => dryRunLines(f.settings.paths.media, f.store, () => f.fake, f.clock.t, TZ);
  assert.equal(lines()[0], `cooking  instagram  next slot 2026-12-15 18:00  next group: ${B}`);
  f.clock.t = local(2026, 12, 15, 14);
  await f.run();
  assert.equal(f.fake.published('cooking', B, 'instagram'), 0);
  f.clock.t = local(2026, 12, 15, 18, 1);
  await f.run();
  assert.equal(f.fake.published('cooking', B, 'instagram'), 1);
});
