import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSettings, type Settings } from '../src/config/settings.ts';
import { FakePlatform } from '../src/platforms/fake.ts';
import type { Config } from '../src/platforms/platform.ts';
import { planAll } from '../src/plan/plan.ts';
import { makeDeps, type Deps } from '../src/publish/deps.ts';
import { publishRun, type Target } from '../src/publish/run.ts';
import { instant } from '../src/publish/time.ts';
import { open, type Platform, type Store } from '../src/store/store.ts';
import { fakeProbe, video, image, write } from './helpers.ts';

export const TZ = 'Asia/Jerusalem';
export const A = '2026-12-15_143005-01';
export const B = '2026-12-15_143005-02';
export const C = '2026-12-15_143005-03';

export const local = (y: number, mo: number, d: number, h: number, mi = 0): number => instant(y, mo, d, h, mi, TZ);

export const profileYaml = (slots: string): string => [
  'name: cooking',
  'instagram:',
  '  account: "178"',
  `  slots: ${slots}`,
  'youtube:',
  '  channel: "UCx"',
  `  slots: ${slots}`,
  '',
].join('\n');

export interface Fixture {
  home: string;
  settings: Settings;
  profileDir: string;
  store: Store;
  fake: FakePlatform;
  clock: { t: number };
  lines: string[];
  deps: Deps;
  run: (target?: Target) => ReturnType<typeof publishRun>;
  folder: (id: string) => string | undefined;
}

// Convert stand-in: writes each upload file.
export async function fakeConvert(dir: string, config: Config): Promise<void> {
  for (const it of config.items) if (it.upload !== it.src) write(join(dir, it.upload), 'converted');
}

export async function fixture(
  t: { after: (fn: () => void) => void }, opts: { slots?: string; groups?: string[]; now?: number; fileDb?: boolean; settings?: string } = {},
): Promise<Fixture> {
  const home = mkdtempSync(join(tmpdir(), 'media-poster-pub-'));
  const settings = parseSettings(opts.settings ?? '', home);
  const profileDir = join(settings.paths.media, 'cooking');
  write(join(profileDir, 'profile.yaml'), profileYaml(opts.slots ?? '{ every: 8h }'));
  const groups = opts.groups ?? [A, B];
  for (const [i, g] of groups.entries()) {
    write(join(profileDir, g, i === 2 ? 'p.jpg' : 'a.mp4'), 'x');
  }
  const store = open(opts.fileDb ? join(settings.paths.data, 'state.sqlite') : ':memory:');
  t.after(() => {
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  const probe = fakeProbe({ 'a.mp4': video(1080, 1920, 20), 'p.jpg': image(1080, 1080) });
  await planAll({ settings, settingsBytes: Buffer.alloc(0), store, probe });
  const fake = new FakePlatform();
  const clock = { t: opts.now ?? local(2026, 12, 15, 18, 5) };
  const lines: string[] = [];
  const deps = makeDeps(settings, store, {
    adapters: () => fake,
    now: () => new Date(clock.t),
    tz: TZ,
    sleep: async (ms) => { clock.t += ms; },
    convert: fakeConvert,
    print: (l) => { lines.push(l); },
  });
  const folder = (id: string) => (existsSync(profileDir) ? readdirSync(profileDir).find((f) => f.includes(id)) : undefined);
  return { home, settings, profileDir, store, fake, clock, lines, deps, run: (target) => publishRun(deps, target), folder };
}

export const state = (f: Fixture, id: string, p: Platform) => f.store.getPost({ profile: 'cooking', groupId: id, platform: p });
export const events = (f: Fixture): string[] => f.store.listEvents().map((e) => e.message);
