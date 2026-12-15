import { join } from 'node:path';
import { igSecret, setIgInvalid, type Warn } from '../config/secrets.ts';
import type { Settings } from '../config/settings.ts';
import { processExposer, type Exposer } from '../pub/expose.ts';
import { FakePlatform } from './fake.ts';
import { InstagramAdapter } from './instagram.ts';
import type { Registry } from './platform.ts';

export interface RegistryOptions {
  // Graph API base URL (tests: a local fake).
  graphBase?: string;
  exposer?: Exposer;
  sleep?: (ms: number) => Promise<void>;
  childPollMs?: number;
  // A secrets.json warning (no token text), e.g. an event row.
  warn?: Warn;
}

// dev.fake_platforms: both platforms use one fake with its state in data/fake-platform.json.
// Instagram: the real adapter when the profile has a saved token. YouTube comes in build step 5 (DESIGN §17).
export function registry(settings: Settings, o: RegistryOptions = {}): Registry {
  if (settings.dev.fake_platforms) {
    const fake = new FakePlatform({ file: join(settings.paths.data, 'fake-platform.json'), quota: 1000 });
    return () => fake;
  }
  return (platform, profile) => {
    if (platform !== 'instagram') return null;
    const secret = igSecret(settings.paths.data, profile);
    if (!secret) return null;
    return new InstagramAdapter({
      graph: {
        token: secret.token, base: o.graphBase, sleep: o.sleep,
        onAuth: () => { setIgInvalid(settings.paths.data, profile, new Date(), o.warn); },
      },
      userId: secret.user_id,
      invalidSince: secret.invalid_since ?? null,
      exposer: o.exposer ?? processExposer(settings),
      sleep: o.sleep,
      childPollMs: o.childPollMs,
    });
  };
}
