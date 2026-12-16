// Setup page (DESIGN §14): one-time platform setup as a checklist. Each item: what to click, links,
// a field where one applies, Check. State comes from the Accounts APIs; no logic of its own on the server.
import { call, get } from '../api.ts';
import { ltr, ltrText } from '../bidi.ts';
import { clear, h, type Child } from '../dom.ts';
import { t, tf, type Key } from '../i18n.ts';
import { button, errorText, loading, toast } from '../ui.ts';
import type { IgAccountView, ProfileEntry, VersionInfo, YtAccountView, YtOverview } from '../../types.ts';
import { igBlock } from './accounts.ts';
import { googleCard, QuotaView, youtubeBlock, ytError } from './youtube.ts';

type Status = 'done' | 'todo' | 'unknown' | 'optional';

interface Item {
  title: Key;
  steps: string;
  links: string[];
  status: Status;
  note?: Key;
  body?: Child;
  // Runs the real test (or reloads state), then the page redraws.
  check?: () => Promise<void>;
}

const CHIP: Record<Status, [string, Key]> = {
  done: ['chip chip-good', 'guide.done'],
  todo: ['chip chip-off', 'guide.todo'],
  unknown: ['chip chip-wait', 'guide.unknown'],
  optional: ['chip chip-off', 'guide.optional'],
};

const TEMPLATE_URL = 'https://github.com/sapir12/media-poster/blob/main/privacy-template.md';
const DAY_MS = 86_400_000;
// In Testing, Google ends refresh tokens after 7 days (DESIGN §14.2). One that still works later proves "In production".
const TESTING_DAYS = 7;

const works = (v: { connected: boolean; invalidSince: string | null }): boolean => v.connected && !v.invalidSince;

// "A → B → C": each part is isolated in the page direction, so a run of English UI names between
// arrows keeps its order in he/ar (a plain mixed string would reverse adjacent English parts).
function stepsEl(text: string): Child[] {
  const dir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
  return text.split(/ ([←→]) /).map((part, i) => (i % 2 === 1 ? ` ${part} ` : h('bdi', { dir }, part)));
}

