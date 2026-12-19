import type { DraftGroup } from '../shared/draft.ts';
import type { Profile } from '../config/profile.ts';
import type { Language } from '../config/settings.ts';
import type { Level, Platform, State } from '../store/store.ts';
import type { QueueView as QueueViewT } from '../publish/view.ts';
import type { QuotaUse } from '../platforms/ytQuota.ts';

export type { QuotaUse };

export type { Profile, Language, Level, Platform, State };

export interface PlatformState {
  state: State;
  error: string | null;
  paused: boolean;
  // Post link once published; null before.
  url: string | null;
}

export interface LibraryGroup {
  folder: string;
  id: string | null;
  error: string | null;
  // true: invalid folder name or duplicate group ID; plan ignores the folder.
  broken: boolean;
  platforms: Record<Platform, PlatformState | null>;
  offReasons: Record<Platform, string | null>;
  // Instagram: the image story goes out as a still video of this many seconds (DESIGN §10.1); else null.
  storyVideoSeconds: number | null;
}

export interface LibraryProfile {
  id: string;
  error: string | null;
  groups: LibraryGroup[];
}

export interface GroupFiles {
  readme: string | null;
  configs: Record<Platform, string | null>;
}

export interface ProfileEntry {
  id: string;
  profile: Profile | null;
  error: string | null;
}

export interface GlobalSettings {
  language: Language;
  fit_crop_max: number;
  // settings.yaml instagram.story_images_as_video and instagram.image_video_seconds (DESIGN §10.1).
  story_images_as_video: boolean;
  image_video_seconds: number;
}

export interface ApiErrorBody {
  error: string;
  code: string;
  field?: string;
}

export interface StagedFile {
  name: string;
  size: number;
  kind: 'video' | 'image';
  width: number;
  height: number;
  duration: number;
}

export interface WizardMeta {
  fitCropMax: number;
  imageMaxWidth: number;
  // Seconds of the still video an image story becomes (DESIGN §10.1); null = story_images_as_video is off.
  storyVideoSeconds: number | null;
  // Profiles whose Instagram token uploads video directly (Unified login): only these turn story images into videos.
  igDirect: string[];
  profiles: ProfileEntry[];
}

export type ConfigPreview =
  | { kind: 'config'; text: string }
  | { kind: 'off'; reason: string }
  | { kind: 'invalid'; error: string };

export interface GroupPreview {
  folder: string;
  readme: string;
  configs: Record<Platform, ConfigPreview>;
  // Expected post time per platform (ISO), if the queue has post times.
  nextSlot: Record<Platform, string | null>;
}

export interface SaveLine {
  group: string;
  platform: Platform | null;
  state: string;
  error: string | null;
}

export interface SaveResult {
  folders: string[];
  lines: SaveLine[];
}

export interface EditData {
  profile: string;
  folder: string;
  files: StagedFile[];
  group: DraftGroup;
}

export type { QueueEntry, QueueView } from '../publish/view.ts';

export interface QueueList {
  // A publish run holds the lock: "Post now" is refused.
  busy: boolean;
  retries: number;
  queues: QueueViewT[];
}

// Accounts page: what the browser may see of a saved Instagram token. Never the token itself.
export interface IgAccountView {
  profile: string;
  connected: boolean;
  username: string;
  userId: string;
  tokenTail: string;
  // instagram = API setup with Instagram login (graph.instagram.com); unified = API setup with Unified login
  // (graph.facebook.com, system-user token); null = no token.
  kind: 'instagram' | 'unified' | null;
  host: string;
  // unified: the business portfolio the token belongs to; else ''.
  clientBusinessId: string;
  // Set when Meta refused the token; the Instagram queue is skipped until a new token or a good Test connection.
  invalidSince: string | null;
  savedAt: string | null;
  // instagram: known after the first refresh; null = estimate 60 days from savedAt. unified: always null
  // (the expiry is set in the Meta configuration).
  expiresAt: string | null;
}

// PUT /api/profiles/<id>/instagram/token answer when the token may post to several Instagram accounts:
// the page asks which one, then sends the token again with `account` (the token never comes back).
export interface IgPick {
  pick: { id: string; username: string }[];
}

export interface IgTestResult {
  used: number;
  total: number;
}

// Accounts page: a profile's YouTube connection. Never the refresh token.
export interface YtAccountView {
  profile: string;
  connected: boolean;
  channelId: string;
  channelTitle: string;
  // Set when Google refused the sign-in; the YouTube queue is skipped until Connect or a good Test connection.
  invalidSince: string | null;
  savedAt: string | null;
}

export interface YtOverview {
  // The client ID is not secret; the client secret never leaves the server.
  client: { set: boolean; clientId: string };
  quota: QuotaUse;
  // Uploads (videos.insert bucket) one test upload uses.
  testUploadCost: number;
  profiles: YtAccountView[];
}

export interface YtTestResult {
  channelId: string;
  channelTitle: string;
  quota: QuotaUse;
}

// "Version X available" (DESIGN §19.2). newer = latest is above current.
export interface VersionInfo {
  current: string;
  latest: string | null;
  newer: boolean;
  url: string | null;
}

export interface YtUploadResult {
  videoId: string;
  url: string;
  quota: QuotaUse;
}
