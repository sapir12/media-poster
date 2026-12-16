import { join } from 'node:path';
import { parseSettings, type Settings } from '../config/settings.ts';
import { bodyObj, has } from './input.ts';
import { editYaml, type Edit } from './yamlEdit.ts';
import type { GlobalSettings } from './types.ts';

export const globalSettings = (s: Settings): GlobalSettings => ({
  language: s.language, fit_crop_max: s.fit_crop_max,
  story_images_as_video: s.instagram.story_images_as_video, image_video_seconds: s.instagram.image_video_seconds,
});

export function saveGlobalSettings(home: string, body: unknown): GlobalSettings {
  const b = bodyObj(body);
  const edits: Edit[] = [];
  for (const k of ['language', 'fit_crop_max']) if (has(b, k)) edits.push({ path: [k], value: b[k] });
  for (const k of ['story_images_as_video', 'image_video_seconds']) if (has(b, k)) edits.push({ path: ['instagram', k], value: b[k] });
  const text = editYaml(join(home, 'settings.yaml'), edits, (t) => parseSettings(t, home));
  return globalSettings(parseSettings(text, home));
}
