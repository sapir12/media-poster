import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Abort, type PlatformAdapter } from '../src/platforms/platform.ts';
import { image, video } from './helpers.ts';
import { A, B, C } from './publish.helpers.ts';
import type { IgKind } from '../src/config/secrets.ts';
import { igFixture, USER, type IgFixture } from './instagram.helpers.ts';

const D = '2026-12-15_143005-04';

const GROUPS = {
  [A]: { files: { 'p.jpg': image(1080, 1080) }, instagram: ['type: image', 'caption: "photo #one"'] },
  [B]: {
    files: { 'r.mp4': video(1080, 1920, 20) },
    instagram: ['type: reel', 'caption: "reel #two"', 'share_to_feed: false', 'thumb_offset_ms: 1500'],
  },
  [C]: { files: { 's.mp4': video(1080, 1920, 10) }, instagram: ['type: story'] },
  [D]: {
    files: { 'c1.jpg': image(1080, 1350), 'c2.jpg': image(1080, 1350), 'c3.mp4': video(1080, 1350, 12) },
    instagram: ['type: carousel', 'caption: "three"'],
  },
};

const creates = (f: IgFixture) => f.graph.requests.filter((r) => r.method === 'POST' && r.path.endsWith(`${USER}/media`));

function assertPublished(f: IgFixture, id: string): void {
  const row = f.row(id)!;
  assert.equal(row.state, 'published', row.error ?? '');
  assert.match(row.url ?? '', /^https:\/\/www\.instagram\.com\/p\/m\d+\/$/);
  assert.equal(f.graph.publishCalls, 1);
  for (const fetched of f.graph.fetched) {
    assert.equal(fetched.status, 200, fetched.url);
    assert.equal(fetched.bytes, 'converted'.length);
    assert.match(fetched.url, /\/pub\/[0-9a-f]{64}\/[A-Za-z0-9._-]+$/);
  }
  assert.equal(f.tunnels.stopped, f.tunnels.opened, 'tunnel stopped after the upload');
  for (const r of f.graph.requests) {
    const up = r.path.startsWith('/ig-api-upload/');
    assert.equal(r.auth, `${up ? 'OAuth' : 'Bearer'} ${f.token}`, 'token in the header, never in the URL');
    assert.ok(r.path.startsWith(up ? '/ig-api-upload/v27.0/' : '/v27.0/'), r.path);
  }
}

// Unified login: the video went by resumable upload in one request, all bytes, no public URL.
function assertUploaded(f: IgFixture, container: string): void {
  const ups = f.graph.ruploads.filter((u) => u.id === container);
  assert.equal(ups.length, 1);
  assert.deepEqual([ups[0].offset, ups[0].size, ups[0].received], [0, 'converted'.length, 'converted'.length]);
  assert.ok(!f.graph.fetched.some((x) => x.url.endsWith('.mp4')), 'no video fetched through the tunnel');
}

// The container ID column at the moment of each Graph request.
function trackContainer(f: IgFixture, id: string): { path: string; container: string | null }[] {
  const seen: { path: string; container: string | null }[] = [];
  f.graph.onRequest = (r) => { if (r.method === 'POST') seen.push({ path: r.path, container: f.row(id)?.container_id ?? null }); };
  return seen;
}

function crashAfterPublish(real: PlatformAdapter): PlatformAdapter {
  return {
    start: (j, s) => real.start(j, s),
    poll: (j) => real.poll(j),
    publish: async (j) => {
      await real.publish(j);
      throw new Abort('crash after media_publish');
    },
    recover: (j) => real.recover(j),
    quotaLeft: (a) => real.quotaLeft(a),
  };
}

