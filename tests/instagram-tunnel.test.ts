import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Abort, type PlatformAdapter } from '../src/platforms/platform.ts';
import { activeBackoff, backoffPath, setBackoff } from '../src/pub/backoff.ts';
import { NO_START } from '../src/pub/tunnel.ts';
import { queueViews } from '../src/publish/view.ts';
import { image, video } from './helpers.ts';
import { A, B, TZ } from './publish.helpers.ts';
import { igFixture, type IgFixture } from './instagram.helpers.ts';

const MIN = 60_000;
const IMG = { files: { 'p.jpg': image(1080, 1080) }, instagram: ['type: image', 'caption: "photo"'] };
const REEL = { files: { 'r.mp4': video(1080, 1920, 20) }, instagram: ['type: reel', 'caption: "reel"'] };
const SIZE = 'converted'.length;

const events = (f: IgFixture, re: RegExp) => f.store.listEvents().filter((e) => re.test(e.message));
const slots = (f: IgFixture): number => f.store.db.prepare('SELECT COUNT(*) AS n FROM slot_used').get()!.n as number;

test('tunnel did not start: not an attempt, slot open, back-off 30 min (one warn per run), Post now tries once, then posts', async (t) => {
  const f = await igFixture(t, { [A]: IMG });
  f.tunnels.fail = 1;
  await f.run();
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts, f.row(A)!.error, f.row(A)!.container_id], ['pending', 0, NO_START, null]);
  assert.equal(events(f, /^error, not counted as an attempt: tunnel did not start$/).length, 1);
  assert.equal(slots(f), 0, 'the slot stays open');
  const b = activeBackoff(f.settings.paths.data, new Date(f.clock.t))!;
  assert.equal(Date.parse(b.until) - f.clock.t, 30 * MIN);
  const [view] = queueViews(f.settings.paths.media, f.store, f.real, f.clock.t, TZ);
  assert.equal(view.groups[0].error, null, 'a tunnel hold is not final: Log only (DESIGN §12)');

  for (let i = 0; i < 3; i++) {
    f.clock.t += 5 * MIN;
    await f.run();
  }
  assert.equal(f.tunnels.failed + f.tunnels.opened, 1, 'no tunnel started during the back-off');
  const waits = events(f, /^tunnel failed \(tunnel did not start\); uploads that need it wait until .+; queue skipped$/);
  assert.equal(waits.length, 3, 'one warn event per run');
  assert.equal(waits[0].level, 'warn');
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);

  f.tunnels.fail = 1;
  assert.deepEqual(await f.post(A), { status: 'done' }, 'Post now tries once during the back-off');
  assert.equal(f.tunnels.failed, 2);
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);

  f.clock.t += 31 * MIN;
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.row(A)!.attempts, 0);
  assert.ok(!existsSync(backoffPath(f.settings.paths.data)), 'a tunnel that works clears the back-off');
});

test('Post now with a failing tunnel, 5 times: attempts stay 0, never failed', async (t) => {
  const f = await igFixture(t, { [A]: IMG });
  for (let i = 0; i < 5; i++) {
    f.tunnels.fail = 1;
    await f.post(A);
    f.clock.t += 5 * MIN;
  }
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);
});

test('unified: the back-off does not hold a video (resumable upload, no tunnel); an image waits', async (t) => {
  const f = await igFixture(t, { [A]: REEL, [B]: IMG }, 'unified');
  setBackoff(f.settings.paths.data, new Date(f.clock.t), NO_START);
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.tunnels.opened, 0);
  f.clock.t += 8 * 3_600_000 + MIN;
  setBackoff(f.settings.paths.data, new Date(f.clock.t), NO_START);
  await f.run();
  assert.equal(f.row(B)!.state, 'pending');
  assert.equal(events(f, /^tunnel failed/).length, 1);
});

test('unified: upload cut mid-way → bytes_transferred read, the rest sent to the same container; one publish', async (t) => {
  const f = await igFixture(t, { [A]: REEL }, 'unified');
  f.graph.opts.ruploadDropAfter = 4;
  await f.post(A);
  assert.equal(f.row(A)!.state, 'published', f.row(A)!.error ?? '');
  assert.deepEqual(f.graph.ruploads.map((u) => [u.id, u.offset, u.received]), [['c1', 0, 4], ['c1', 4, SIZE - 4]]);
  assert.equal(f.graph.containers.size, 1);
  assert.equal(f.graph.publishCalls, 1);
});

// Crash right after the container ID is saved, before (or during) the bytes: the row stays uploading.
function crashAfterSave(real: PlatformAdapter): PlatformAdapter {
  return {
    start: (j, s) => real.start(j, (id) => {
      s(id);
      throw new Abort('crash after the container was saved');
    }),
    poll: (j) => real.poll(j),
    publish: (j) => real.publish(j),
    recover: (j) => real.recover(j),
    quotaLeft: (a) => real.quotaLeft(a),
    needsTunnel: (c) => real.needsTunnel!(c),
  };
}

for (const held of [0, 4]) {
  test(`unified: crash with ${held} of ${SIZE} bytes uploaded → recovery sends the rest to the same container; one publish`, async (t) => {
    const f = await igFixture(t, { [A]: REEL }, 'unified');
    f.deps.adapters = (p, profile) => {
      const a = f.real(p, profile);
      return a && crashAfterSave(a);
    };
    await assert.rejects(f.post(A), Abort);
    assert.deepEqual([f.row(A)!.state, f.row(A)!.container_id], ['uploading', 'c1']);
    assert.equal(f.graph.ruploads.length, 0, 'the container ID is saved before any byte is sent');
    const c = f.graph.containers.get('c1')!;
    if (held) Object.assign(c, { bytes: held, size: SIZE });
    f.deps.adapters = f.real;
    f.clock.t += 2 * 3_600_000;
    await f.run();
    assert.equal(f.row(A)!.state, 'published', f.row(A)!.error ?? '');
    assert.equal(f.row(A)!.attempts, 0);
    assert.deepEqual(f.graph.ruploads.map((u) => [u.id, u.offset, u.received]), [['c1', held, SIZE - held]]);
    assert.equal(f.graph.containers.size, 1);
    assert.equal(f.graph.publishCalls, 1);
  });
}

test('unified: crash before the bytes and Meta gives no upload state → restart with a new container; one publish', async (t) => {
  const f = await igFixture(t, { [A]: REEL }, 'unified');
  f.deps.adapters = (p, profile) => {
    const a = f.real(p, profile);
    return a && crashAfterSave(a);
  };
  await assert.rejects(f.post(A), Abort);
  f.deps.adapters = f.real;
  f.graph.opts.noVideoStatus = true;
  f.clock.t += 2 * 3_600_000;
  await f.run();
  assert.equal(events(f, /: upload lost: Instagram upload state unknown$/).length, 1);
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.row(A)!.attempts, 1);
  assert.equal(f.graph.containers.get('c1')!.published, false, 'the old container is never published');
  assert.equal(f.graph.publishCalls, 1);
});
