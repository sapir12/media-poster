import { ApiError } from './api.ts';
import { clear, h, newId, type Child } from './dom.ts';
import { hasKey, t } from './i18n.ts';

let toastTimer = 0;

export function toast(text: string, bad = false): void {
  const box = document.getElementById('toast')!;
  box.textContent = text;
  box.className = `toast show${bad ? ' toast-bad' : ''}`;
  box.setAttribute('role', bad ? 'alert' : 'status');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { box.className = 'toast'; }, 6000);
}

export function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('err.server');
  const key = `err.${e.code}`;
  if (e.code === 'invalid') return `${t('err.invalid')} ${e.message}`;
  if (e.code === 'unreadable') return `${t('err.unreadable')} ${e.message}`;
  return hasKey(key) ? t(key) : e.message;
}

export function textInput(value: string, attrs: Record<string, string> = {}): HTMLInputElement {
  const el = h('input', { type: 'text', class: 'input', autocomplete: 'off', ...attrs, dir: 'auto' });
  el.value = value;
  return el;
}

export function textArea(value: string, rows = 2): HTMLTextAreaElement {
  const el = h('textarea', { class: 'input', dir: 'auto', rows });
  el.value = value;
  return el;
}

export function numberInput(value: number, attrs: Record<string, string> = {}): HTMLInputElement {
  const el = h('input', { type: 'number', class: 'input input-short', ...attrs });
  el.value = String(value);
  return el;
}

export function select(options: { value: string; label: string }[], value: string): HTMLSelectElement {
  const el = h('select', { class: 'input' }, options.map((o) => h('option', { value: o.value }, o.label)));
  el.value = value;
  return el;
}

export function checkbox(label: string, checked: boolean): { wrap: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  return { wrap: h('label', { class: 'check' }, input, label), input };
}

export interface FieldBox {
  wrap: HTMLElement;
  focus: () => void;
  setError: (text: string | null) => void;
}

export function field(label: string, control: HTMLElement, hint?: string): FieldBox {
  const cid = control.id || newId();
  control.id = cid;
  const error = h('p', { class: 'field-error', id: `${cid}-err`, role: 'alert', hidden: true });
  const wrap = h('div', { class: 'field' },
    h('label', { class: 'label', for: cid }, label),
    hint ? h('p', { class: 'hint' }, hint) : null,
    control, error);
  return {
    wrap,
    focus: () => control.focus(),
    setError: (text) => {
      error.textContent = text ?? '';
      error.hidden = !text;
      if (text) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    },
  };
}

export function group(legend: string, ...children: Child[]): FieldBox {
  const error = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const wrap = h('fieldset', { class: 'group' }, h('legend', { class: 'label' }, legend), children, error);
  return {
    wrap,
    focus: () => wrap.querySelector<HTMLElement>('input, select, textarea, button')?.focus(),
    setError: (text) => {
      error.textContent = text ?? '';
      error.hidden = !text;
    },
  };
}

// Maps server field paths (e.g. "instagram.slots.at[1]") to the nearest registered field.
export class FormErrors {
  private fields = new Map<string, FieldBox>();
  private box: HTMLElement;

  constructor(box: HTMLElement) {
    this.box = box;
  }

  add(path: string, f: FieldBox): FieldBox {
    this.fields.set(path, f);
    return f;
  }

  clear(): void {
    for (const f of this.fields.values()) f.setError(null);
    this.box.hidden = true;
    this.box.textContent = '';
  }

  private find(path: string): FieldBox | undefined {
    const parts = path.replace(/\[\d+\]/g, '').split('.');
    for (let n = parts.length; n > 0; n--) {
      const hit = this.fields.get(parts.slice(0, n).join('.'));
      if (hit) return hit;
    }
    return undefined;
  }

  show(e: unknown): void {
    this.clear();
    const target = e instanceof ApiError && e.field ? this.find(e.field) : undefined;
    if (target) {
      target.setError(errorText(e));
      target.focus();
    } else {
      this.box.hidden = false;
      this.box.textContent = errorText(e);
    }
  }
}

export function errorBox(): HTMLElement {
  return h('p', { class: 'form-error', role: 'alert', hidden: true });
}

export function card(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card' }, h('h2', null, title), children);
}

export function dialog(title: string, ...children: Child[]): { el: HTMLDialogElement; footer: HTMLElement; close: () => void } {
  const footer = h('div', { class: 'dialog-footer' });
  const el = h('dialog', { class: 'dialog' }, h('h2', null, title), h('div', { class: 'dialog-body' }, children), footer);
  const close = () => { el.close(); el.remove(); };
  el.addEventListener('close', () => el.remove());
  document.body.appendChild(el);
  el.showModal();
  return { el, footer, close };
}

export function confirmDialog(title: string, body: string, goLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const d = dialog(title, h('p', null, body));
    const keep = h('button', { type: 'button', class: 'btn', onclick: () => { d.close(); resolve(false); } }, t('common.cancel'));
    const go = h('button', { type: 'button', class: 'btn btn-danger', onclick: () => { d.close(); resolve(true); } }, goLabel);
    d.el.addEventListener('cancel', () => resolve(false));
    d.footer.append(keep, go);
    keep.focus();
  });
}

export function button(label: string, onclick: () => void, cls = 'btn'): HTMLButtonElement {
  return h('button', { type: 'button', class: cls, onclick }, label);
}

export function loading(main: HTMLElement): void {
  clear(main);
  main.append(h('p', null, t('common.loading')));
}
