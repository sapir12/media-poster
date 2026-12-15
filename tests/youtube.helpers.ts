import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setGoogleClient, setYtSecret } from '../src/config/secrets.ts';
import { parseSettings, type Settings } from '../src/config/settings.ts';
import type { MediaInfo } from '../src/media/probe.ts';
import { planAll } from '../src/plan/plan.ts';
import { Abort, type PlatformAdapter, type Registry } from '../src/platforms/platform.ts';
import { forgetAccessToken } from '../src/platforms/google.ts';
import { registry } from '../src/platforms/registry.ts';
import { makeDeps, type Deps } from '../src/publish/deps.ts';
import { publishRun } from '../src/publish/run.ts';
import { open, type Store } from '../src/store/store.ts';
import { startFakeGoogle, type FakeGoogle } from './fakeGoogle.ts';
import { fakeProbe, image, video, write } from './helpers.ts';
import { fakeConvert, local, TZ } from './publish.helpers.ts';

export const REFRESH = '1//test-REFRESH-token-0123456789abcdef';
export const CHUNK = 256 * 1024;
export const HOUR = 3_600_000;

export interface YtGroup {
  // Size of a.mp4 in bytes; content is a repeating pattern.
  bytes: number;
  // README youtube block lines.
  youtube: string[];
  thumbnail?: boolean;
}

export interface YtFixture {
  settings: Settings;
  store: Store;
  google: FakeGoogle;
  clock: { t: number };
  lines: string[];
  deps: Deps;
  real: Registry;
  run: () => ReturnType<typeof publishRun>;
  post: (groupId: string) => ReturnType<typeof publishRun>;
  row: (groupId: string) => ReturnType<Store['getPost']>;
  events: () => string[];
  // Wraps the real adapter; the hooks may throw Abort (a crash at that point).
  hook: (h: Hooks) => void;
}

export interface Hooks {
  onSave?: (n: number) => void;
  afterPublish?: () => void;
}

const pattern = (n: number): Buffer => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff;
  return b;
};

export async function ytFixture(
  t: { after: (fn: () => Promise<void>) => void }, groups: Record<string, YtGroup>, o: { settings?: string } = {},
): Promise<YtFixture> {
  forgetAccessToken(REFRESH);
  const home = mkdtempSync(join(tmpdir(), 'media-poster-yt-'));
  const settings = parseSettings(o.settings ?? '', home);
  const profileDir = join(settings.paths.media, 'cooking');
  const clock = { t: local(2026, 12, 15, 18, 5) };
  const now = () => new Date(clock.t);
  const google = await startFakeGoogle({ now, refreshToken: REFRESH });
  write(join(profileDir, 'profile.yaml'), [
    'name: cooking', 'instagram:', '  account: ""', 'youtube:', `  channel: "${google.channel.id}"`, '  slots: { every: 8h }', '',
  ].join('\n'));
  const table: Record<string, MediaInfo> = { 'a.mp4': video(1920, 1080, 30), 't.jpg': image(1280, 720) };
  for (const [id, g] of Object.entries(groups)) {
    write(join(profileDir, id, 'a.mp4'), pattern(g.bytes));
    if (g.thumbnail) write(join(profileDir, id, 't.jpg'), 'jpeg-bytes');
    const yt = [...g.youtube, ...(g.thumbnail ? ['thumbnail: t.jpg'] : [])];
    write(join(profileDir, id, 'README.md'), ['---', 'media: [a.mp4]', 'youtube:', ...yt.map((l) => `  ${l}`), '---', ''].join('\n'));
  }
  const store = open(':memory:');
  await planAll({ settings, settingsBytes: Buffer.alloc(0), store, probe: fakeProbe(table) });
  setGoogleClient(settings.paths.data, { client_id: google.client.id, client_secret: google.client.secret, saved_at: now().toISOString() });
  setYtSecret(settings.paths.data, 'cooking', {
    refresh_token: REFRESH, channel_id: google.channel.id, channel_title: google.channel.title,
    uploads_playlist: google.channel.uploads, saved_at: now().toISOString(), invalid_since: null,
  });
  t.after(async () => {
    await google.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  const lines: string[] = [];
  const fast = async () => undefined;
  const real = registry(settings, { googleBase: google.url, sleep: fast, store, tz: TZ, now, ytChunkBytes: CHUNK });
  const deps = makeDeps(settings, store, {
    adapters: real,
    now,
    tz: TZ,
    sleep: async (ms) => { clock.t += ms; },
    convert: fakeConvert,
    print: (l) => { lines.push(l); },
  });
  const hook = (h: Hooks) => {
    deps.adapters = (platform, profile) => {
      const a = real(platform, profile);
      if (!a) return a;
      let saves = 0;
      const wrapped: PlatformAdapter = Object.create(a);
      wrapped.start = (job, save) => a.start(job, (id) => {
        save(id);
        h.onSave?.(++saves);
      });
      wrapped.publish = async (job) => {
        const r = await a.publish(job);
        h.afterPublish?.();
        return r;
      };
      return wrapped;
    };
  };
  return {
    settings, store, google, clock, lines, deps, real,
    run: () => publishRun(deps),
    post: (groupId) => publishRun(deps, { profile: 'cooking', groupId, platform: 'youtube' }),
    row: (groupId) => store.getPost({ profile: 'cooking', groupId, platform: 'youtube' }),
    events: () => store.listEvents().map((e) => e.message),
    hook,
  };
}

export const crash = (): never => { throw new Abort('crash'); };

// Every text a user or a log could see.
export function allText(f: YtFixture): string {
  const errors = (f.store.db.prepare('SELECT error FROM post').all() as { error: string | null }[]).map((r) => r.error ?? '');
  return [...f.lines, ...f.events(), ...errors].join('\n');
}

// Chunk PUTs (not status queries) as [from, to] pairs.
export function chunks(g: FakeGoogle): [number, number][] {
  return g.requests.filter((r) => r.method === 'PUT' && r.range && !r.range.startsWith('bytes */'))
    .map((r) => {
      const m = /^bytes (\d+)-(\d+)\//.exec(r.range!)!;
      return [Number(m[1]), Number(m[2])];
    });
}
