import { Document } from 'yaml';
import { isObj, type Obj } from '../config/fields.ts';
import { defaultOn, textRaw, type DraftGroup, type ProfileLike } from '../shared/draft.ts';
import { hasFit, igTypes, ytDefaultType, type Facts, type Platform } from '../shared/rules.ts';

// Keys the wizard sets. Other keys found in an old README (share_to_feed, tags, …) are kept.
const MANAGED = new Set(['type', 'caption', 'title', 'description', 'privacy', 'category', 'made_for_kids', 'thumbnail', 'fit']);

export interface Kept {
  top: Obj;
  instagram: Obj;
  youtube: Obj;
}

export const NOTHING_KEPT: Kept = { top: {}, instagram: {}, youtube: {} };

export function keptFrom(fm: Obj): Kept {
  const extra = (v: unknown): Obj => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !MANAGED.has(k))) : {});
  const top = Object.fromEntries(Object.entries(fm).filter(([k]) => !['media', 'instagram', 'youtube'].includes(k)));
  return { top, instagram: extra(fm.instagram), youtube: extra(fm.youtube) };
}

function setIf(b: Obj, key: string, value: unknown, def: unknown): void {
  if (value !== def) b[key] = value;
}

function igBlock(g: DraftGroup, items: Facts[], p: ProfileLike): Obj {
  const d = g.instagram;
  const b: Obj = {};
  setIf(b, 'type', d.type, igTypes(items)[0]);
  setIf(b, 'caption', textRaw(d.caption, p.templates.caption), p.templates.caption[0]);
  setIf(b, 'fit', d.fit, 'auto');
  return b;
}

function ytBlock(g: DraftGroup, items: Facts[], p: ProfileLike): Obj {
  const d = g.youtube;
  const b: Obj = {};
  setIf(b, 'type', d.type, ytDefaultType(items[0]));
  setIf(b, 'title', textRaw(d.title, p.templates.title), p.templates.title[0]);
  setIf(b, 'description', textRaw(d.description, p.templates.description), p.templates.description[0]);
  setIf(b, 'privacy', d.privacy, p.defaults.youtube_privacy);
  setIf(b, 'category', d.category, p.defaults.youtube_category);
  setIf(b, 'made_for_kids', d.made_for_kids, p.defaults.made_for_kids);
  if (d.type === 'video') setIf(b, 'thumbnail', d.thumbnail, null);
  if (hasFit('youtube', d.type)) setIf(b, 'fit', d.fit, 'auto');
  return b;
}

// undefined = leave the key out (the §5.2 default gives the same result).
function blockValue(platform: Platform, g: DraftGroup, items: Facts[], p: ProfileLike, kept: Obj): Obj | 'off' | undefined {
  if (!g[platform].on) return defaultOn(p, platform, items) ? 'off' : undefined;
  const b = { ...(platform === 'instagram' ? igBlock(g, items, p) : ytBlock(g, items, p)), ...kept };
  return Object.keys(b).length > 0 ? b : undefined;
}

// README.md for a group: front matter with fields that differ from the defaults (DESIGN §5.2), then the body.
export function readmeText(g: DraftGroup, items: Facts[], p: ProfileLike, kept: Kept = NOTHING_KEPT, body = ''): string {
  const doc = new Document({});
  doc.set('media', doc.createNode(g.files, { flow: true }));
  for (const platform of ['instagram', 'youtube'] as const) {
    const v = blockValue(platform, g, items, p, kept[platform]);
    if (v !== undefined) doc.set(platform, v);
  }
  for (const [k, v] of Object.entries(kept.top)) doc.set(k, v);
  return `---\n${doc.toString({ flowCollectionPadding: false, lineWidth: 0 })}---\n${body}`;
}
