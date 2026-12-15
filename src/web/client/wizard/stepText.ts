import { clear, h, newId } from '../dom.ts';
import { t, tf, type Key } from '../i18n.ts';
import { select, textArea, textInput } from '../ui.ts';
import { choiceOf, folderName, slugify } from '../../../shared/draft.ts';
import type { TextField } from '../../../shared/text.ts';
import { profileOf, textStatus, type WGroup } from './model.ts';
import { applyAllButton, groupCard, issueText, radios, type Ctx } from './parts.ts';

const LABEL: Record<TextField, Key> = { caption: 'settings.caption', title: 'settings.ytTitle', description: 'settings.description' };

// One text field: Template (pick from profile.yaml) or Free text, with live counters from the plan rules.
function textField(c: Ctx, g: WGroup, index: number, field: TextField): { el: HTMLElement; update: () => void } {
  const choice = choiceOf(g, field);
  const list = profileOf(c.s).templates[field];
  const result = h('div', { class: 'result', dir: 'auto' });
  const counters = h('p', { class: 'counters' });
  const issues = h('ul', { class: 'issues', role: 'alert' });
  const update = () => {
    const st = textStatus(c.s, index, field, c.today);
    result.textContent = st.text === '' ? t('wizard.empty') : st.text;
    result.classList.toggle('is-empty', st.text === '');
    clear(counters);
    st.counters.forEach((k, i) => {
      if (i > 0) counters.append(' · ');
      counters.append(h('span', { class: k.count > k.max ? 'over' : null }, tf(`count.${k.unit}` as Key, { n: k.count, max: k.max })));
    });
    clear(issues);
    for (const i of st.issues) issues.append(h('li', { class: 'field-error' }, issueText(i)));
  };
  let control: HTMLElement;
  if (choice.mode === 'template') {
    const sel = select(list.map((tpl, i) => ({ value: String(i), label: tpl === '' ? t('wizard.empty') : tpl })), String(choice.index));
    sel.setAttribute('dir', 'auto');
    sel.dataset.k = `tpl-${g.key}-${field}`;
    sel.addEventListener('change', () => { choice.index = Number(sel.value); update(); });
    control = sel;
  } else {
    const box = field === 'title' ? textInput(choice.text) : textArea(choice.text, field === 'caption' ? 4 : 6);
    box.dataset.k = `free-${g.key}-${field}`;
    box.addEventListener('input', () => { choice.text = box.value; update(); });
    control = box;
  }
  const controlId = newId();
  control.id = controlId;
  const mode = radios(t('wizard.textMode'), [
    { value: 'template', label: t('wizard.template') }, { value: 'free', label: t('wizard.free') },
  ], choice.mode, (v) => {
    if (v === 'free' && choice.text === '') choice.text = list[choice.index] ?? '';
    choice.mode = v as 'template' | 'free';
    c.rerender();
  }, `mode-${g.key}-${field}`);
  mode.classList.add('seg');
  update();
  const el = h('fieldset', { class: 'group text-field' }, h('legend', { class: 'label' }, t(LABEL[field])), mode,
    h('label', { class: 'label', for: controlId }, choice.mode === 'template' ? t('wizard.pickTemplate') : t('wizard.free')),
    control, h('p', { class: 'label' }, t('wizard.result')), result, counters, issues);
  return { el, update };
}

function slugField(c: Ctx, g: WGroup, updates: (() => void)[]): HTMLElement {
  if (c.s.mode === 'edit') return h('p', { class: 'hint' }, t('wizard.slugFixed'), ' ', h('bdi', null, g.slug || '—'));
  const input = textInput(g.slug, { maxlength: '80', 'data-k': `slug-${g.key}` });
  const id = newId();
  input.id = id;
  const folder = h('p', { class: 'hint', dir: 'ltr' });
  const show = () => { folder.textContent = folderName('YYYY-MM-DD_HHMMSS-NN', g.slug); };
  input.addEventListener('input', () => {
    g.slug = slugify(input.value);
    show();
    for (const u of updates) u();
  });
  input.addEventListener('change', () => { input.value = g.slug; });
  show();
  return h('div', { class: 'field' }, h('label', { class: 'label', for: id }, t('wizard.slug')),
    h('p', { class: 'hint' }, t('wizard.slugHint')), input, folder);
}

export function textStep(c: Ctx): HTMLElement {
  return h('div', null, c.s.groups.map((g, i) => {
    const fields: TextField[] = [...(g.instagram.on ? ['caption' as const] : []), ...(g.youtube.on ? ['title' as const, 'description' as const] : [])];
    const built = fields.map((f) => textField(c, g, i, f));
    return groupCard(c, g, i, slugField(c, g, built.map((b) => b.update)), built.map((b) => b.el), applyAllButton(c, g.key, 'text'));
  }));
}
