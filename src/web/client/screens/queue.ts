import { call, get } from '../api.ts';
import { folderEl, ltrText } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { lang, t, tf, type Key } from '../i18n.ts';
import { translateMessage } from '../messages.ts';
import { button, confirmDialog, errorText, loading, toast } from '../ui.ts';
import { timeEl } from '../when.ts';
import type { QueueEntry, QueueList, QueueView } from '../../types.ts';
import { stateCell, storyVideoNote } from './states.ts';

const IN_FLIGHT = new Set(['converting', 'uploading', 'processing']);
const REFRESH_MS = 3000;

const enc = encodeURIComponent;
const queuePath = (v: QueueView): string => `/api/queue/${enc(v.profile)}/${v.platform}`;
const groupPath = (v: QueueView, g: QueueEntry): string => `${queuePath(v)}/${enc(g.id)}`;

let dragFrom: { queue: string; index: number } | null = null;

interface Page {
  list: QueueList;
  reload: () => void;
}

function guard(page: Page, fn: () => Promise<void>): () => void {
  return () => {
    fn().then(page.reload, (e: unknown) => {
      toast(errorText(e), true);
      page.reload();
    });
  };
}

async function setOrder(v: QueueView, ids: string[]): Promise<void> {
  await call('PUT', `${queuePath(v)}/order`, { groups: ids });
}

function moved(v: QueueView, from: number, to: number): string[] {
  const ids = v.groups.map((g) => g.id);
  const [id] = ids.splice(from, 1);
  ids.splice(to, 0, id);
  return ids;
}

// Why nothing can post from this queue now, or null.
function stopReason(v: QueueView): string | null {
  if (!v.adapter) return t(v.platform === 'instagram' ? 'queue.noToken' : 'queue.noYoutube');
  return v.blocked ? translateMessage(lang(), v.blocked) : null;
}

function slotLine(v: QueueView): HTMLElement {
  if (!v.adapter) return h('p', { class: 'hint' }, stopReason(v));
  if (v.blocked) return h('p', { class: 'form-error', role: 'alert' }, stopReason(v));
  if (!v.rule) return h('p', { class: 'hint' }, t('queue.noRule'));
  if (v.due) return h('p', null, t('queue.dueNow'), ' ', timeEl(v.due));
  if (v.next) return h('p', null, t('queue.nextTime'), ' ', timeEl(v.next));
  return h('p', { class: 'hint' }, t('queue.noSlot'));
}

function postNow(page: Page, v: QueueView, g: QueueEntry): () => void {
  return guard(page, async () => {
    const body = `${ltrText(g.folder ?? g.id)} · ${t(`platform.${v.platform}` as Key)}\n${t('queue.postNowBody')}`;
    if (!await confirmDialog(t('queue.postNowTitle'), body, t('queue.postNow'))) return;
    await call('POST', `${groupPath(v, g)}/post-now`);
    toast(t('queue.started'));
  });
}

// The buttons stay on one line (td.actions); the table scrolls inside its card.
function actions(page: Page, v: QueueView, g: QueueEntry, i: number): HTMLElement {
  const name = g.folder ?? g.id;
  const busy = IN_FLIGHT.has(g.state);
  const act = (label: string, fn: () => Promise<void>, disabled = false, attrs: Record<string, string> = {}) =>
    h('button', { type: 'button', class: 'btn', disabled, onclick: guard(page, fn), ...attrs }, label);
  return h('td', { class: 'actions' },
    act('↑', () => setOrder(v, moved(v, i, i - 1)), i === 0, { class: 'btn btn-icon', 'aria-label': tf('queue.up', { name }) }),
    act('↓', () => setOrder(v, moved(v, i, i + 1)), i === v.groups.length - 1,
      { class: 'btn btn-icon', 'aria-label': tf('queue.down', { name }) }),
    act(g.paused ? t('queue.unpause') : t('queue.pause'),
      () => call('POST', `${groupPath(v, g)}/pause`, { paused: !g.paused }).then(() => undefined), busy),
    act(t('queue.skip'), async () => {
      await call('POST', `${groupPath(v, g)}/skip`);
      toast(t('queue.skipped'));
    }, busy || i === v.groups.length - 1, { title: t('queue.skipHint') }),
    g.state === 'failed'
      ? act(t('queue.retry'), async () => {
        await call('POST', `${groupPath(v, g)}/retry`);
        toast(t('queue.retried'));
      })
      : h('button', {
        type: 'button', class: 'btn btn-primary', onclick: postNow(page, v, g), title: stopReason(v),
        disabled: page.list.busy || stopReason(v) !== null || g.state !== 'pending' || g.paused,
      }, t('queue.postNow')));
}

