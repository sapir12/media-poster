import { h } from '../dom.ts';
import { ltrText } from '../bidi.ts';
import { postLink, postUrl } from '../links.ts';
import { lang, t, tf, type Key } from '../i18n.ts';
import { translateMessage } from '../messages.ts';
import { shownError } from '../../../shared/shownError.ts';
import type { PlatformState } from '../../types.ts';

const TONE: Record<string, string> = {
  invalid: 'bad', failed: 'bad', pending: 'wait', converting: 'busy', uploading: 'busy', processing: 'busy', published: 'good',
};

export function stateCell(s: PlatformState | null, offReason: string | null): HTMLElement {
  if (!s) {
    return h('div', { class: 'state' }, h('span', { class: 'chip chip-off' }, t('state.off')),
      offReason ? h('p', { class: 'off-reason', dir: 'auto' }, translateMessage(lang(), offReason)) : null);
  }
  const url = s.state === 'published' ? postUrl(s.url) : null;
  const error = shownError(s.state, s.error);
  return h('div', { class: 'state' },
    h('span', { class: `chip chip-${TONE[s.state] ?? 'off'}` }, t(`state.${s.state}` as Key)),
    url ? h('p', { class: 'post-link' }, postLink(url)) : null,
    s.paused ? h('span', { class: 'chip chip-off' }, t('state.paused')) : null,
    error ? h('p', { class: 'state-error', dir: 'auto' }, error) : null);
}

export function errorCell(error: string | null): HTMLElement {
  return h('div', { class: 'state' }, h('span', { class: 'chip chip-bad' }, t('state.error')),
    error ? h('p', { class: 'state-error', dir: 'auto' }, error) : null);
}

// "Image story posted as a N s video" (DESIGN §10.1), or nothing.
export function storyVideoNote(seconds: number | null): HTMLElement | null {
  return seconds === null ? null : h('p', { class: 'hint' }, tf('story.asVideo', { n: ltrText(seconds) }));
}
