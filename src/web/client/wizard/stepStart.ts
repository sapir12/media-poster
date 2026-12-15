import { h } from '../dom.ts';
import { ltr, ltrText } from '../bidi.ts';
import { t, tf } from '../i18n.ts';
import { button } from '../ui.ts';
import { connected } from '../../../shared/draft.ts';
import { MEDIA_ACCEPT } from '../../../shared/kinds.ts';
import { resetChoices } from './model.ts';
import { fileFacts, radios, type Ctx } from './parts.ts';
import type { UploadRow, Uploads } from './uploads.ts';

export const PROFILE_KEY = 'mp.lastProfile';

export function profileStep(c: Ctx): HTMLElement {
  const s = c.s;
  if (s.profiles.length === 0) {
    return h('div', null, h('p', null, t('library.noProfiles')), h('a', { href: '#/settings' }, t('nav.settings')));
  }
  const state = (ok: boolean) => (ok ? t('wizard.connected') : t('accounts.notConnected'));
  const options = s.profiles.map((e) => ({
    value: e.id,
    label: e.id,
    hint: `${t('platform.instagram')}: ${state(connected(e.profile!, 'instagram'))} · ${t('platform.youtube')}: ${state(connected(e.profile!, 'youtube'))}`,
  }));
  return h('div', null, h('p', { class: 'hint' }, t('wizard.profileHint')),
    radios(t('wizard.step.profile'), options, s.profileId, (v) => {
      s.profileId = v;
      localStorage.setItem(PROFILE_KEY, v);
      resetChoices(s);
      c.rerender();
    }, 'profile'));
}

function megabytes(n: number): string {
  return ltrText(`${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
}

function rowStatus(r: UploadRow): string {
  if (r.state === 'waiting') return t('wizard.waiting');
  if (r.state === 'done') return t('wizard.uploaded');
  if (r.state === 'error') return r.error;
  return tf('wizard.sending', { n: ltrText(`${Math.floor(r.progress * 100)}%`) });
}

function uploadRow(c: Ctx, u: Uploads, r: UploadRow): HTMLElement {
  const bar = h('progress', { max: 1, value: r.progress, 'aria-label': r.file.name });
  const text = h('span', { class: r.state === 'error' ? 'state-error' : 'hint' }, rowStatus(r));
  r.show = (label, fraction) => {
    bar.value = fraction;
    text.textContent = label;
  };
  const staged = r.staged ? c.s.files[r.staged] : undefined;
  return h('li', { class: 'upload-row' },
    h('div', { class: 'upload-name' }, ltr(r.staged ?? r.file.name),
      h('span', { class: 'hint' }, staged ? fileFacts(staged) : megabytes(r.file.size))),
    h('div', { class: 'upload-state' }, r.state === 'error' ? null : bar, text),
    h('div', { class: 'actions' },
      r.state === 'error' ? button(t('wizard.retry'), () => u.retry(r.id)) : null,
      r.state === 'sending' ? null : button(t('common.remove'), () => u.remove(r.id))));
}

export function uploadStep(c: Ctx, u: Uploads): HTMLElement {
  const input = h('input', { type: 'file', multiple: true, accept: `${MEDIA_ACCEPT},video/*,image/*`, hidden: true });
  input.addEventListener('change', () => {
    if (input.files) u.add([...input.files]);
  });
  const choose = h('button', { type: 'button', class: 'btn btn-primary', 'data-k': 'choose', onclick: () => input.click() }, t('wizard.choose'));
  const zone = h('div', { class: 'dropzone' }, h('p', null, t('wizard.drop')), choose, input);
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('over');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('over');
    if (e.dataTransfer?.files) u.add([...e.dataTransfer.files]);
  });
  return h('div', null, h('p', { class: 'hint' }, t('wizard.uploadHint')), zone,
    u.rows.length > 0 ? h('ol', { class: 'upload-list' }, u.rows.map((r) => uploadRow(c, u, r))) : null);
}