// Both token kinds run the same flow (DESIGN §9, §9.1): only the host and the token differ.
for (const kind of ['instagram', 'unified'] as IgKind[]) {
  test(`${kind}: image: one container with image_url + caption, publish, permalink`, async (t) => {
    const f = await igFixture(t, { [A]: GROUPS[A] }, kind);
    const seen = trackContainer(f, A);
    assert.deepEqual(await f.post(A), { status: 'done' });
    assertPublished(f, A);
    const [c] = creates(f);
    assert.deepEqual(Object.keys(c.params).sort(), ['caption', 'image_url']);
    assert.equal(c.params.caption, 'photo #one');
    assert.equal(seen.at(-1)!.container, 'c1', 'container saved before media_publish');
  });

  const up = kind === 'unified';
  test(`${kind}: reel: REELS with ${up ? 'resumable upload, no tunnel' : 'video_url'}, share_to_feed and thumb_offset`, async (t) => {
    const f = await igFixture(t, { [B]: GROUPS[B] }, kind);
    await f.post(B);
    assertPublished(f, B);
    const [c] = creates(f);
    assert.equal(c.params.media_type, 'REELS');
    if (up) {
      assert.equal(c.params.upload_type, 'resumable');
      assert.equal(c.params.video_url, undefined);
      assertUploaded(f, 'c1');
      assert.equal(f.tunnels.opened, 0, 'no tunnel for a video with a Unified login token');
    } else {
      assert.match(c.params.video_url, /\/r\.ig\.mp4$/);
      assert.equal(f.graph.ruploads.length, 0);
    }
    assert.equal(c.params.share_to_feed, 'false');
    assert.equal(c.params.thumb_offset, '1500');
    assert.equal(c.params.caption, 'reel #two');
  });

  test(`${kind}: story: STORIES with ${up ? 'resumable upload' : 'video_url'} and no caption`, async (t) => {
    const f = await igFixture(t, { [C]: GROUPS[C] }, kind);
    await f.post(C);
    assertPublished(f, C);
    const [c] = creates(f);
    assert.deepEqual(Object.keys(c.params).sort(), ['media_type', up ? 'upload_type' : 'video_url']);
    assert.equal(c.params.media_type, 'STORIES');
    if (up) {
      assertUploaded(f, 'c1');
      assert.equal(f.tunnels.opened, 0);
    }
  });

  test(`${kind}: carousel: 3 children (2 images, 1 video), then the parent; each ID saved before the next call`, async (t) => {
    const f = await igFixture(t, { [D]: GROUPS[D] }, kind);
    const seen = trackContainer(f, D);
    await f.post(D);
    assertPublished(f, D);
    const c = creates(f);
    assert.equal(c.length, 4);
    assert.deepEqual(c[0].params, { is_carousel_item: 'true', image_url: c[0].params.image_url });
    assert.equal(c[1].params.is_carousel_item, 'true');
    if (up) {
      assert.deepEqual(c[2].params, { is_carousel_item: 'true', media_type: 'VIDEO', upload_type: 'resumable' });
      assertUploaded(f, 'c3');
    } else {
      assert.deepEqual({ ...c[2].params, video_url: '' }, { is_carousel_item: 'true', media_type: 'VIDEO', video_url: '' });
    }
    assert.deepEqual(c[3].params, { media_type: 'CAROUSEL', children: 'c1,c2,c3', caption: 'three' });
    assert.deepEqual(seen.map((s) => s.container), [null, 'children:c1', 'children:c1,c2', 'children:c1,c2,c3', 'c4']);
    assert.equal(f.graph.fetched.length, up ? 2 : 3, 'images always through the tunnel');
    assert.equal(f.tunnels.opened, 1);
  });

  test(`${kind}: crash after media_publish, before record → next run finds the post; one media_publish in total`, async (t) => {
    const f = await igFixture(t, { [B]: GROUPS[B] }, kind);
    f.deps.adapters = (p, profile) => {
      const a = f.real(p, profile);
      return a && crashAfterPublish(a);
    };
    await assert.rejects(f.post(B), Abort);
    assert.equal(f.row(B)!.state, 'processing');
    assert.ok(f.row(B)!.publish_sent_at);
    f.deps.adapters = f.real;
    f.clock.t += 60_000;
    await f.run();
    assert.equal(f.row(B)!.state, 'published');
    assert.equal(f.row(B)!.remote_id, f.graph.media[0].id);
    assert.equal(f.graph.publishCalls, 1);
  });

  test(`${kind}: answer to media_publish lost → next run finds the post; one media_publish in total`, async (t) => {
    const f = await igFixture(t, { [C]: GROUPS[C] }, kind);
    f.graph.opts.dropAfterPublish = 1;
    await f.post(C);
    assert.equal(f.row(C)!.state, 'processing');
    f.clock.t += 60_000;
    await f.run();
    assert.equal(f.row(C)!.state, 'published');
    assert.equal(f.row(C)!.remote_id, f.graph.stories[0].id);
    assert.equal(f.graph.publishCalls, 1);
  });

  test(`${kind}: a carousel stopped between children → recover restarts; no child is ever published`, async (t) => {
    const f = await igFixture(t, { [D]: GROUPS[D] }, kind);
    const real = f.real('instagram', 'cooking')!;
    const r = await real.recover({
      profile: 'cooking', groupId: D, platform: 'instagram', account: USER, dir: '', containerId: 'children:c1,c2',
      config: { version: 1, profile: 'cooking', group: D, platform: 'instagram', type: 'carousel', items: [] },
    });
    assert.equal(r.kind, 'restart');
    assert.equal(f.graph.publishCalls, 0);
  });
}
