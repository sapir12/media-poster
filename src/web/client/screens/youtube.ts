// Accounts page, YouTube parts: Google client, quota, and the per-profile connection.
import { ApiError, call } from '../api.ts';
import { ltr, ltrText } from '../bidi.ts';
import { append, clear, h } from '../dom.ts';
import { lang, t, tf } from '../i18n.ts';
import { translateMessage } from '../messages.ts';
import { button, confirmDialog, errorBox, errorText, field, FormErrors, textInput, toast } from '../ui.ts';
import { timeEl } from '../when.ts';
import type { QuotaUse, YtAccountView, YtOverview, YtTestResult, YtUploadResult } from '../../types.ts';

const enc = encodeURIComponent;
const path = (id: string, rest = ''): string => `/api/profiles/${enc(id)}/youtube${rest}`;

// Google texts come in English from the server; the message table translates the known ones.
export const ytError = (e: unknown): string =>
  (e instanceof ApiError && (e.code === 'youtube' || e.code === 'ytAuth' || e.code === 'blocked') ? translateMessage(lang(), e.message) : errorText(e));

function row(label: string, value: HTMLElement | string): HTMLElement {
  return h('p', { class: 'field' }, h('span', { class: 'label' }, `${label}: `), value);
}

function quotaLine(q: QuotaUse): HTMLElement {
  return h('p', null,
    tf('yt.quotaUsed', {
      uploads: ltrText(q.uploads), uploadsMax: ltrText(q.uploadsMax), units: ltrText(q.units), unitsMax: ltrText(q.unitsMax),
    }), ' ', t('yt.quotaResets'), ' ', timeEl(q.resetsAt));
}

// The "quota used today" line; calls that spend quota answer the new numbers and update it.
export class QuotaView {
  readonly el = h('div');
  constructor(q: QuotaUse) {
    this.show(q);
  }
  show(q: QuotaUse): void {
    clear(this.el);
    this.el.append(quotaLine(q));
  }
}

// One card for the Google project: client ID + secret, quota used today.
export function googleCard(view: YtOverview, quota: QuotaView, onChange: () => void): HTMLElement {
  const box = errorBox();
  const errors = new FormErrors(box);
  const id = textInput(view.client.clientId, { spellcheck: 'false' });
  const secret = h('input', { type: 'password', class: 'input', autocomplete: 'off', spellcheck: 'false', dir: 'ltr' });
  const save = button(t('yt.saveClient'), () => {
    errors.clear();
    call('PUT', '/api/youtube/client', { client_id: id.value, client_secret: secret.value })
      .then(() => { toast(t('common.saved')); onChange(); })
      .catch((e: unknown) => errors.show(e));
  }, 'btn btn-primary');
  const remove = button(t('yt.removeClient'), () => {
    void confirmDialog(t('yt.removeClient'), t('yt.removeClientAsk'), t('yt.removeClient')).then((ok) => {
      if (ok) call('DELETE', '/api/youtube/client').then(onChange, (e: unknown) => errors.show(e));
    });
  });
  remove.disabled = !view.client.set;
  return h('section', { class: 'card' },
    h('h2', null, t('yt.googleTitle')),
    h('p', { class: 'hint' }, t('yt.googleHint')),
    row(t('accounts.status'), view.client.set
      ? h('span', { class: 'chip chip-good' }, t('yt.clientSet'))
      : h('span', { class: 'chip chip-off' }, t('accounts.notConnected'))),
    errors.add('client_id', field(t('yt.clientId'), id)).wrap,
    errors.add('client_secret', field(t('yt.clientSecret'), secret, t('yt.clientSecretHint'))).wrap,
    box,
    h('p', { class: 'actions' }, save, remove),
    h('h3', null, t('yt.quota')), quota.el);
}

function status(v: YtAccountView): HTMLElement {
  if (!v.connected) return row(t('accounts.status'), h('span', { class: 'chip chip-off' }, t('accounts.notConnected')));
  return h('div', null,
    v.invalidSince ? h('p', { class: 'form-error', role: 'alert' }, t('yt.signInExpired')) : null,
    row(t('yt.channel'), h('bdi', { dir: 'auto' }, v.channelTitle)),
    row(t('yt.channelId'), ltr(v.channelId)));
}

// onChange: called after a test or disconnect answered (the Setup page redraws its checklist).
export function youtubeBlock(id: string, view: YtAccountView, overview: YtOverview, quota: QuotaView, onChange?: () => void): HTMLElement {
  const wrap = h('div', null);
  const render = (v: YtAccountView): void => {
    clear(wrap);
    const result = h('p', { role: 'status' });
    const connect = button(v.connected ? t('yt.connectAgain') : t('accounts.connect'), () => {
      call<{ url: string }>('POST', path(id, '/connect'))
        .then((r) => { location.assign(r.url); })
        .catch((e: unknown) => toast(ytError(e), true));
    }, v.connected ? 'btn' : 'btn btn-primary');
    connect.disabled = !overview.client.set;
    const test = button(t('accounts.test'), () => {
      call<YtTestResult>('POST', path(id, '/test'))
        .then((r) => {
          quota.show(r.quota);
          toast(tf('yt.testOk', { title: r.channelTitle }));
          render({ ...v, channelTitle: r.channelTitle, invalidSince: null });
          onChange?.();
        })
        .catch((e: unknown) => {
          toast(ytError(e), true);
          if (e instanceof ApiError && e.code === 'ytAuth' && !v.invalidSince) render({ ...v, invalidSince: new Date().toISOString() });
          onChange?.();
        });
    });
    const disconnect = button(t('accounts.disconnect'), () => {
      void confirmDialog(t('accounts.disconnect'), t('yt.disconnectAsk'), t('accounts.disconnect')).then((ok) => {
        if (!ok) return;
        call<YtAccountView>('DELETE', path(id))
          .then((next) => { toast(t('yt.disconnected')); render(next); onChange?.(); })
          .catch((e: unknown) => toast(ytError(e), true));
      });
    });
    const upload = button(t('yt.testUpload'), () => {
      const body = tf('yt.testUploadAsk', { cost: ltrText(overview.testUploadCost), max: ltrText(overview.quota.uploadsMax) });
      void confirmDialog(t('yt.testUpload'), body, t('yt.testUploadGo')).then((ok) => {
        if (!ok) return;
        upload.disabled = true;
        clear(result);
        result.append(t('yt.testUploading'));
        call<YtUploadResult>('POST', path(id, '/test-upload'))
          .then((r) => {
            quota.show(r.quota);
            clear(result);
            result.append(t('yt.testUploadDone'), ' ', h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, ltr(r.url)));
          })
          .catch((e: unknown) => { clear(result); toast(ytError(e), true); })
          .finally(() => { upload.disabled = false; });
      });
    });
    test.disabled = !v.connected || !overview.client.set;
    disconnect.disabled = !v.connected;
    upload.disabled = !v.connected || !overview.client.set || Boolean(v.invalidSince);
    append(wrap, [
      status(v),
      overview.client.set ? null : h('p', { class: 'hint' }, t('yt.needClient')),
      h('p', { class: 'actions' }, connect, test, disconnect, upload),
      result]);
  };
  render(view);
  return wrap;
}
