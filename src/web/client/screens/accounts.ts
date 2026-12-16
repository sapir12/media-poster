import { ApiError, call, get } from '../api.ts';
import { ltr, ltrText, stepsEl } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { t, tf } from '../i18n.ts';
import { button, confirmDialog, errorBox, errorText, field, FormErrors, loading, select, toast } from '../ui.ts';
import type { IgAccountView, IgPick, IgTestResult, ProfileEntry, YtAccountView, YtOverview } from '../../types.ts';
import { googleCard, QuotaView, youtubeBlock } from './youtube.ts';

const DAY_MS = 86_400_000;
const pad = (n: number): string => String(n).padStart(2, '0');
const dateText = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const path = (id: string, rest: string): string => `/api/profiles/${encodeURIComponent(id)}/instagram/${rest}`;

function row(label: string, value: HTMLElement | string): HTMLElement {
  return h('p', { class: 'field' }, h('span', { class: 'label' }, `${label}: `), value);
}

// The view of a profile with no Instagram token.
export const emptyIg = (profile: string): IgAccountView => ({
  profile, connected: false, username: '', userId: '', tokenTail: '', kind: null, host: '', clientBusinessId: '',
  invalidSince: null, savedAt: null, expiresAt: null,
});

// Meta's own names for the two setups (English in every language, like the dashboard).
const SETUP_NAME = { instagram: 'API setup with Instagram login', unified: 'API setup with Unified login' } as const;

function expiry(v: IgAccountView): HTMLElement | string {
  // Unified login: the expiry is chosen in the Meta configuration; the token alone cannot read it.
  if (v.kind === 'unified') return t('accounts.expiresMeta');
  if (v.expiresAt) return ltr(dateText(v.expiresAt));
  if (!v.savedAt) return '';
  const expires = dateText(new Date(Date.parse(v.savedAt) + 60 * DAY_MS).toISOString());
  return tf('accounts.expiresAbout', { date: ltrText(expires), saved: ltrText(dateText(v.savedAt)) });
}

function igStatus(v: IgAccountView): HTMLElement {
  if (!v.connected) {
    return row(t('accounts.status'), h('span', { class: 'chip chip-off' }, t('accounts.notConnected')));
  }
  return h('div', null,
    v.invalidSince ? h('p', { class: 'form-error', role: 'alert' }, t('ig.tokenInvalid')) : null,
    row(t('accounts.user'), ltr(`@${v.username}`)),
    row(t('accounts.userId'), ltr(v.userId)),
    v.kind ? row(t('accounts.kind'), ltr(`${SETUP_NAME[v.kind]} · ${v.host}`)) : null,
    v.clientBusinessId ? row(t('accounts.business'), ltr(v.clientBusinessId)) : null,
    row(t('accounts.tokenTail'), ltr(v.tokenTail)),
    row(t('accounts.token'), expiry(v)));
}

