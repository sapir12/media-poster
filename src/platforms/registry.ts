import { join } from 'node:path';
import type { Settings } from '../config/settings.ts';
import { FakePlatform } from './fake.ts';
import type { Registry } from './platform.ts';

// Real Instagram and YouTube adapters come in build steps 4 and 5 (DESIGN §17).
// dev.fake_platforms: both platforms use one fake with its state in data/fake-platform.json.
export function registry(settings: Settings): Registry {
  if (!settings.dev.fake_platforms) return () => null;
  const fake = new FakePlatform({ file: join(settings.paths.data, 'fake-platform.json'), quota: 1000 });
  return () => fake;
}
