import { call, get } from '../api.ts';
import { folderEl, ltrText } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { t } from '../i18n.ts';
import { button, confirmDialog, dialog, errorText, loading, toast } from '../ui.ts';
import type { GroupFiles, LibraryGroup, LibraryProfile } from '../../types.ts';
import { errorCell, stateCell, storyVideoNote } from './states.ts';

const groupPath = (profile: string, folder: string): string =>
  `/api/library/${encodeURIComponent(profile)}/${encodeURIComponent(folder)}`;

function fileBlock(title: string, text: string | null, dir: 'auto' | 'ltr'): HTMLElement {
  return h('section', { class: 'file' }, h('h3', { dir: 'ltr' }, title),
    h('pre', { class: 'pre', dir }, text ?? t('library.noFile')));
}

async function openGroup(profile: string, folder: string): Promise<void> {
  const files = await get<GroupFiles>(groupPath(profile, folder));
  const d = dialog(ltrText(folder),
    fileBlock('README.md', files.readme, 'auto'),
    fileBlock('.out/instagram.json', files.configs.instagram, 'ltr'),
    fileBlock('.out/youtube.json', files.configs.youtube, 'ltr'));
  d.footer.append(button(t('common.close'), d.close));
}

async function deleteGroup(profile: string, folder: string, refresh: () => void): Promise<void> {
  if (!await confirmDialog(t('library.deleteTitle'), `${ltrText(folder)}\n${t('library.deleteBody')}`, t('library.delete'))) return;
  await call('DELETE', groupPath(profile, folder));
  toast(t('library.deleted'));
  refresh();
}

function guard(fn: () => Promise<void>): () => void {
  return () => { fn().catch((e: unknown) => toast(errorText(e), true)); };
}

const FROZEN = new Set(['converting', 'uploading', 'processing', 'published']);

function editButton(profile: string, g: LibraryGroup): HTMLElement {
  const frozen = Object.values(g.platforms).some((p) => p !== null && FROZEN.has(p.state));
  if (frozen) return h('button', { type: 'button', class: 'btn', disabled: true, title: t('library.frozen') }, t('library.edit'));
  return h('a', { class: 'btn', href: `#/edit/${encodeURIComponent(profile)}/${encodeURIComponent(g.folder)}` }, t('library.edit'));
}

function groupRow(profile: string, g: LibraryGroup, refresh: () => void): HTMLElement {
  const states = g.broken
    ? [h('td', { colspan: 2 }, errorCell(g.error))]
    : [h('td', null, stateCell(g.platforms.instagram, g.offReasons.instagram), storyVideoNote(g.storyVideoSeconds)),
      h('td', null, stateCell(g.platforms.youtube, g.offReasons.youtube))];
  return h('tr', null,
    h('td', { class: 'folder-cell' }, folderEl(g.folder), !g.broken && g.error ? h('p', { class: 'state-error', dir: 'auto' }, g.error) : null),
    states,
    h('td', { class: 'actions' },
      button(t('library.open'), guard(() => openGroup(profile, g.folder))),
      g.broken ? null : editButton(profile, g),
      button(t('library.delete'), guard(() => deleteGroup(profile, g.folder, refresh)), 'btn btn-danger')));
}

function profileSection(p: LibraryProfile, refresh: () => void): HTMLElement {
  const table = p.groups.length === 0
    ? h('p', null, t('library.empty'))
    : h('div', { class: 'table-scroll' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null,
        h('th', null, t('library.group')), h('th', null, t('platform.instagram')),
        h('th', null, t('platform.youtube')), h('th', null, t('library.actions')))),
      h('tbody', null, p.groups.map((g) => groupRow(p.id, g, refresh)))));
  return h('section', { class: 'card' }, h('h2', null, h('bdi', null, p.id)),
    p.error ? h('p', { class: 'form-error', dir: 'auto' }, p.error) : null, table);
}

function draw(main: HTMLElement, profiles: LibraryProfile[]): void {
  clear(main);
  const refresh = () => { void libraryScreen(main); };
  const rescan = button(t('library.rescan'), guard(async () => {
    rescan.disabled = true;
    try {
      draw(main, await call<LibraryProfile[]>('POST', '/api/library/rescan'));
      toast(t('library.rescanned'));
    } finally {
      rescan.disabled = false;
    }
  }), 'btn btn-primary');
  main.append(h('div', { class: 'page-head' }, h('h1', null, t('nav.library')), rescan));
  if (profiles.length === 0) main.append(h('p', { class: 'card' }, t('library.noProfiles')));
  for (const p of profiles) main.append(profileSection(p, refresh));
}

export async function libraryScreen(main: HTMLElement): Promise<void> {
  loading(main);
  draw(main, await get<LibraryProfile[]>('/api/library'));
}
