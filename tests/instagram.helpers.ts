import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setIgSecret, type IgKind } from '../src/config/secrets.ts';
import { parseSettings, type Settings } from '../src/config/settings.ts';
import type { MediaInfo } from '../src/media/probe.ts';
import { planAll } from '../src/plan/plan.ts';
import { registry } from '../src/platforms/registry.ts';
import type { Registry } from '../src/platforms/platform.ts';
import { makeDeps, type Deps } from '../src/publish/deps.ts';
import { publishRun } from '../src/publish/run.ts';
import { createExposer, type Exposer } from '../src/pub/expose.ts';
import { NO_START, TunnelError } from '../src/pub/tunnel.ts';
import { open, type Store } from '../src/store/store.ts';
import { startFakeGraph, type FakeGraph } from './fakeGraph.ts';
import { fakeProbe, write } from './helpers.ts';
import { fakeConvert, local, TZ } from './publish.helpers.ts';

export const TOKEN = 'IGAAtestTOKEN0123456789abcdefSECRET';
export const USER = '17841400000000178';
// Unified login: a system-user token (EAA…) on graph.facebook.com, two Instagram accounts shared with it.
export const SU_TOKEN = 'EAAtestSYSTEMuser0123456789abcdefSECRET';
export const OTHER = '17841400000000999';
export const BUSINESS = '987654321098765';
// A port nothing listens on: a request to the wrong host fails at once and never leaves this PC.
export const NOWHERE = 'http://127.0.0.1:9';

export interface GroupSpec {
  files: Record<string, MediaInfo>;
  instagram: string[];
}

export interface IgFixture {
  settings: Settings;
  store: Store;
  graph: FakeGraph;
  exposer: Exposer;
  // fail > 0: the next openTunnel calls throw "tunnel did not start" (fail counts down).
  tunnels: { opened: number; stopped: number; fail: number; failed: number };
  clock: { t: number };
  lines: string[];
  deps: Deps;
  real: Registry;
  kind: IgKind;
  token: string;
  post: (groupId: string) => ReturnType<typeof publishRun>;
  run: () => ReturnType<typeof publishRun>;
  row: (groupId: string) => ReturnType<Store['getPost']>;
}

export async function igFixture(
  t: { after: (fn: () => Promise<void>) => void }, groups: Record<string, GroupSpec>, kind: IgKind = 'instagram', settingsText = '',
): Promise<IgFixture> {
  const home = mkdtempSync(join(tmpdir(), 'media-poster-ig-'));
  const settings = parseSettings(settingsText, home);
  const profileDir = join(settings.paths.media, 'cooking');
  write(join(profileDir, 'profile.yaml'), [
    'name: cooking', 'instagram:', `  account: "${USER}"`, '  slots: { every: 8h }', 'youtube:', '  channel: ""', '',
  ].join('\n'));
  const table: Record<string, MediaInfo> = {};
  for (const [id, g] of Object.entries(groups)) {
    for (const [name, info] of Object.entries(g.files)) {
      write(join(profileDir, id, name), 'source');
      table[name] = info;
    }
    const readme = ['---', `media: [${Object.keys(g.files).join(', ')}]`, 'instagram:', ...g.instagram.map((l) => `  ${l}`), '---', ''];
    write(join(profileDir, id, 'README.md'), readme.join('\n'));
  }
  const clock = { t: local(2026, 12, 15, 18, 5) };
  const now = () => new Date(clock.t);
  const unified = kind === 'unified';
  const token = unified ? SU_TOKEN : TOKEN;
  setIgSecret(settings.paths.data, 'cooking', unified
    ? { token, kind, host: 'graph.facebook.com', user_id: USER, username: 'cook', client_business_id: BUSINESS, saved_at: now().toISOString(), expires_at: null }
    : { token, user_id: USER, username: 'cook', saved_at: now().toISOString(), expires_at: null });
  // Planned with the token saved, as in real use: the token kind decides whether a story image becomes a video.
  const store = open(':memory:');
  await planAll({ settings, settingsBytes: Buffer.from(settingsText), store, probe: fakeProbe(table) });
  const graph = await startFakeGraph({
    token, userId: USER, username: 'cook', now, host: unified ? 'facebook' : 'instagram',
    accounts: unified ? [{ id: OTHER, username: 'travel' }, { id: USER, username: 'cook' }] : undefined, clientBusinessId: BUSINESS,
  });
  const tunnels = { opened: 0, stopped: 0, fail: 0, failed: 0 };
  const exposer = createExposer({
    port: 0,
    openTunnel: async (port) => {
      if (tunnels.fail > 0) {
        tunnels.fail--;
        tunnels.failed++;
        throw new TunnelError(NO_START);
      }
      tunnels.opened++;
      return { url: `http://127.0.0.1:${port}`, stop: async () => { tunnels.stopped++; } };
    },
  });
  t.after(async () => {
    await exposer.close();
    await graph.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  const lines: string[] = [];
  const fast = async () => undefined;
  const graphBases = unified ? { unified: graph.url, instagram: NOWHERE } : { instagram: graph.url, unified: NOWHERE };
  const real = registry(settings, { graphBases, exposer, sleep: fast, childPollMs: 0, ruploadBase: unified ? graph.url : NOWHERE });
  const deps = makeDeps(settings, store, {
    adapters: real,
    now,
    tz: TZ,
    sleep: async (ms) => { clock.t += ms; },
    convert: fakeConvert,
    print: (l) => { lines.push(l); },
  });
  return {
    settings, store, graph, exposer, tunnels, clock, lines, deps, real, kind, token,
    post: (groupId) => publishRun(deps, { profile: 'cooking', groupId, platform: 'instagram' }),
    run: () => publishRun(deps),
    row: (groupId) => store.getPost({ profile: 'cooking', groupId, platform: 'instagram' }),
  };
}

// Every text a user or a log could see: console, run lines, events, row errors.
export function allOutput(f: IgFixture, consoleText: string[]): string {
  const events = f.store.listEvents().map((e) => e.message);
  const errors = (f.store.db.prepare('SELECT error FROM post').all() as { error: string | null }[]).map((r) => r.error ?? '');
  return [...consoleText, ...f.lines, ...events, ...errors].join('\n');
}

export function captureConsole(t: { after: (fn: () => void) => void }): string[] {
  const out: string[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ['log', 'error', 'warn'] as const) console[k] = (...a: unknown[]) => { out.push(a.map(String).join(' ')); };
  t.after(() => Object.assign(console, saved));
  return out;
}
