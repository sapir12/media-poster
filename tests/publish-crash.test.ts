import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Abort } from '../src/platforms/platform.ts';
import type { CrashPoint } from '../src/platforms/fake.ts';
import type { Step } from '../src/publish/deps.ts';
import { A, B, fixture, state, type Fixture } from './publish.helpers.ts';

const HOUR = 3_600_000;

function assertDone(f: Fixture): void {
  for (const p of ['instagram', 'youtube'] as const) {
    assert.equal(f.fake.published('cooking', A, p), 1, `${p}: one real publish of A`);
    assert.equal(state(f, A, p)?.state, 'published', p);
    assert.match(state(f, A, p)?.url ?? '', /^https:\/\/fake\.invalid\//);
    assert.equal(f.fake.published('cooking', B, p), 0, `${p}: B waits for the next slot`);
  }
  assert.ok(f.fake.maxCallsPerContainer() <= 1, 'publish called at most once per container');
  assert.equal(f.folder(A), `LIVE_${A}`);
  assert.equal(f.folder(B), B);
}

test('a normal run posts the first group on each queue and renames it', async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.run(), { status: 'done' });
  assertDone(f);
  assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM slot_used WHERE result = 'published'").get()!.n, 2);
});

const STEPS: Step[] = ['converting', 'uploading', 'processing', 'recorded'];
const POINTS: CrashPoint[] = ['start', 'afterStart', 'poll', 'afterPublish'];

for (const step of STEPS) {
  test(`crash after step ${step} → next run → exactly one post`, async (t) => {
    const f = await fixture(t);
    let armed = true;
    f.deps.onStep = (s, key) => {
      if (armed && s === step && key.platform === 'instagram') {
        armed = false;
        throw new Abort(`crash at ${s}`);
      }
    };
    await assert.rejects(f.run(), Abort);
    f.clock.t += HOUR + 60_000;
    await f.run();
    assertDone(f);
  });
}

for (const point of POINTS) {
  test(`crash in the platform at ${point} → next run → exactly one post`, async (t) => {
    const f = await fixture(t);
    f.fake.options.crash = { [point]: 1 };
    await assert.rejects(f.run(), Abort);
    f.clock.t += HOUR + 60_000;
    await f.run();
    assertDone(f);
  });
}

test('a crashed upload younger than 1 h blocks its queue; no other group takes the slot', async (t) => {
  const f = await fixture(t);
  f.fake.options.crash = { afterStart: 1 };
  await assert.rejects(f.run(), Abort);
  f.clock.t += 10 * 60_000;
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'uploading');
  assert.equal(f.fake.published('cooking', B, 'instagram'), 0);
  assert.ok(f.lines.some((l) => /busy: uploading/.test(l)));
  f.clock.t += HOUR;
  await f.run();
  assert.equal(f.fake.published('cooking', A, 'instagram'), 1);
});

test('publish answer lost → next run asks the platform and records; no second publish', async (t) => {
  const f = await fixture(t);
  f.fake.options.fail = { publishLost: 1 };
  await f.run();
  const row = state(f, A, 'instagram');
  assert.equal(row?.state, 'processing');
  assert.ok(row?.publish_sent_at);
  await f.run();
  assertDone(f);
});

test('publish failed on the platform side → not sent again on that container; a new one posts once', async (t) => {
  const f = await fixture(t);
  f.fake.options.fail = { publish: 1 };
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'processing');
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'published');
  assert.equal(state(f, A, 'instagram')?.attempts, 1);
  assertDone(f);
});

test('polling stops after 10 min and the next run goes on', async (t) => {
  const f = await fixture(t);
  f.fake.options.pollsUntilReady = 25;
  await f.run();
  assert.equal(state(f, A, 'instagram')?.state, 'processing');
  assert.ok(f.lines.some((l) => /still processing after 10 min/.test(l)));
  await f.run();
  assertDone(f);
});
