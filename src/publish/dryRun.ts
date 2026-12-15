// `publish --dry-run`: the next group and the slot per queue. Writes nothing.
import { existsSync } from 'node:fs';
import type { Registry } from '../platforms/platform.ts';
import type { Store } from '../store/store.ts';
import { noAdapterText } from './run.ts';
import { localText } from './time.ts';
import { queueViews } from './view.ts';

export function dryRunLines(media: string, store: Store, adapters: Registry, nowMs: number, tz: string): string[] {
  if (!existsSync(media)) return [`media folder not found: ${media}`];
  const views = queueViews(media, store, adapters, nowMs, tz);
  if (views.length === 0) return ['no connected queues'];
  return views.map((v) => {
    const slot = !v.rule ? 'no post times set'
      : v.due ? `slot due ${localText(v.due, tz)}`
        : v.next ? `next slot ${localText(v.next, tz)}` : 'no slot ahead';
    const busy = v.groups.find((g) => g.state === 'converting' || g.state === 'uploading' || g.state === 'processing');
    const next = v.groups.find((g) => g.state === 'pending' && !g.paused);
    const cols = [v.profile, v.platform, slot, `next group: ${next?.folder ?? next?.id ?? '-'}`];
    if (busy) cols.push(`in progress: ${busy.id} (${busy.state})`);
    if (!v.adapter) cols.push(noAdapterText(v.platform));
    else if (v.blocked) cols.push(v.blocked);
    return cols.join('  ');
  });
}
