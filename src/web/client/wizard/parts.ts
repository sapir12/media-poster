import { h, newId, type Child } from '../dom.ts';
import { ltr, ltrText } from '../bidi.ts';
import { t, tf, type Key } from '../i18n.ts';
import { button, toast } from '../ui.ts';
import type { DraftGroup } from '../../../shared/draft.ts';
import type { TextIssue } from '../../../shared/text.ts';
import type { StagedFile } from '../../types.ts';
import { applyToAll, type ApplyStep, type StepProblem, type WizardState } from './model.ts';

export interface FrameSpec {
  fit: 'crop' | 'pad' | 'none';
  w: number;
  h: number;
}

export interface Ctx {
  s: WizardState;
  today: Date;
  rerender: () => void;
  frameUrl: (name: string, spec?: FrameSpec) => string;
  ensureBatch: () => Promise<string>;
  // Edit: thumbnails uploaded in this session (still in the upload batch).
  staged: Set<string>;
}

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
  hint?: string;
}

// A radio group. key makes focus come back to the same option after a redraw.
export function radios(legend: string, options: Option[], value: string, onChange: (v: string) => void, key: string): HTMLElement {
  const name = newId('r');
  return h('fieldset', { class: 'group radios' }, h('legend', { class: 'label' }, legend),
    options.map((o) => {
      const input = h('input', {
        type: 'radio', name, value: o.value, disabled: o.disabled, 'data-k': `${key}-${o.value}`,
        onchange: () => onChange(o.value),
      });
      input.checked = o.value === value;
      return h('label', { class: `check${o.disabled ? ' is-disabled' : ''}` }, input, h('span', null, o.label),
        o.hint ? h('span', { class: 'hint inline' }, o.hint) : null);
    }));
}

export function seconds(n: number): string {
  return tf('wizard.seconds', { n: ltrText(Math.round(n * 10) / 10) });
}

export function fileFacts(f: StagedFile | undefined): string {
  if (!f) return '';
  const kind = f.kind === 'video' ? t('wizard.video') : t('wizard.image');
  const size = ltrText(`${f.width}×${f.height}`);
  return f.kind === 'video' ? `${kind} · ${size} · ${seconds(f.duration)}` : `${kind} · ${size}`;
}

export function thumb(c: Ctx, name: string, width = 72): HTMLElement {
  const img = h('img', { src: c.frameUrl(name), alt: '', width, loading: 'lazy', class: 'thumb' });
  img.addEventListener('error', () => img.replaceWith(h('span', { class: 'thumb thumb-none' }, t('wizard.noPreview'))));
  return img;
}

export function groupTitle(c: Ctx, g: DraftGroup, index: number): HTMLElement {
  const first = g.files[0];
  return h('div', { class: 'wiz-head' },
    h('div', { class: 'thumbs' }, g.files.slice(0, 4).map((f) => thumb(c, f, 48))),
    h('h3', null, tf('wizard.group', { n: index + 1 }), ' · ',
      ltr(g.files.length > 1 ? `${first} +${g.files.length - 1}` : first)));
}

export function groupCard(c: Ctx, g: DraftGroup, index: number, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card wiz-group' }, groupTitle(c, g, index), children);
}

export function applyAllButton(c: Ctx, key: number, step: ApplyStep): HTMLElement | null {
  if (c.s.groups.length < 2) return null;
  return h('div', { class: 'apply-all' }, button(t('wizard.applyAll'), () => {
    toast(tf('wizard.applied', { n: applyToAll(c.s, key, step) }));
    c.rerender();
  }));
}

export function issueText(i: TextIssue): string {
  return 'count' in i ? tf(`issue.${i.code}`, { n: i.count, max: i.max }) : t(`issue.${i.code}`);
}

export function problemText(p: StepProblem): string {
  const what = p.code === 'text' && p.issue ? issueText(p.issue) : t(`rule.${p.code}` as Key) ?? p.code;
  return p.group >= 0 ? `${tf('wizard.group', { n: p.group + 1 })}: ${what}` : what;
}
