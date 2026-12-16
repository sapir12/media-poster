// First-run form (DESIGN §19.1 item 8): media folder + language go to settings.yaml, the folder is created.
// Missing fields keep the current values.
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { LANGUAGES, parseSettings, type Language } from '../config/settings.ts';
import type { Key } from './client/strings.ts';
import type { WebContext } from './context.ts';
import { HttpError } from './http.ts';
import type { FirstRunValues } from './pages.ts';
import { editYaml, type Edit } from './yamlEdit.ts';

export function firstRunValues(ctx: WebContext, form?: URLSearchParams): FirstRunValues {
  const s = ctx.load().settings;
  const media = form?.get('media');
  const language = form?.get('language');
  return {
    media: media ?? s.paths.media,
    language: LANGUAGES.includes(language as Language) ? (language as Language) : s.language,
  };
}

// A full path: C:\…, \\server\share\… (Windows) or /… elsewhere.
function fullPath(p: string): boolean {
  return process.platform === 'win32' ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(p) : isAbsolute(p);
}

// Returns an error key, or null when settings.yaml is written and the folder exists.
export function saveFirstRun(ctx: WebContext, form: URLSearchParams): Key | null {
  const edits: Edit[] = [];
  const language = form.get('language');
  if (language !== null && !LANGUAGES.includes(language as Language)) throw new HttpError(400, 'badRequest', 'language: he, ar or en');
  const media = form.get('media')?.trim();
  if (media !== undefined) {
    if (!fullPath(media)) return 'setup.mediaAbsolute';
    try {
      mkdirSync(resolve(media), { recursive: true });
    } catch {
      return 'setup.mediaFailed';
    }
    edits.push({ path: ['paths', 'media'], value: resolve(media) });
  }
  if (language !== null) edits.push({ path: ['language'], value: language });
  editYaml(join(ctx.home, 'settings.yaml'), edits, (text) => parseSettings(text, ctx.home));
  return null;
}
