import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseProfile } from '../src/config/profile.ts';
import { defaultGroup, type DraftGroup } from '../src/shared/draft.ts';
import type { Facts } from '../src/shared/rules.ts';
import { fakeProbe, image, video, write } from './helpers.ts';
import { start, type Running } from './web.helpers.ts';

export const PROFILE = [
  'name: cooking',
  'instagram:',
  '  account: "178"',
  'youtube:',
  '  channel: "UCx"',
  'templates:',
  '  caption: ["{slug}", "{slug} #cooking"]',
  '  title: ["{slug}"]',
  '  description: [""]',
  '',
].join('\n');

export const IG_ONLY = 'name: photos\ninstagram:\n  account: "179"\n';

export const FACTS: Record<string, Facts & { codec: string }> = {
  'a.mp4': video(1080, 1920, 20),
  'b.mp4': video(1920, 1080, 30),
  'p1.jpg': image(1080, 1080),
  'p2.jpg': image(1080, 1350),
  'thumb.jpg': image(1280, 720),
  ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`i${i + 1}.jpg`, image(1000, 1000)])),
};

export const NOW = new Date(2026, 11, 15, 14, 30, 5);

export interface Wizard {
  s: Running;
  profileDir: string;
  batch: string;
  upload: (name: string) => Promise<void>;
  group: (files: string[], profile?: string) => DraftGroup;
}

export async function wizard(t: Parameters<typeof start>[0], files: string[]): Promise<Wizard> {
  const s = await start(t, fakeProbe(FACTS));
  s.web.ctx.now = () => NOW;
  const profileDir = join(s.media, 'cooking');
  write(join(profileDir, 'profile.yaml'), PROFILE);
  write(join(s.media, 'photos', 'profile.yaml'), IG_ONLY);
  const batch = (await s.api('POST', '/api/uploads')).json.batch as string;
  const upload = async (name: string): Promise<void> => {
    const res = await s.fetch(`/api/uploads/${batch}/${encodeURIComponent(name)}`, {
      method: 'PUT', headers: { Cookie: await s.login() }, body: `data of ${name}`,
    });
    assert.equal(res.status, 200, name);
  };
  for (const f of files) await upload(f);
  const group = (names: string[], profile = PROFILE): DraftGroup =>
    defaultGroup(names, names.map((n) => FACTS[n]), parseProfile(profile, 'x'));
  return { s, profileDir, batch, upload, group };
}
