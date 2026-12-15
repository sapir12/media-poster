import { h } from '../dom.ts';
import { ltr } from '../bidi.ts';
import { t, tf, type Key } from '../i18n.ts';
import { button } from '../ui.ts';
import { canTick, merge, mergeBlock, moveFile, PLATFORMS, platformCell, setPlatform, split, tick, type WGroup } from './model.ts';
import { fileFacts, groupCard, thumb, type Ctx } from './parts.ts';

function platformBox(c: Ctx, g: WGroup, platform: 'instagram' | 'youtube'): HTMLElement {
  const cell = platformCell(c.s, g, platform);
  const input = h('input', {
    type: 'checkbox', disabled: cell.disabled, 'data-k': `on-${g.key}-${platform}`,
    onchange: () => {
      setPlatform(c.s, g, platform, input.checked);
      c.rerender();
    },
  });
  input.checked = cell.checked;
  const reason = cell.reason === null ? null
    : cell.reason === 'notConnected'
      ? h('a', { href: '#/accounts', class: 'off-reason' }, t('wizard.notConnected'))
      : h('p', { class: 'off-reason' }, t(`wizard.${cell.reason}` as Key));
  return h('div', { class: 'state' }, h('label', { class: `check${cell.disabled ? ' is-disabled' : ''}` }, input, t(`platform.${platform}`)), reason);
}

export function platformsStep(c: Ctx): HTMLElement {
  return h('table', { class: 'table' },
    h('thead', null, h('tr', null, h('th', null, t('library.group')),
      PLATFORMS.map((p) => h('th', null, t(`platform.${p}`))))),
    h('tbody', null, c.s.groups.map((g, i) => h('tr', null,
      h('td', null, h('div', { class: 'wiz-head' }, h('div', { class: 'thumbs' }, g.files.slice(0, 4).map((f) => thumb(c, f, 48))),
        h('div', null, h('strong', null, tf('wizard.group', { n: i + 1 })), h('br'),
          ltr(g.files.length > 1 ? `${g.files[0]} +${g.files.length - 1}` : g.files[0])))),
      PLATFORMS.map((p) => h('td', null, platformBox(c, g, p)))))));
}

let dragFrom: { key: number; index: number } | null = null;

function fileList(c: Ctx, g: WGroup): HTMLElement {
  const multi = g.files.length > 1;
  return h('ol', { class: 'file-list' }, g.files.map((name, i) => {
    const li = h('li', { class: 'file-item', draggable: multi ? 'true' : null },
      multi ? h('span', { class: 'grip', 'aria-hidden': 'true' }, '⋮⋮') : null,
      thumb(c, name, 64),
      h('div', { class: 'file-name' }, ltr(name), h('span', { class: 'hint' }, fileFacts(c.s.files[name]))),
      multi ? h('div', { class: 'actions' },
        h('button', {
          type: 'button', class: 'btn btn-icon', disabled: i === 0, 'data-k': `up-${g.key}-${name}`,
          'aria-label': tf('wizard.up', { name }), onclick: () => { moveFile(g, i, i - 1); c.rerender(); },
        }, '↑'),
        h('button', {
          type: 'button', class: 'btn btn-icon', disabled: i === g.files.length - 1, 'data-k': `down-${g.key}-${name}`,
          'aria-label': tf('wizard.down', { name }), onclick: () => { moveFile(g, i, i + 1); c.rerender(); },
        }, '↓')) : null);
    if (multi) {
      li.addEventListener('dragstart', (e) => {
        dragFrom = { key: g.key, index: i };
        e.dataTransfer?.setData('text/plain', name);
        li.classList.add('dragging');
      });
      li.addEventListener('dragend', () => li.classList.remove('dragging'));
      li.addEventListener('dragover', (e) => {
        if (dragFrom?.key === g.key) e.preventDefault();
      });
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        if (dragFrom?.key !== g.key) return;
        moveFile(g, dragFrom.index, i);
        dragFrom = null;
        c.rerender();
      });
    }
    return li;
  }));
}

function mergeBar(c: Ctx): HTMLElement {
  const block = mergeBlock(c.s);
  const go = h('button', {
    type: 'button', class: 'btn btn-primary', disabled: block !== null, 'data-k': 'merge',
    onclick: () => { merge(c.s); c.rerender(); },
  }, t('wizard.merge'));
  return h('div', { class: 'merge-bar' }, go,
    h('div', null, h('p', { class: 'hint' }, t('wizard.mergeHint')),
      block && c.s.ticked.length > 0 ? h('p', { class: 'off-reason', role: 'status' }, t(`wizard.${block}`)) : null));
}

export function groupsStep(c: Ctx): HTMLElement {
  const s = c.s;
  const edit = s.mode === 'edit';
  const cards = s.groups.map((g, i) => {
    const label = tf('wizard.group', { n: i + 1 });
    const box = h('input', {
      type: 'checkbox', 'data-k': `tick-${g.key}`, disabled: !canTick(g),
      onchange: () => {
        tick(s, g, box.checked);
        c.rerender();
      },
    });
    box.checked = s.ticked.includes(g.key);
    return groupCard(c, g, i,
      edit ? null : h('div', { class: 'state' },
        h('label', { class: `check${canTick(g) ? '' : ' is-disabled'}` }, box, tf('wizard.select', { name: label })),
        canTick(g) ? null : h('p', { class: 'off-reason' }, t('wizard.tickNeedsIg'))),
      fileList(c, g),
      !edit && g.files.length > 1
        ? button(t('wizard.split'), () => { split(s, g.key); c.rerender(); })
        : null);
  });
  const anyMulti = s.groups.some((g) => g.files.length > 1);
  return h('div', null,
    edit ? h('p', { class: 'hint' }, t('wizard.editFixed')) : mergeBar(c),
    anyMulti ? h('p', { class: 'hint' }, t('wizard.dragHint')) : null,
    cards);
}
