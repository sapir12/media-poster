import { h } from '../dom.ts';
import { t } from '../i18n.ts';
import { button, textArea } from '../ui.ts';

// A list of text items with Add and Remove buttons. At least one item stays.
export function listEditor(items: string[], rows: number): { el: HTMLElement; value: () => string[] } {
  const list = h('div', { class: 'list' });
  const areas: HTMLTextAreaElement[] = [];
  const addItem = (text: string) => {
    const area = textArea(text, rows);
    const row = h('div', { class: 'list-item' }, area);
    row.append(button(t('common.remove'), () => {
      if (areas.length <= 1) return;
      areas.splice(areas.indexOf(area), 1);
      row.remove();
    }));
    areas.push(area);
    list.append(row);
  };
  (items.length ? items : ['']).forEach(addItem);
  const el = h('div', null, list, button(t('common.add'), () => { addItem(''); areas[areas.length - 1].focus(); }));
  return { el, value: () => areas.map((a) => a.value) };
}
