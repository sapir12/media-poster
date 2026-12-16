// Wizard state and rules. No DOM here, so tests run it in Node.
import {
  connected, defaultGroup, groupProblems, renderText, type DraftGroup, type Problem, type ProfileLike,
} from '../../../shared/draft.ts';
import { chooseFit, imageTarget, lossOf, verticalTarget, type Fit, type Target } from '../../../shared/fit.ts';
import {
  GROUP_MAX_FILES, IG_CAPTION_MAX_CHARS, IG_HASHTAGS_MAX, YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX_CHARS,
} from '../../../shared/limits.ts';
import { durationFits, hasFit, typesFor, youtubeOff, type Facts, type Platform } from '../../../shared/rules.ts';
import { ISSUES, charCount, byteCount, hashtagCount, type TextField, type TextIssue, type TextVars } from '../../../shared/text.ts';
import type { ProfileEntry, StagedFile } from '../../types.ts';

export type StepId = 'profile' | 'upload' | 'platforms' | 'groups' | 'type' | 'fit' | 'text' | 'youtube' | 'preview';
export const NEW_STEPS: StepId[] = ['profile', 'upload', 'platforms', 'groups', 'type', 'fit', 'text', 'youtube', 'preview'];
export const EDIT_STEPS: StepId[] = ['platforms', 'groups', 'type', 'fit', 'text', 'youtube', 'preview'];
export const PLATFORMS: Platform[] = ['instagram', 'youtube'];

export interface WGroup extends DraftGroup {
  key: number;
}

export interface WizardState {
  mode: 'new' | 'edit';
  step: number;
  profiles: ProfileEntry[];
  profileId: string;
  batch: string;
  // Media and thumbnails by name.
  files: Record<string, StagedFile>;
  // Uploaded media in upload order (new posts).
  order: string[];
  groups: WGroup[];
  ticked: number[];
  fitCropMax: number;
  imageMaxWidth: number;
  // Edit: the folder being edited.
  folder: string;
  nextKey: number;
  // Image stories as still videos (DESIGN §10.1): seconds (null = setting off) and the profiles whose token allows it.
  storyVideo: StoryVideo;
}

export interface StoryVideo {
  seconds: number | null;
  profiles: string[];
}

export function newState(
  mode: 'new' | 'edit', profiles: ProfileEntry[], fitCropMax: number, imageMaxWidth: number,
  storyVideo: StoryVideo = { seconds: null, profiles: [] },
): WizardState {
  return {
    mode, step: 0, profiles: profiles.filter((p) => p.profile !== null), profileId: '', batch: '', files: {}, order: [],
    groups: [], ticked: [], fitCropMax, imageMaxWidth, folder: '', nextKey: 1, storyVideo,
  };
}

// Seconds of the video an image story of this group goes out as, or null (DESIGN §10.1). A README override
// (instagram.story_images_as_video) is not seen here; the Preview step shows the real config.
export function storyVideoSeconds(s: WizardState, g: DraftGroup): number | null {
  const sv = s.storyVideo;
  if (sv.seconds === null || !sv.profiles.includes(s.profileId)) return null;
  if (!g.instagram.on || g.instagram.type !== 'story' || g.files.length !== 1) return null;
  return s.files[g.files[0]]?.kind === 'image' ? sv.seconds : null;
}

export const steps = (s: WizardState): StepId[] => (s.mode === 'new' ? NEW_STEPS : EDIT_STEPS);
export const stepId = (s: WizardState): StepId => steps(s)[s.step];

export function profileOf(s: WizardState): ProfileLike {
  const p = s.profiles.find((e) => e.id === s.profileId)?.profile;
  if (!p) throw new Error(`no profile ${s.profileId}`);
  return p;
}

export function pickProfile(s: WizardState, remembered: string | null): void {
  const ids = s.profiles.map((p) => p.id);
  s.profileId = remembered && ids.includes(remembered) ? remembered : ids[0] ?? '';
}

export const itemsOf = (s: WizardState, g: DraftGroup): Facts[] => g.files.map((f) => s.files[f]);

// Makes a group follow the §5.1 rules after any change.
export function normalize(s: WizardState, g: DraftGroup): void {
  const p = profileOf(s);
  const items = itemsOf(s, g);
  if (!connected(p, 'instagram')) g.instagram.on = false;
  if (!connected(p, 'youtube') || youtubeOff(items) !== null) g.youtube.on = false;
  if (g.files.length > 1 && connected(p, 'instagram')) g.instagram.on = true;
  for (const platform of PLATFORMS) {
    const types = typesFor(platform, items);
    if (!types.includes(g[platform].type)) g[platform].type = types[0];
  }
  if (g.youtube.type !== 'video') g.youtube.thumbnail = null;
  const fix = (c: DraftGroup['instagram']['caption'], list: string[]) => {
    if (c.index >= list.length) c.index = 0;
  };
  fix(g.instagram.caption, p.templates.caption);
  fix(g.youtube.title, p.templates.title);
  fix(g.youtube.description, p.templates.description);
}

