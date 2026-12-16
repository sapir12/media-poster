import type { Key } from '../i18n.ts';
import { accountsScreen } from './accounts.ts';
import { libraryScreen } from './library.ts';
import { logScreen } from './log.ts';
import { queueScreen } from './queue.ts';
import { editScreen, newPostScreen } from './newPost.ts';
import { settingsScreen } from './settings.ts';
import { setupScreen } from './setup.ts';

export type Screen = (main: HTMLElement) => Promise<void> | void;

// Order = nav order. The first entry is the start page.
// hidden: reached by a link, not shown in the menu.
export const SCREENS: { id: string; label: Key; render: Screen; hidden?: boolean }[] = [
  { id: 'library', label: 'nav.library', render: libraryScreen },
  { id: 'queue', label: 'nav.queue', render: queueScreen },
  { id: 'new', label: 'nav.newPost', render: newPostScreen },
  { id: 'settings', label: 'nav.settings', render: settingsScreen },
  { id: 'setup', label: 'nav.setup', render: setupScreen },
  { id: 'accounts', label: 'nav.accounts', render: accountsScreen },
  { id: 'log', label: 'nav.log', render: logScreen },
  { id: 'edit', label: 'wizard.editTitle', render: editScreen, hidden: true },
];
