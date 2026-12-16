import { h, type Child } from './dom.ts';

// Numbers with ×, %, units, file and folder names keep left-to-right order inside he/ar text.
const LRI = '⁦';
const PDI = '⁩';

export const ltrText = (s: string | number): string => `${LRI}${s}${PDI}`;

const GROUP_ID = /^((?:LIVE(?:-IG|-YT)?_)?\d{4}-\d{2}-\d{2}_\d{6}-\d{2})(.*)$/u;

// Splits a folder name so a line break can fall only before the slug.
export function folderParts(name: string): [string, string] {
  const m = GROUP_ID.exec(name);
  return m ? [m[1], m[2]] : [name, ''];
}

export function ltr(s: string | number): HTMLElement {
  return h('bdi', { dir: 'ltr' }, String(s));
}

// "A → B → C": each part is isolated in the page direction, so a run of English UI names between
// arrows keeps its order in he/ar (a plain mixed string would reverse adjacent English parts).
export function stepsEl(text: string): Child[] {
  const dir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
  return text.split(/ ([←→]) /).map((part, i) => (i % 2 === 1 ? ` ${part} ` : h('bdi', { dir }, part)));
}

export function folderEl(name: string): HTMLElement {
  const [id, rest] = folderParts(name);
  return h('bdi', { dir: 'ltr', class: 'folder' }, h('span', { class: 'nowrap' }, id), rest ? h('wbr') : null, rest);
}