function newGroup(s: WizardState, files: string[]): WGroup {
  return { ...defaultGroup(files, files.map((f) => s.files[f]), profileOf(s)), key: s.nextKey++ };
}

// After uploads change: removed files leave their groups, each new file becomes a group of 1.
export function syncGroups(s: WizardState): void {
  const present = new Set(s.order);
  for (const g of s.groups) g.files = g.files.filter((f) => present.has(f));
  s.groups = s.groups.filter((g) => g.files.length > 0);
  const grouped = new Set(s.groups.flatMap((g) => g.files));
  for (const f of s.order) if (!grouped.has(f)) s.groups.push(newGroup(s, [f]));
  for (const g of s.groups) normalize(s, g);
  s.ticked = s.ticked.filter((k) => s.groups.some((g) => g.key === k));
}

// After the profile changes: every choice goes back to that profile's defaults; groups and slugs stay.
export function resetChoices(s: WizardState): void {
  s.groups = s.groups.map((g) => ({ ...newGroup(s, g.files), slug: g.slug }));
  for (const g of s.groups) normalize(s, g);
}

// A group can be ticked for merging only while Instagram is on for it.
export const canTick = (g: DraftGroup): boolean => g.instagram.on;

export function tick(s: WizardState, g: WGroup, on: boolean): void {
  s.ticked = s.ticked.filter((k) => k !== g.key);
  if (on && canTick(g)) s.ticked.push(g.key);
}

export type MergeBlock = 'tickTwo' | 'needInstagram' | 'tooMany' | null;

export function mergeBlock(s: WizardState): MergeBlock {
  const picked = s.groups.filter((g) => s.ticked.includes(g.key));
  if (picked.length < 2) return 'tickTwo';
  if (!picked.every((g) => g.instagram.on)) return 'needInstagram';
  if (picked.reduce((n, g) => n + g.files.length, 0) > GROUP_MAX_FILES) return 'tooMany';
  return null;
}

// Joins the ticked groups into the first of them. The result posts to Instagram only.
export function merge(s: WizardState): void {
  if (mergeBlock(s) !== null) return;
  const picked = s.groups.filter((g) => s.ticked.includes(g.key));
  const first = picked[0];
  first.files = picked.flatMap((g) => g.files);
  first.youtube.on = false;
  s.groups = s.groups.filter((g) => g === first || !s.ticked.includes(g.key));
  s.ticked = [];
  normalize(s, first);
}

export function split(s: WizardState, key: number): void {
  const i = s.groups.findIndex((g) => g.key === key);
  if (i < 0 || s.groups[i].files.length < 2) return;
  const parts = s.groups[i].files.map((f) => {
    const g = newGroup(s, [f]);
    g.slug = s.groups[i].slug;
    return g;
  });
  s.groups.splice(i, 1, ...parts);
  s.ticked = s.ticked.filter((k) => k !== key);
}

export function moveFile(g: DraftGroup, from: number, to: number): void {
  if (from === to || from < 0 || to < 0 || from >= g.files.length || to >= g.files.length) return;
  const [f] = g.files.splice(from, 1);
  g.files.splice(to, 0, f);
}

export type CellReason = 'notConnected' | 'ytVideoOnly' | 'ytMulti' | 'splitFirst' | null;

export interface Cell {
  checked: boolean;
  disabled: boolean;
  reason: CellReason;
}

export function platformCell(s: WizardState, g: DraftGroup, platform: Platform): Cell {
  const p = profileOf(s);
  const checked = g[platform].on;
  if (!connected(p, platform)) return { checked: false, disabled: true, reason: 'notConnected' };
  if (platform === 'instagram') {
    return g.files.length > 1 ? { checked: true, disabled: true, reason: 'splitFirst' } : { checked, disabled: false, reason: null };
  }
  const off = youtubeOff(itemsOf(s, g));
  if (off === 'multiFile') return { checked: false, disabled: true, reason: 'ytMulti' };
  if (off === 'videoOnly') return { checked: false, disabled: true, reason: 'ytVideoOnly' };
  return { checked, disabled: false, reason: null };
}

export function setPlatform(s: WizardState, g: WGroup, platform: Platform, on: boolean): boolean {
  if (platformCell(s, g, platform).disabled) return false;
  g[platform].on = on;
  if (!canTick(g)) s.ticked = s.ticked.filter((k) => k !== g.key);
  return true;
}

export type ApplyStep = 'type' | 'fit' | 'text' | 'youtube';

