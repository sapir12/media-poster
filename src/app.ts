import { join, resolve } from 'node:path';
import { homeDir } from './config/home.ts';
import { loadSettings } from './config/settings.ts';
import { open } from './store/store.ts';
import { ffprobe, type Probe } from './media/probe.ts';
import { planAll, type PlanLine } from './plan/plan.ts';

export async function runPlan(opts: { media?: string; probe?: Probe } = {}): Promise<PlanLine[]> {
  const { settings, bytes } = loadSettings(homeDir());
  if (opts.media) settings.paths.media = resolve(opts.media);
  const store = open(join(settings.paths.data, 'state.sqlite'));
  try {
    return await planAll({ settings, settingsBytes: bytes, store, probe: opts.probe ?? ffprobe });
  } finally {
    store.close();
  }
}

export function formatLine(l: PlanLine): string {
  const cols = [l.profile, l.group, l.platform ?? '-', l.state];
  if (l.error) cols.push(l.error);
  return cols.join('  ');
}