// onChange: called after a save, test or disconnect answered (the Setup page redraws its checklist).
export function igBlock(id: string, view: IgAccountView, onChange?: () => void): HTMLElement {
  const wrap = h('div', null);
  const render = (v: IgAccountView): void => {
    clear(wrap);
    const box = errorBox();
    const errors = new FormErrors(box);
    const input = h('input', {
      type: 'password', class: 'input', autocomplete: 'off', spellcheck: 'false', dir: 'ltr',
    });
    const fail = (e: unknown) => errors.show(e);
    // A Unified login token may post to several accounts: the server answers { pick }, the user picks one,
    // and the same token goes again with `account`. The token stays in this input; it never comes back.
    const pickWrap = h('div', null);
    const send = (account?: string) => {
      errors.clear();
      call<IgAccountView | IgPick>('PUT', path(id, 'token'), account ? { token: input.value, account } : { token: input.value })
        .then((next) => {
          if ('pick' in next) {
            showPick(next);
            return;
          }
          toast(t('accounts.tokenSaved'));
          render(next);
          onChange?.();
        })
        .catch(fail);
    };
    const showPick = (p: IgPick): void => {
      clear(pickWrap);
      const options = p.pick.map((a) => ({ value: a.id, label: `@${a.username} (${a.id})` }));
      const current = p.pick.some((a) => a.id === v.userId) ? v.userId : p.pick[0].id;
      const sel = select(options, current);
      sel.dir = 'ltr';
      pickWrap.append(
        errors.add('account', field(t('accounts.pickAccount'), sel, t('accounts.pickHint'))).wrap,
        h('p', { class: 'actions' }, button(t('accounts.saveToken'), () => send(sel.value), 'btn btn-primary')));
      sel.focus();
    };
    const save = button(t('accounts.saveToken'), () => {
      clear(pickWrap);
      send();
    }, 'btn btn-primary');
    const test = button(t('accounts.test'), () => {
      errors.clear();
      call<IgTestResult>('POST', path(id, 'test'))
        .then((r) => {
          toast(tf('accounts.testOk', { used: ltrText(r.used), total: ltrText(r.total) }));
          if (v.invalidSince) render({ ...v, invalidSince: null });
          onChange?.();
        })
        .catch((e: unknown) => {
          toast(errorText(e), true);
          if (e instanceof ApiError && e.code === 'igAuth' && !v.invalidSince) render({ ...v, invalidSince: new Date().toISOString() });
          onChange?.();
        });
    });
    const disconnect = button(t('accounts.disconnect'), () => {
      void confirmDialog(t('accounts.disconnect'), t('accounts.disconnectAsk'), t('accounts.disconnect')).then((ok) => {
        if (!ok) return;
        call<IgAccountView>('DELETE', path(id, 'token'))
          .then((next) => {
            toast(t('accounts.disconnected'));
            render(next);
            onChange?.();
          })
          .catch(fail);
      });
    });
    test.disabled = !v.connected;
    disconnect.disabled = !v.connected;
    const connect = h('button', { type: 'button', class: 'btn', disabled: true }, t('accounts.connect'));
    wrap.append(
      igStatus(v),
      errors.add('token', field(t('accounts.igToken'), input, stepsEl(t('accounts.igTokenHint')))).wrap,
      box,
      h('p', { class: 'actions' }, save, test, disconnect),
      pickWrap,
      h('p', { class: 'actions' }, connect, h('span', { class: 'hint' }, t('accounts.connectLater'))),
    );
  };
  render(view);
  return wrap;
}

function accountCard(id: string, ig: IgAccountView, yt: YtAccountView, overview: YtOverview, quota: QuotaView): HTMLElement {
  return h('section', { class: 'card' },
    h('h2', null, h('bdi', null, id)),
    h('h3', null, t('platform.instagram')), igBlock(id, ig),
    h('h3', null, t('platform.youtube')), youtubeBlock(id, yt, overview, quota));
}

export async function accountsScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const [profiles, igs, yt] = await Promise.all([
    get<ProfileEntry[]>('/api/profiles'), get<IgAccountView[]>('/api/accounts/instagram'), get<YtOverview>('/api/youtube'),
  ]);
  clear(main);
  main.append(h('h1', null, t('nav.accounts')), h('p', { class: 'hint' }, t('accounts.hint')));
  const quota = new QuotaView(yt.quota);
  main.append(googleCard(yt, quota, () => { void accountsScreen(main); }));
  if (profiles.length === 0) main.append(h('p', { class: 'card' }, t('library.noProfiles')));
  for (const p of profiles) {
    const ig = igs.find((x) => x.profile === p.id) ?? emptyIg(p.id);
    const ytView = yt.profiles.find((x) => x.profile === p.id)
      ?? { profile: p.id, connected: false, channelId: '', channelTitle: '', invalidSince: null, savedAt: null };
    main.append(p.profile
      ? accountCard(p.id, ig, ytView, yt, quota)
      : h('section', { class: 'card' }, h('h2', null, h('bdi', null, p.id)), h('p', { class: 'form-error', dir: 'auto' }, p.error ?? '')));
  }
}
