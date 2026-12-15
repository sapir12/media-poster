import { bool, fieldError, int, isObj, join, obj, oneOf, str, strList, type Obj } from '../config/fields.ts';
import type { DraftGroup, Problem, TextChoice } from '../shared/draft.ts';
import { FIT_MODES } from '../shared/fit.ts';
import { GROUP_MAX_FILES } from '../shared/limits.ts';
import { issueText, type TextField } from '../shared/text.ts';
import { HttpError } from './http.ts';

function choice(v: unknown, path: string): TextChoice {
  const o = obj(v, path);
  return {
    mode: oneOf(o, 'mode', path, ['template', 'free'] as const, 'template'),
    index: int(o, 'index', path, 0, 0),
    text: str(o, 'text', path, ''),
  };
}

export function parseGroup(v: unknown, path: string): DraftGroup {
  const o = obj(v, path);
  const P = join(path, 'instagram');
  const Y = join(path, 'youtube');
  const ig = obj(o.instagram, P);
  const yt = obj(o.youtube, Y);
  return {
    files: strList(o, 'files', path, []),
    slug: str(o, 'slug', path, ''),
    instagram: {
      on: bool(ig, 'on', P, false),
      type: str(ig, 'type', P, ''),
      fit: oneOf(ig, 'fit', P, FIT_MODES, 'auto'),
      caption: choice(ig.caption, join(P, 'caption')),
    },
    youtube: {
      on: bool(yt, 'on', Y, false),
      type: str(yt, 'type', Y, ''),
      fit: oneOf(yt, 'fit', Y, FIT_MODES, 'auto'),
      title: choice(yt.title, join(Y, 'title')),
      description: choice(yt.description, join(Y, 'description')),
      privacy: str(yt, 'privacy', Y, ''),
      category: int(yt, 'category', Y, 0),
      made_for_kids: bool(yt, 'made_for_kids', Y, false),
      thumbnail: yt.thumbnail === null || yt.thumbnail === undefined ? null : str(yt, 'thumbnail', Y, ''),
    },
  };
}

export interface DraftBody {
  profile: string;
  batch: string;
  groups: DraftGroup[];
}

export function parseDraft(v: unknown): DraftBody {
  const o: Obj = obj(v, '');
  if (!Array.isArray(o.groups) || o.groups.length === 0) throw fieldError('groups', 'expected at least one group');
  return {
    profile: str(o, 'profile', '', ''),
    batch: str(o, 'batch', '', ''),
    groups: o.groups.map((g, i) => parseGroup(g, join('groups', i))),
  };
}

export const optionalBatch = (v: unknown): string => (isObj(v) && typeof v.batch === 'string' ? v.batch : '');

const RULES: Record<string, string> = {
  noFiles: 'a group needs at least one file',
  tooManyFiles: `max ${GROUP_MAX_FILES} files per group`,
  fileTwice: 'a file is used twice',
  slug: 'slug: letters, digits and - only',
  noPlatform: 'pick at least one platform',
  multiNeedsInstagram: 'groups of 2+ files are Instagram only; Instagram must stay on',
  multiYoutube: 'groups of 2+ files are Instagram only',
  imageYoutube: 'YouTube accepts video only',
  notConnected: 'not connected in profile.yaml',
  badType: 'this type is not allowed for this group',
  duration: 'the video length does not fit this type',
  badFit: 'fit: auto, crop or pad',
  badPrivacy: 'privacy: public, unlisted or private',
  badCategory: 'category: a whole number, 1 or more',
  thumbnailType: 'thumbnail: only for type video',
  badTemplate: 'template not found in profile.yaml',
};

// The first problem as an HTTP 400. Text limits use code "invalid" with plan's wording.
export function problemError(groupPath: string, p: Problem): HttpError {
  const field = join(groupPath, p.path);
  if (p.code === 'text' && p.issue) {
    const name = p.path.split('.').pop() as TextField;
    return new HttpError(400, 'invalid', `${field}: ${issueText(name, p.issue)}`, field);
  }
  return new HttpError(400, p.code, `${field}: ${RULES[p.code] ?? p.code}`, field);
}
