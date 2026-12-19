import { get } from '../api.ts';
import { folderEl } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { lang, t, type Key } from '../i18n.ts';
import { linkify } from '../links.ts';
import { translateMessage } from '../messages.ts';
import { field, loading, select } from '../ui.ts';
import type { ProfileEntry } from '../../types.ts';
import type { EventRow } from '../../../store/store.ts';

const PLATFORMS = ['instagram', 'youtube'] as const;
const LEVELS = ['info', 'warn', 'error'] as const;

const withAll = (options: { value: string; label: string }[]) => [{ value: '', label: t('common.all') }, ...options];

function table(rows: EventRow[]): HTMLElement {
  if (rows.length === 0) return h('p', null, t('log.empty'));
  const fmt = new Intl.DateTimeFormat(lang(), { dateStyle: 'short', timeStyle: 'medium' });
  return h('table', { class: 'table' },
    h('thead', null, h('tr', null, (['log.at', 'log.profile', 'log.group', 'log.platform', 'log.level', 'log.message'] as Key[])
      .map((k) => h('th', null, t(k))))),
    h('tbody', null, rows.map((r) => h('tr', { class: `level-${r.level}` },
      h('td', null, h('bdi', null, fmt.format(new Date(r.at)))),
      h('td', null, h('bdi', null, r.profile ?? '')),
      h('td', null, r.group_id ? folderEl(r.group_id) : ''),
      h('td', null, r.platform ? t(`platform.${r.platform}` as Key) : ''),
      h('td', null, t(`level.${r.level}` as Key)),
      h('td', { dir: 'auto' }, linkify(translateMessage(lang(), r.message)))))));
}

export async function logScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const profiles = await get<ProfileEntry[]>('/api/profiles');
  const profile = select(withAll(profiles.map((p) => ({ value: p.id, label: p.id }))), '');
  const platform = select(withAll(PLATFORMS.map((p) => ({ value: p, label: t(`platform.${p}` as Key) }))), '');
  const level = select(withAll(LEVELS.map((l) => ({ value: l, label: t(`level.${l}` as Key) }))), '');
  const out = h('div');
  const load = async () => {
    const q = new URLSearchParams({ profile: profile.value, platform: platform.value, level: level.value });
    const rows = await get<EventRow[]>(`/api/events?${q}`);
    clear(out);
    out.append(table(rows));
  };
  for (const s of [profile, platform, level]) s.addEventListener('change', () => { void load(); });
  clear(main);
  main.append(h('h1', null, t('nav.log')),
    h('div', { class: 'card filters' },
      field(t('log.profile'), profile).wrap, field(t('log.platform'), platform).wrap, field(t('log.level'), level).wrap),
    out);
  await load();
}
