import { get } from '../api.ts';
import { t } from '../i18n.ts';
import { loading } from '../ui.ts';
import type { EditData, WizardMeta } from '../../types.ts';
import { newState, pickProfile } from '../wizard/model.ts';
import { PROFILE_KEY } from '../wizard/stepStart.ts';
import { runWizard } from '../wizard/wizard.ts';

const storyVideoOf = (m: WizardMeta) => ({ seconds: m.storyVideoSeconds, profiles: m.igDirect });

// The New post wizard (DESIGN §13).
export async function newPostScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const meta = await get<WizardMeta>('/api/wizard/meta');
  const s = newState('new', meta.profiles, meta.fitCropMax, meta.imageMaxWidth, storyVideoOf(meta));
  pickProfile(s, localStorage.getItem(PROFILE_KEY));
  runWizard(main, s, { title: t('nav.newPost'), dirty: () => s.order.length > 0 });
}

// #/edit/<profile>/<folder>: the wizard prefilled from the group's README.md. Files fixed; order can change.
export async function editScreen(main: HTMLElement): Promise<void> {
  loading(main);
  const [profile, folder] = location.hash.replace(/^#\/edit\//, '').split('/').map(decodeURIComponent);
  const path = `/api/library/${encodeURIComponent(profile)}/${encodeURIComponent(folder)}/edit`;
  const [meta, data] = await Promise.all([get<WizardMeta>('/api/wizard/meta'), get<EditData>(path)]);
  const s = newState('edit', meta.profiles, meta.fitCropMax, meta.imageMaxWidth, storyVideoOf(meta));
  s.profileId = data.profile;
  s.folder = data.folder;
  for (const f of data.files) s.files[f.name] = f;
  s.order = data.files.map((f) => f.name);
  s.groups = [{ ...data.group, key: s.nextKey++ }];
  const start = JSON.stringify(s.groups);
  runWizard(main, s, { title: t('wizard.editTitle'), subtitle: data.folder, dirty: () => JSON.stringify(s.groups) !== start });
}