const copyChoice = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// Copies one group's choices for a step to every other group where they are allowed. Returns how many groups changed.
export function applyToAll(s: WizardState, fromKey: number, step: ApplyStep): number {
  const src = s.groups.find((g) => g.key === fromKey);
  if (!src) return 0;
  let changed = 0;
  for (const g of s.groups) {
    if (g === src) continue;
    const before = JSON.stringify(g);
    for (const platform of PLATFORMS) {
      const a = src[platform];
      const b = g[platform];
      if (!a.on || !b.on) continue;
      const items = itemsOf(s, g);
      if (step === 'type' && typesFor(platform, items).includes(a.type) && items.every((f) => durationFits(platform, a.type, f))) {
        b.type = a.type;
      }
      if (step === 'fit' && hasFit(platform, b.type)) b.fit = a.fit;
    }
    if (step === 'text') {
      if (src.instagram.on && g.instagram.on) g.instagram.caption = copyChoice(src.instagram.caption);
      if (src.youtube.on && g.youtube.on) {
        g.youtube.title = copyChoice(src.youtube.title);
        g.youtube.description = copyChoice(src.youtube.description);
      }
    }
    if (step === 'youtube' && src.youtube.on && g.youtube.on) {
      g.youtube.privacy = src.youtube.privacy;
      g.youtube.category = src.youtube.category;
      g.youtube.made_for_kids = src.youtube.made_for_kids;
    }
    normalize(s, g);
    if (JSON.stringify(g) !== before) changed++;
  }
  return changed;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

// Text placeholders. New posts get their date and counter at Save; today and the group number have the same length.
export function varsFor(s: WizardState, index: number, today: Date): TextVars {
  const g = s.groups[index];
  const m = /(\d{4}-\d{2}-\d{2})_\d{6}-(\d{2})/.exec(s.folder);
  const date = m ? m[1] : `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  return { slug: g.slug, date, counter: m ? m[2] : pad2(index + 1), profile: profileOf(s).name };
}

export interface Counter {
  unit: 'chars' | 'hashtags' | 'bytes';
  count: number;
  max: number;
}

export interface TextStatus {
  text: string;
  counters: Counter[];
  issues: TextIssue[];
}

export function textStatus(s: WizardState, index: number, field: TextField, today: Date): TextStatus {
  const text = renderText(s.groups[index], field, profileOf(s), varsFor(s, index, today));
  const counters: Counter[] = field === 'caption'
    ? [{ unit: 'chars', count: charCount(text), max: IG_CAPTION_MAX_CHARS }, { unit: 'hashtags', count: hashtagCount(text), max: IG_HASHTAGS_MAX }]
    : field === 'title'
      ? [{ unit: 'chars', count: charCount(text), max: YT_TITLE_MAX_CHARS }]
      : [{ unit: 'bytes', count: byteCount(text), max: YT_DESCRIPTION_MAX_BYTES }];
  return { text, counters, issues: ISSUES[field](text) };
}

const STEP_OF: Record<string, StepId> = {
  noPlatform: 'platforms', notConnected: 'platforms', multiNeedsInstagram: 'platforms', multiYoutube: 'platforms',
  imageYoutube: 'platforms', noFiles: 'groups', tooManyFiles: 'groups', fileTwice: 'groups',
  badType: 'type', duration: 'type', badFit: 'fit', slug: 'text', text: 'text', badTemplate: 'text',
  badPrivacy: 'youtube', badCategory: 'youtube', thumbnailType: 'youtube',
};

export interface StepProblem extends Problem {
  // Index of the group, or -1 for the whole step.
  group: number;
}

export interface UploadView {
  busy: boolean;
  failed: boolean;
}

// What blocks Next on a step. The server checks the same rules again on Save.
export function stepProblems(s: WizardState, step: StepId, uploads: UploadView, today: Date): StepProblem[] {
  if (step === 'profile') return s.profileId ? [] : [{ group: -1, path: '', code: 'noProfile' }];
  if (step === 'upload') {
    if (uploads.busy) return [{ group: -1, path: '', code: 'uploading' }];
    if (uploads.failed) return [{ group: -1, path: '', code: 'uploadFailed' }];
    return s.order.length > 0 ? [] : [{ group: -1, path: '', code: 'noUpload' }];
  }
  return s.groups.flatMap((g, i) => groupProblems(g, itemsOf(s, g), profileOf(s), varsFor(s, i, today))
    .filter((p) => STEP_OF[p.code] === step)
    .map((p) => ({ ...p, group: i })));
}

export function firstStepWithProblems(s: WizardState, uploads: UploadView, today: Date): number {
  return steps(s).findIndex((id) => stepProblems(s, id, uploads, today).length > 0);
}

export interface FitView {
  target: Target;
  items: { name: string; loss: number; fit: Fit }[];
}

// DESIGN §10 for one group and platform, or null when nothing is fitted (YouTube type video).
export function fitView(s: WizardState, g: DraftGroup, platform: Platform): FitView | null {
  const d = g[platform];
  if (!d.on || !hasFit(platform, d.type)) return null;
  const items = itemsOf(s, g);
  const first = items[0];
  const target = platform === 'instagram' && (d.type === 'image' || d.type === 'carousel')
    ? imageTarget(first.width, first.height, s.imageMaxWidth)
    : verticalTarget();
  return {
    target,
    items: g.files.map((name, i) => {
      const loss = lossOf(items[i].width / items[i].height, target.ratio);
      return { name, loss, fit: chooseFit(d.fit, loss, s.fitCropMax) };
    }),
  };
}

export function draftBody(s: WizardState): { profile: string; batch: string; groups: DraftGroup[] } {
  return { profile: s.profileId, batch: s.batch, groups: s.groups.map(({ key: _key, ...g }) => g) };
}
