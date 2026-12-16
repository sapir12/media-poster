import { join } from 'node:path';
import { loadSettings, type LoadedSettings } from '../config/settings.ts';
import { ffprobe, type Probe } from '../media/probe.ts';
import type { GraphBases } from '../platforms/graph.ts';
import type { Deps } from '../publish/deps.ts';
import { localZone } from '../publish/time.ts';
import { open, type Store } from '../store/store.ts';
import { Auth } from './auth.ts';

export interface WebContext {
  home: string;
  store: Store;
  probe: Probe;
  auth: Auth;
  now: () => Date;
  tz: string;
  // Overrides for publish runs started from the UI (tests: fake platforms, fake convert).
  publishOverrides: Partial<Deps>;
  // The "Post now" run in progress, if any.
  publishing: Promise<unknown> | null;
  // Graph API base URL per token kind; undefined = graph.instagram.com / graph.facebook.com (tests: local fakes).
  graphBases?: GraphBases;
  // Google base URL; undefined = the real Google hosts (tests: a local fake).
  googleBase?: string;
  // GitHub API base URL for the version check; undefined = api.github.com (tests: a local fake).
  githubBase?: string;
  // Makes the Test upload clip (tests: no ffmpeg).
  makeTestClip?: (file: string) => Promise<void>;
  // Reads settings.yaml on each call, so saved settings apply at once.
  load(): LoadedSettings;
  media(): string;
  // Staging folder for wizard uploads and preview frames.
  uploads(): string;
}

export function createContext(
  home: string, probe: Probe = ffprobe, publishOverrides: Partial<Deps> = {}, graphBases?: GraphBases,
): WebContext {
  const first = loadSettings(home).settings;
  const ctx: WebContext = {
    home,
    probe,
    store: open(join(first.paths.data, 'state.sqlite')),
    auth: new Auth(first.paths.data),
    now: () => new Date(),
    tz: publishOverrides.tz ?? localZone(),
    publishOverrides,
    publishing: null,
    graphBases,
    load: () => loadSettings(home),
    media: () => ctx.load().settings.paths.media,
    uploads: () => join(ctx.load().settings.paths.data, 'uploads'),
  };
  return ctx;
}