function row(page: Page, v: QueueView, g: QueueEntry, i: number): HTMLElement {
  const key = `${v.profile}/${v.platform}`;
  const tr = h('tr', { class: 'queue-row', draggable: 'true' },
    h('td', { class: 'grip', 'aria-hidden': 'true' }, '⋮⋮'),
    h('td', { class: 'folder-cell' }, folderEl(g.folder ?? g.id), storyVideoNote(g.storyVideoSeconds)),
    h('td', null, stateCell({ state: g.state, error: g.error, paused: g.paused, url: null }, null)),
    h('td', null, tf('queue.triesOf', { n: g.attempts, max: page.list.retries })),
    h('td', null, g.at ? timeEl(g.at) : h('span', { class: 'hint' }, t('queue.notPosting'))),
    actions(page, v, g, i));
  tr.addEventListener('dragstart', (e) => {
    dragFrom = { queue: key, index: i };
    e.dataTransfer?.setData('text/plain', g.id);
    tr.classList.add('dragging');
  });
  tr.addEventListener('dragend', () => tr.classList.remove('dragging'));
  tr.addEventListener('dragover', (e) => {
    if (dragFrom?.queue === key) e.preventDefault();
  });
  tr.addEventListener('drop', (e) => {
    e.preventDefault();
    if (dragFrom?.queue !== key || dragFrom.index === i) return;
    const from = dragFrom.index;
    dragFrom = null;
    guard(page, () => setOrder(v, moved(v, from, i)))();
  });
  return tr;
}

function queueCard(page: Page, v: QueueView): HTMLElement {
  const table = v.groups.length === 0
    ? h('p', null, t('queue.empty'))
    : h('div', { class: 'table-scroll' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, ''),
        (['queue.group', 'queue.state', 'queue.tries', 'queue.time', 'queue.actions'] as Key[]).map((k) => h('th', null, t(k))))),
      h('tbody', null, v.groups.map((g, i) => row(page, v, g, i)))));
  return h('section', { class: 'card' },
    h('h2', null, h('bdi', null, v.profile), ' · ', t(`platform.${v.platform}` as Key)),
    slotLine(v), table);
}

export async function queueScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const root = h('div');
  let timer = 0;
  const reload = () => {
    window.clearTimeout(timer);
    get<QueueList>('/api/queue').then((list) => {
      if (root.isConnected) draw(list);
    }, (e: unknown) => toast(errorText(e), true));
  };
  const draw = (list: QueueList) => {
    const page: Page = { list, reload };
    clear(root);
    root.append(h('div', { class: 'page-head' }, h('h1', null, t('nav.queue')), button(t('queue.refresh'), reload)));
    if (list.busy) root.append(h('p', { class: 'card', role: 'status' }, t('queue.busy')));
    if (list.queues.length === 0) root.append(h('p', { class: 'card' }, t('queue.noQueues')));
    else root.append(h('p', { class: 'hint' }, t('queue.dragHint')));
    for (const v of list.queues) root.append(queueCard(page, v));
    const working = list.busy || list.queues.some((v) => v.groups.some((g) => IN_FLIGHT.has(g.state)));
    if (working) timer = window.setTimeout(reload, REFRESH_MS);
  };
  const list = await get<QueueList>('/api/queue');
  clear(main);
  main.append(root);
  draw(list);
}
