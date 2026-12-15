import { join } from 'node:path';
import { loadSettings, type LoadedSettings } from '../config/settings.ts';
import { ffprobe, type Probe } from '../media/probe.ts';
import { open, type Store } from '../store/store.ts';
import { Auth } from './auth.ts';

export interface WebContext {
  home: string;
  store: Store;
  probe: Probe;
  auth: Auth;
  now: () => Date;
  // Reads settings.yaml on each call, so saved settings apply at once.
  load(): LoadedSettings;
  media(): string;
  // Staging folder for wizard uploads and preview frames.
  uploads(): string;
}

export function createContext(home: string, probe: Probe = ffprobe): WebContext {
  const first = loadSettings(home).settings;
  const ctx: WebContext = {
    home,
    probe,
    store: open(join(first.paths.data, 'state.sqlite')),
    auth: new Auth(first.paths.data),
    now: () => new Date(),
    load: () => loadSettings(home),
    media: () => ctx.load().settings.paths.media,
    uploads: () => join(ctx.load().settings.paths.data, 'uploads'),
  };
  return ctx;
}
