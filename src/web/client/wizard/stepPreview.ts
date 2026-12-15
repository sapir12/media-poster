import { ApiError, call } from '../api.ts';
import { folderEl } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { hasKey, lang, t, tf, type Key } from '../i18n.ts';
import { translateMessage } from '../messages.ts';
import { dialog, errorText } from '../ui.ts';
import { timeEl } from '../when.ts';
import type { ConfigPreview, GroupPreview, SaveResult } from '../../types.ts';
import { draftBody, PLATFORMS, type WizardState } from './model.ts';
import type { Ctx } from './parts.ts';

const enc = encodeURIComponent;

function editPath(s: WizardState): string {
  return `/api/library/${enc(s.profileId)}/${enc(s.folder)}`;
}

function body(s: WizardState): unknown {
  if (s.mode === 'new') return draftBody(s);
  const { key: _key, ...group } = s.groups[0];
  return { group, batch: s.batch };
}

// A server error as text; a rule code is shown with the group number.
export function serverError(e: unknown): string {
  if (!(e instanceof ApiError)) return errorText(e);
  const rule = `rule.${e.code}`;
  const text = hasKey(rule) ? t(rule) : errorText(e);
  const m = /^groups\[(\d+)\]/.exec(e.field ?? '');
  return m ? `${tf('wizard.group', { n: Number(m[1]) + 1 })}: ${text}` : text;
}

function configBlock(platform: string, c: ConfigPreview): HTMLElement {
  const title = h('h4', { dir: 'ltr' }, `.out/${platform}.json`);
  if (c.kind === 'config') return h('section', { class: 'file' }, title, h('pre', { class: 'pre', dir: 'ltr' }, c.text));
  if (c.kind === 'off') {
    return h('section', { class: 'file' }, title, h('p', null, h('span', { class: 'chip chip-off' }, t('wizard.off')), ' ',
      h('span', { class: 'off-reason', dir: 'auto' }, translateMessage(lang(), c.reason))));
  }
  return h('section', { class: 'file' }, title, h('p', { class: 'state-error', dir: 'auto' }, `${t('wizard.willNotPost')} ${c.error}`));
}

function groupBlock(s: WizardState, p: GroupPreview, index: number): HTMLElement {
  const g = s.groups[index];
  return h('section', { class: 'card' },
    h('h3', null, tf('wizard.group', { n: index + 1 }), ' · ', folderEl(p.folder)),
    h('table', { class: 'table slots' }, h('tbody', null, PLATFORMS.filter((pl) => g[pl].on).map((pl) =>
      h('tr', null, h('th', null, `${t('wizard.nextSlot')} · ${t(`platform.${pl}`)}`),
        h('td', null, p.nextSlot[pl] ? timeEl(p.nextSlot[pl]) : '—'))))),
    h('section', { class: 'file' }, h('h4', { dir: 'ltr' }, 'README.md'), h('pre', { class: 'pre', dir: 'auto' }, p.readme)),
    PLATFORMS.map((pl) => configBlock(pl, p.configs[pl])));
}

let cached: { key: string; result: Promise<GroupPreview[]> } | null = null;

export function forgetPreview(): void {
  cached = null;
}

// Fetched once per set of choices; a redraw (e.g. while saving) reuses the answer.
function fetchPreview(s: WizardState): Promise<GroupPreview[]> {
  const key = JSON.stringify(body(s));
  if (cached?.key !== key) {
    const url = s.mode === 'new' ? '/api/wizard/preview' : `${editPath(s)}/preview`;
    cached = { key, result: call<GroupPreview[]>('POST', url, body(s)) };
    cached.result.catch(() => { cached = null; });
  }
  return cached.result;
}

export function previewStep(c: Ctx): HTMLElement {
  const box = h('div', { 'aria-live': 'polite' }, h('p', null, t('common.loading')));
  fetchPreview(c.s)
    .then((groups) => {
      clear(box);
      if (c.s.mode === 'new') box.append(h('p', { class: 'hint' }, t('wizard.timeHint')));
      box.append(...groups.map((p, i) => groupBlock(c.s, p, i)));
    })
    .catch((e: unknown) => {
      clear(box);
      box.append(h('p', { class: 'form-error', role: 'alert', dir: 'auto' }, serverError(e)));
    });
  return box;
}

function stateText(state: string): string {
  const key = `state.${state}`;
  return hasKey(key) ? t(key as Key) : state;
}

export async function save(s: WizardState, done: () => void): Promise<void> {
  const result = s.mode === 'new'
    ? await call<SaveResult>('POST', '/api/wizard/save', body(s))
    : await call<SaveResult>('PUT', editPath(s), body(s));
  const d = dialog(t('wizard.saved'),
    h('ul', { class: 'plain' }, result.folders.map((f) => h('li', null, folderEl(f)))),
    h('table', { class: 'table' }, h('tbody', null, result.lines.map((l) => h('tr', null,
      h('td', null, folderEl(l.group)),
      h('td', null, l.platform ? t(`platform.${l.platform}`) : '—'),
      h('td', null, stateText(l.state)),
      h('td', { dir: 'auto' }, l.error ? translateMessage(lang(), l.error) : ''))))));
  const go = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => d.close() }, t('wizard.toLibrary'));
  d.footer.append(go);
  d.el.addEventListener('close', done);
  go.focus();
}
