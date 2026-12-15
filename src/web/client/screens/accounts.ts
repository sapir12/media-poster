import { call, get } from '../api.ts';
import { clear, h } from '../dom.ts';
import { t } from '../i18n.ts';
import { button, errorBox, field, FormErrors, loading, textInput, toast } from '../ui.ts';
import type { ProfileEntry, Profile } from '../../types.ts';

function tokenRow(): HTMLElement {
  return h('p', { class: 'field' }, h('span', { class: 'label' }, `${t('accounts.token')}: `),
    h('span', { class: 'chip chip-off' }, t('accounts.notConnected')));
}

function accountCard(id: string, p: Profile): HTMLElement {
  const box = errorBox();
  const errors = new FormErrors(box);
  const ig = textInput(p.instagram.account, { inputmode: 'numeric' });
  const yt = textInput(p.youtube.channel);
  const save = button(t('common.save'), () => {
    errors.clear();
    call<ProfileEntry>('PUT', `/api/profiles/${encodeURIComponent(id)}/accounts`,
      { instagram: { account: ig.value.trim() }, youtube: { channel: yt.value.trim() } })
      .then(() => toast(t('common.saved')))
      .catch((e: unknown) => errors.show(e));
  }, 'btn btn-primary');
  return h('section', { class: 'card' },
    h('h2', null, h('bdi', null, id)),
    h('h3', null, t('platform.instagram')),
    errors.add('instagram.account', field(t('accounts.igAccount'), ig)).wrap, tokenRow(),
    h('h3', null, t('platform.youtube')),
    errors.add('youtube.channel', field(t('accounts.ytChannel'), yt)).wrap, tokenRow(),
    box, save);
}

export async function accountsScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const profiles = await get<ProfileEntry[]>('/api/profiles');
  clear(main);
  main.append(h('h1', null, t('nav.accounts')), h('p', { class: 'hint' }, t('accounts.hint')));
  if (profiles.length === 0) main.append(h('p', { class: 'card' }, t('library.noProfiles')));
  for (const p of profiles) {
    main.append(p.profile
      ? accountCard(p.id, p.profile)
      : h('section', { class: 'card' }, h('h2', null, h('bdi', null, p.id)), h('p', { class: 'form-error', dir: 'auto' }, p.error ?? '')));
  }
}
