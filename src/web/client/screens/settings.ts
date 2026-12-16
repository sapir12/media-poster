import { call, get } from '../api.ts';
import { clear, h } from '../dom.ts';
import { t, type Key } from '../i18n.ts';
import {
  button, card, checkbox, errorBox, field, FormErrors, group, loading, numberInput, select, textInput, toast,
} from '../ui.ts';
import type { GlobalSettings, ProfileEntry, Profile } from '../../types.ts';
import { listEditor } from './listEditor.ts';
import { slotsEditor } from './slots.ts';

const LANGS = ['he', 'ar', 'en'] as const;
const PRIVACY = ['public', 'unlisted', 'private'] as const;

function globalCard(s: GlobalSettings): HTMLElement {
  const box = errorBox();
  const errors = new FormErrors(box);
  const language = select(LANGS.map((l) => ({ value: l, label: t(`lang.${l}` as Key) })), s.language);
  const fit = numberInput(s.fit_crop_max, { min: '0', max: '1', step: '0.01' });
  const storyVideo = checkbox(t('settings.storyVideo'), s.story_images_as_video);
  const seconds = numberInput(s.image_video_seconds, { min: '3', max: '60', step: '1' });
  const save = button(t('common.save'), () => {
    errors.clear();
    call<GlobalSettings>('PUT', '/api/settings', {
      language: language.value, fit_crop_max: Number(fit.value),
      story_images_as_video: storyVideo.input.checked, image_video_seconds: Number(seconds.value),
    })
      .then((saved) => {
        if (saved.language !== s.language) location.reload();
        else toast(t('common.saved'));
      })
      .catch((e: unknown) => errors.show(e));
  }, 'btn btn-primary');
  return card(t('settings.global'),
    errors.add('language', field(t('settings.language'), language)).wrap,
    errors.add('fit_crop_max', field(t('settings.fit'), fit, t('settings.fitHint'))).wrap,
    errors.add('instagram.story_images_as_video', group(t('platform.instagram'), storyVideo.wrap)).wrap,
    errors.add('instagram.image_video_seconds', field(t('settings.storyVideoSeconds'), seconds, t('settings.storyVideoHint'))).wrap,
    box, save);
}

function profileCard(id: string, p: Profile, refresh: () => void): HTMLElement {
  const box = errorBox();
  const errors = new FormErrors(box);
  const ig = slotsEditor('instagram.slots', p.instagram.slots, errors);
  const yt = slotsEditor('youtube.slots', p.youtube.slots, errors);
  const caption = listEditor(p.templates.caption, 2);
  const title = listEditor(p.templates.title, 1);
  const description = listEditor(p.templates.description, 3);
  const privacy = select(PRIVACY.map((v) => ({ value: v, label: t(`privacy.${v}` as Key) })), p.defaults.youtube_privacy);
  const category = numberInput(p.defaults.youtube_category, { min: '1', step: '1' });
  const kids = checkbox(t('settings.kids'), p.defaults.made_for_kids);

  const save = button(t('common.save'), () => {
    errors.clear();
    const body = {
      instagram: { slots: ig.value() },
      youtube: { slots: yt.value() },
      templates: { caption: caption.value(), title: title.value(), description: description.value() },
      defaults: { youtube_privacy: privacy.value, youtube_category: Number(category.value), made_for_kids: kids.input.checked },
    };
    call<ProfileEntry>('PUT', `/api/profiles/${encodeURIComponent(id)}/settings`, body)
      .then(() => { toast(t('common.saved')); refresh(); })
      .catch((e: unknown) => errors.show(e));
  }, 'btn btn-primary');

  return h('section', { class: 'card' },
    h('h2', null, `${t('settings.profile')}: `, h('bdi', null, id)),
    h('h3', null, t('platform.instagram')), ig.el,
    h('h3', null, t('platform.youtube')), yt.el,
    h('h3', null, t('settings.templates')), h('p', { class: 'hint' }, t('settings.templatesHint')),
    errors.add('templates.caption', group(t('settings.caption'), caption.el)).wrap,
    errors.add('templates.title', group(t('settings.ytTitle'), title.el)).wrap,
    errors.add('templates.description', group(t('settings.description'), description.el)).wrap,
    h('h3', null, t('settings.defaults')),
    errors.add('defaults.youtube_privacy', field(t('settings.privacy'), privacy)).wrap,
    errors.add('defaults.youtube_category', field(t('settings.category'), category)).wrap,
    errors.add('defaults.made_for_kids', group(t('settings.kids'), kids.wrap)).wrap,
    box, save);
}

function brokenCard(entry: ProfileEntry): HTMLElement {
  return h('section', { class: 'card' },
    h('h2', null, `${t('settings.profile')}: `, h('bdi', null, entry.id)),
    h('p', { class: 'form-error', dir: 'auto' }, `${t('err.unreadable')} ${entry.error ?? ''}`));
}

function suggestId(profiles: ProfileEntry[]): string {
  const used = new Set(profiles.map((p) => p.id));
  let n = profiles.length + 1;
  while (used.has(`profile-${n}`)) n++;
  return `profile-${n}`;
}

function newProfileCard(profiles: ProfileEntry[], refresh: () => void): HTMLElement {
  const box = errorBox();
  const errors = new FormErrors(box);
  const id = textInput(suggestId(profiles), { maxlength: '64' });
  const create = button(t('settings.create'), () => {
    errors.clear();
    call<ProfileEntry>('POST', '/api/profiles', { id: id.value.trim() })
      .then(() => { toast(t('settings.created')); refresh(); })
      .catch((e: unknown) => errors.show(e));
  }, 'btn btn-primary');
  return card(t('settings.newProfile'),
    errors.add('id', field(t('settings.profileId'), id, t('settings.profileIdHint'))).wrap, box, create);
}

export async function settingsScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const [globals, profiles] = await Promise.all([
    get<GlobalSettings>('/api/settings'), get<ProfileEntry[]>('/api/profiles'),
  ]);
  const refresh = () => { void settingsScreen(main); };
  clear(main);
  main.append(h('h1', null, t('nav.settings')), globalCard(globals));
  for (const p of profiles) main.append(p.profile ? profileCard(p.id, p.profile, refresh) : brokenCard(p));
  main.append(newProfileCard(profiles, refresh));
}
