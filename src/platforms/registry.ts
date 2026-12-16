import { join } from 'node:path';
import { googleClient, igKind, igSecret, setIgInvalid, setYtInvalid, ytSecret, type Warn } from '../config/secrets.ts';
import type { Settings } from '../config/settings.ts';
import { processExposer, type Exposer } from '../pub/expose.ts';
import { localZone } from '../publish/time.ts';
import type { Store } from '../store/store.ts';
import { FakePlatform } from './fake.ts';
import { googleUrls } from './google.ts';
import { graphBaseOf, type GraphBases } from './graph.ts';
import { InstagramAdapter } from './instagram.ts';
import type { Registry } from './platform.ts';
import { YouTubeAdapter } from './youtube.ts';
import { QuotaLedger } from './ytQuota.ts';

export interface RegistryOptions {
  // Graph API base URL per token kind (tests: a local fake).
  graphBases?: GraphBases;
  exposer?: Exposer;
  sleep?: (ms: number) => Promise<void>;
  childPollMs?: number;
  // A secrets.json warning (no token text), e.g. an event row.
  warn?: Warn;
  // Google base URL (tests: a local fake serves OAuth and YouTube).
  googleBase?: string;
  // Holds the YouTube quota ledger; null = nothing counted (dry run).
  store?: Store | null;
  tz?: string;
  now?: () => Date;
  // rupload.facebook.com for resumable Instagram video uploads (tests: a local fake).
  ruploadBase?: string;
  // YouTube upload chunk size (tests: 256 KiB).
  ytChunkBytes?: number;
}

export function youtubeAdapter(settings: Settings, profile: string, o: RegistryOptions = {}): YouTubeAdapter | null {
  const data = settings.paths.data;
  const secret = ytSecret(data, profile);
  const client = googleClient(data);
  if (!secret || !client) return null;
  const now = o.now ?? (() => new Date());
  return new YouTubeAdapter({
    api: {
      urls: googleUrls(o.googleBase), client, refreshToken: secret.refresh_token, sleep: o.sleep, now: () => now().getTime(),
      onAuth: () => { setYtInvalid(data, profile, now(), o.warn); },
    },
    channelId: secret.channel_id,
    uploadsPlaylist: secret.uploads_playlist,
    ledger: new QuotaLedger(o.store ?? null, settings.youtube, now),
    tz: o.tz ?? localZone(),
    invalidSince: secret.invalid_since ?? null,
    chunkBytes: o.ytChunkBytes,
    now,
  });
}

// dev.fake_platforms: both platforms use one fake with its state in data/fake-platform.json.
// Instagram: the real adapter when the profile has a saved token, on the host of the token's kind
// (graph.instagram.com or graph.facebook.com). YouTube: when the profile is connected
// (refresh token in secrets.json) and the Google client is saved.
export function registry(settings: Settings, o: RegistryOptions = {}): Registry {
  if (settings.dev.fake_platforms) {
    const fake = new FakePlatform({ file: join(settings.paths.data, 'fake-platform.json'), quota: 1000 });
    return () => fake;
  }
  return (platform, profile) => {
    if (platform === 'youtube') return youtubeAdapter(settings, profile, o);
    const secret = igSecret(settings.paths.data, profile);
    if (!secret) return null;
    const kind = igKind(secret);
    return new InstagramAdapter({
      graph: {
        token: secret.token, base: graphBaseOf(kind, o.graphBases), sleep: o.sleep,
        onAuth: () => { setIgInvalid(settings.paths.data, profile, new Date(), o.warn); },
      },
      userId: secret.user_id,
      invalidSince: secret.invalid_since ?? null,
      exposer: o.exposer ?? processExposer(settings),
      sleep: o.sleep,
      childPollMs: o.childPollMs,
      // Meta documents resumable upload for Unified (and Facebook) login only (DESIGN §18).
      resumable: kind === 'unified',
      ruploadBase: o.ruploadBase,
    });
  };
}
