import { ruleOf } from '../publish/profiles.ts';
import { landing } from '../publish/view.ts';
import { PLATFORMS, type Platform } from '../store/store.ts';
import type { WebContext } from './context.ts';
import type { LoadedProfile } from './groupBuild.ts';
import type { ConfigPreview } from './types.ts';

// Wizard Preview: when each group would post, per platform, if nothing fails.
export function nextSlots(
  ctx: WebContext, p: LoadedProfile, groups: { id: string; configs: Record<Platform, ConfigPreview> }[],
): Record<Platform, string | null>[] {
  const out = groups.map((): Record<Platform, string | null> => ({ instagram: null, youtube: null }));
  for (const platform of PLATFORMS) {
    const rule = ruleOf(p.profile, platform);
    const ids = groups.filter((g) => g.configs[platform].kind === 'config').map((g) => g.id);
    if (!rule || ids.length === 0) continue;
    const at = landing(ctx.store, p.id, platform, rule, ids, ctx.now().getTime(), ctx.tz);
    groups.forEach((g, i) => { out[i][platform] = at.get(g.id) ?? null; });
  }
  return out;
}
