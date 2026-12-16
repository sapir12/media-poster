import { get } from './api.ts';
import { ltrText } from './bidi.ts';
import { clear, h } from './dom.ts';
import { t, tf } from './i18n.ts';
import { leave, leaveBlocked } from './leave.ts';
import { SCREENS } from './screens/index.ts';
import { confirmDialog, errorText } from './ui.ts';
import type { VersionInfo } from '../types.ts';

function current(): string {
  const id = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return SCREENS.some((s) => s.id === id) ? id : SCREENS[0].id;
}

function renderNav(active: string): void {
  const nav = document.getElementById('nav')!;
  clear(nav);
  for (const s of SCREENS) {
    if (s.hidden) continue;
    nav.append(h('a', { href: `#/${s.id}`, class: 'nav-link', 'aria-current': s.id === active ? 'page' : null }, t(s.label)));
  }
}

async function render(): Promise<void> {
  const id = current();
  renderNav(id);
  const main = document.getElementById('main')!;
  const screen = SCREENS.find((s) => s.id === id)!;
  document.title = `${t(screen.label)} · ${t('app.title')}`;
  try {
    await screen.render(main);
  } catch (e) {
    clear(main);
    main.append(h('p', { class: 'form-error', role: 'alert' }, errorText(e)));
  }
}

let shown = location.hash;

window.addEventListener('hashchange', () => {
  const target = location.hash;
  if (target === shown) return;
  if (leaveBlocked()) {
    history.replaceState(null, '', `${location.pathname}${shown}`);
    void confirmDialog(t('wizard.leaveTitle'), t('wizard.leaveBody'), t('wizard.leave')).then((ok) => {
      if (!ok) return;
      leave();
      location.hash = target;
    });
    return;
  }
  leave();
  shown = target;
  void render();
});

void render();

// "Version X available" (checked by the server at most once a day). Offline: nothing shown.
get<VersionInfo>('/api/version').then((v) => {
  if (!v.newer || !v.latest) return;
  const box = document.getElementById('update')!;
  const label = tf('version.available', { version: ltrText(v.latest) });
  box.append(v.url ? h('a', { href: v.url, target: '_blank', rel: 'noopener noreferrer' }, label) : label);
  box.hidden = false;
}).catch(() => undefined);