function itemEl(n: number, item: Item, redraw: () => void): HTMLElement {
  const [cls, label] = CHIP[item.status];
  const check = item.check
    ? button(t('guide.check'), () => {
      check!.disabled = true;
      item.check!().finally(redraw);
    })
    : null;
  return h('li', { class: 'card setup-item' },
    h('h3', null, h('span', { class: 'setup-n' }, ltr(`${n}.`)), ' ', t(item.title), ' ', h('span', { class: cls }, t(label))),
    h('p', null, stepsEl(item.steps)),
    item.links.length > 0
      ? h('p', { class: 'setup-links' }, item.links.map((u) =>
        h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, ltr(u.replace(/^https:\/\//, '')))))
      : null,
    item.note ? h('p', { class: 'hint' }, t(item.note)) : null,
    item.body ?? null,
    check ? h('p', { class: 'actions' }, check) : null);
}

function section(title: string, items: Item[], start: number, redraw: () => void): HTMLElement {
  return h('section', null, h('h2', null, title),
    h('ol', { class: 'setup-list' }, items.map((it, i) => itemEl(start + i, it, redraw))));
}

// Test connection for each profile; a toast says how many work.
async function runChecks(platform: 'instagram' | 'youtube', ids: string[]): Promise<void> {
  if (ids.length === 0) {
    toast(t('guide.checkNothing'), true);
    return;
  }
  const results = await Promise.allSettled(
    ids.map((id) => call('POST', `/api/profiles/${encodeURIComponent(id)}/${platform}/test`)));
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (!failed) toast(tf('guide.checkOk', { ok: ltrText(ok), total: ltrText(ids.length) }));
  else toast(platform === 'youtube' ? ytError(failed.reason) : errorText(failed.reason), true);
}

const reload = async (): Promise<void> => undefined;

function perProfile(profiles: string[], make: (id: string) => HTMLElement): HTMLElement {
  return h('div', null, profiles.map((id) => h('div', { class: 'setup-profile' }, h('h4', null, h('bdi', null, id)), make(id))));
}

export async function setupScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const [profiles, igs, yt, version] = await Promise.all([
    get<ProfileEntry[]>('/api/profiles'), get<IgAccountView[]>('/api/accounts/instagram'), get<YtOverview>('/api/youtube'),
    get<VersionInfo>('/api/version').catch(() => null),
  ]);
  const redraw = () => { void setupScreen(main); };
  const ids = profiles.filter((p) => p.profile).map((p) => p.id);
  const igOf = (id: string): IgAccountView => igs.find((x) => x.profile === id)
    ?? { profile: id, connected: false, username: '', userId: '', tokenTail: '', invalidSince: null, savedAt: null, expiresAt: null };
  const ytOf = (id: string): YtAccountView => yt.profiles.find((x) => x.profile === id)
    ?? { profile: id, connected: false, channelId: '', channelTitle: '', invalidSince: null, savedAt: null };

  const igSaved = ids.filter((id) => igOf(id).connected);
  const igWorks = igSaved.some((id) => works(igOf(id)));
  const igAll = igSaved.length > 0 && igSaved.every((id) => works(igOf(id)));
  const igTokens = ids.length > 0 && ids.every((id) => igOf(id).connected);
  const ytSaved = ids.filter((id) => ytOf(id).connected);
  const ytWorks = ytSaved.some((id) => works(ytOf(id)));
  const ytAll = ytSaved.length > 0 && ytSaved.every((id) => works(ytOf(id)));
  const ytConnected = ids.length > 0 && ids.every((id) => works(ytOf(id)));
  const nowMs = Date.now();
  const ytOld = ytSaved.some((id) => {
    const v = ytOf(id);
    return works(v) && v.savedAt !== null && nowMs - Date.parse(v.savedAt) >= TESTING_DAYS * DAY_MS;
  });
  const byEvidence = (ok: boolean): Status => (ok ? 'done' : 'unknown');
  const checkIg = () => runChecks('instagram', igSaved);
  const checkYt = () => runChecks('youtube', ytSaved);
  const quota = new QuotaView(yt.quota);

  const start: Item[] = [{
    title: 'guide.profile.title', steps: t('guide.profile.steps'), links: [], status: ids.length > 0 ? 'done' : 'todo',
    body: h('p', null, h('a', { href: '#/settings' }, t('nav.settings'))), check: reload,
  }];
  const instagram: Item[] = [
    { title: 'guide.ig.account.title', steps: t('guide.ig.account.steps'), links: ['https://help.instagram.com/502981923235522'],
      status: byEvidence(igWorks), note: 'guide.byToken', check: checkIg },
    { title: 'guide.ig.app.title', steps: t('guide.ig.app.steps'), links: ['https://developers.facebook.com/apps/'],
      status: byEvidence(igWorks), note: 'guide.byToken', check: checkIg },
    { title: 'guide.ig.tester.title', steps: t('guide.ig.tester.steps'),
      links: ['https://developers.facebook.com/apps/', 'https://www.instagram.com/accounts/manage_access/'],
      status: byEvidence(igWorks), note: 'guide.byToken', check: checkIg },
    { title: 'guide.ig.token.title', steps: t('guide.ig.token.steps'), links: ['https://developers.facebook.com/apps/'],
      status: igTokens ? 'done' : 'todo', body: perProfile(ids, (id) => igBlock(id, igOf(id), redraw)), check: reload },
    { title: 'guide.ig.check.title', steps: t('guide.ig.check.steps'), links: [], status: igAll ? 'done' : 'todo', check: checkIg },
  ];
  const youtube: Item[] = [
    { title: 'guide.yt.project.title', steps: t('guide.yt.project.steps'),
      links: ['https://console.cloud.google.com/projectcreate', 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'],
      status: byEvidence(ytWorks), note: 'guide.byConnect', check: checkYt },
    { title: 'guide.yt.privacy.title', steps: t('guide.yt.privacy.steps'), links: [TEMPLATE_URL, 'https://pages.github.com/'],
      status: 'unknown', note: 'guide.yt.privacy.note' },
    { title: 'guide.yt.consent.title', steps: t('guide.yt.consent.steps'),
      links: ['https://console.cloud.google.com/auth/branding', 'https://console.cloud.google.com/auth/scopes',
        'https://console.cloud.google.com/auth/audience'],
      status: byEvidence(ytOld), note: 'guide.yt.consent.note', check: checkYt },
    { title: 'guide.yt.client.title', steps: t('guide.yt.client.steps'), links: ['https://console.cloud.google.com/auth/clients'],
      status: yt.client.set ? 'done' : 'todo', body: googleCard(yt, quota, redraw), check: reload },
    { title: 'guide.yt.connect.title', steps: t('guide.yt.connect.steps'), links: [],
      status: ytConnected ? 'done' : 'todo', body: perProfile(ids, (id) => youtubeBlock(id, ytOf(id), yt, quota, redraw)), check: reload },
    { title: 'guide.yt.check.title', steps: t('guide.yt.check.steps'), links: [], status: ytAll ? 'done' : 'todo', check: checkYt },
    { title: 'guide.yt.audit.title', steps: tf('guide.yt.audit.steps', { n: ltrText(yt.quota.uploadsMax) }),
      links: ['https://support.google.com/youtube/contact/yt_api_form'], status: 'optional' },
  ];

  clear(main);
  main.append(
    h('h1', null, t('nav.setup')),
    h('p', { class: 'hint' }, t('guide.hint')),
    section(t('guide.start'), start, 1, redraw),
    section(t('platform.instagram'), instagram, 1, redraw),
    section(t('platform.youtube'), youtube, 1, redraw),
    version ? h('p', { class: 'hint' }, tf('guide.version', { version: ltrText(version.current) })) : '');
}
