import { h } from '../dom.ts';
import { ltrText } from '../bidi.ts';
import { lang, t, tf, type Key } from '../i18n.ts';
import { translateMessage } from '../messages.ts';
import type { PlatformState } from '../../types.ts';

const TONE: Record<string, string> = {
  invalid: 'bad', failed: 'bad', pending: 'wait', converting: 'busy', uploading: 'busy', processing: 'busy', published: 'good',
};

export function stateCell(s: PlatformState | null, offReason: string | null): HTMLElement {
  if (!s) {
    return h('div', { class: 'state' }, h('span', { class: 'chip chip-off' }, t('state.off')),
      offReason ? h('p', { class: 'off-reason', dir: 'auto' }, translateMessage(lang(), offReason)) : null);
  }
  return h('div', { class: 'state' },
    h('span', { class: `chip chip-${TONE[s.state] ?? 'off'}` }, t(`state.${s.state}` as Key)),
    s.paused ? h('span', { class: 'chip chip-off' }, t('state.paused')) : null,
    s.error ? h('p', { class: 'state-error', dir: 'auto' }, s.error) : null);
}

export function errorCell(error: string | null): HTMLElement {
  return h('div', { class: 'state' }, h('span', { class: 'chip chip-bad' }, t('state.error')),
    error ? h('p', { class: 'state-error', dir: 'auto' }, error) : null);
}

// "Image story posted as a N s video" (DESIGN §10.1), or nothing.
export function storyVideoNote(seconds: number | null): HTMLElement | null {
  return seconds === null ? null : h('p', { class: 'hint' }, tf('story.asVideo', { n: ltrText(seconds) }));
}
