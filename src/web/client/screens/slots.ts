import { h, newId } from '../dom.ts';
import { t, type Key } from '../i18n.ts';
import { DAYS, DEFAULT_TIMES, slotForm, slotsBody } from '../slotRules.ts';
import { button, checkbox, field, group, numberInput, type FormErrors } from '../ui.ts';
import type { Profile } from '../../types.ts';

function radio(name: string, label: string, checked: boolean): { input: HTMLInputElement; wrap: HTMLElement } {
  const id = newId('r');
  const input = h('input', { type: 'radio', name, id, 'aria-label': label });
  input.checked = checked;
  return { input, wrap: h('span', { class: 'check' }, input, h('label', { for: id }, label)) };
}

function timeList(times: string[]): { el: HTMLElement; value: () => string[] } {
  const list = h('div', { class: 'list' });
  const inputs: HTMLInputElement[] = [];
  const add = (value: string) => {
    const input = h('input', { type: 'time', class: 'input input-short', 'aria-label': t('settings.at') });
    input.value = value;
    const row = h('div', { class: 'list-item' }, input);
    row.append(button(t('common.remove'), () => {
      if (inputs.length <= 1) return;
      inputs.splice(inputs.indexOf(input), 1);
      row.remove();
    }));
    inputs.push(input);
    list.append(row);
  };
  (times.length ? times : DEFAULT_TIMES).forEach(add);
  const el = h('div', null, list, button(t('common.add'), () => { add(DEFAULT_TIMES[0]); inputs[inputs.length - 1].focus(); }));
  return { el, value: () => inputs.map((i) => i.value) };
}

// Slot rule editor (DESIGN §8): every <N>h, or at [HH:MM…] on chosen days.
export function slotsEditor(path: string, slots: Profile['instagram']['slots'], errors: FormErrors): { el: HTMLElement; value: () => unknown } {
  const form = slotForm(slots);
  const name = newId('mode');
  const every = radio(name, t('settings.modeEvery'), form.mode === 'every');
  const at = radio(name, t('settings.modeAt'), form.mode === 'at');
  const hours = numberInput(form.hours, { min: '1', step: '1' });
  const times = timeList(form.times);
  const days = DAYS.map((d) => ({ d, ...checkbox(t(`day.${d}` as Key), form.days.includes(d)) }));

  const everyField = errors.add(`${path}.every`, field(t('settings.every'), hours, t('settings.everyHint')));
  const atGroup = errors.add(`${path}.at`, group(t('settings.at'), h('p', { class: 'hint' }, t('settings.atHint')), times.el));
  const daysGroup = errors.add(`${path}.days`, group(t('settings.days'), h('div', { class: 'row' }, days.map((x) => x.wrap))));
  const atBox = h('div', null, atGroup.wrap, daysGroup.wrap);
  const sync = () => {
    everyField.wrap.hidden = !every.input.checked;
    atBox.hidden = !at.input.checked;
  };
  every.input.addEventListener('change', sync);
  at.input.addEventListener('change', sync);
  sync();

  const box = errors.add(path, group(t('settings.mode'), h('div', { class: 'row' }, every.wrap, at.wrap), everyField.wrap, atBox));
  return {
    el: box.wrap,
    value: () => slotsBody({
      mode: every.input.checked ? 'every' : 'at',
      hours: Number(hours.value),
      times: times.value(),
      days: days.filter((x) => x.input.checked).map((x) => x.d),
    }),
  };
}
