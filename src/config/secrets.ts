// data/secrets.json: tokens per profile. Not in git; never sent to the browser (DESIGN §14.1).
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { addSecret, redact } from './redact.ts';

// instagram: Instagram User token (API setup with Instagram login), graph.instagram.com.
// unified: system-user token (API setup with Unified login), graph.facebook.com (DESIGN §14.1).
export type IgKind = 'instagram' | 'unified';

export interface IgSecret {
  token: string;
  // Missing in files written before Unified login support = 'instagram'.
  kind?: IgKind;
  // API host of the kind, for people reading the file; requests use the host of `kind`.
  host?: string;
  // The Instagram professional account ID used in /{ig-user-id}/… paths.
  user_id: string;
  username: string;
  // unified only: the business portfolio the token belongs to (GET /me?fields=client_business_id).
  client_business_id?: string;
  saved_at: string;
  // From the refresh answer; null = not known (a pasted token; always null for unified: expiry is set in the Meta configuration).
  expires_at: string | null;
  // Set when Meta answered with a token or permission error; the Instagram queue is skipped until cleared.
  invalid_since?: string | null;
}

// YouTube connection of one profile (DESIGN §14.2). The access token (1 h) is never stored.
export interface YtSecret {
  refresh_token: string;
  channel_id: string;
  channel_title: string;
  // The channel's uploads playlist (recovery looks a video up there, §9.1).
  uploads_playlist: string;
  saved_at: string;
  // Set when Google refused the sign-in (invalid_grant, 401); the YouTube queue is skipped until cleared.
  invalid_since?: string | null;
}

// The Google OAuth client (type Desktop app) of this install. One for all profiles.
export interface GoogleClient {
  client_id: string;
  client_secret: string;
  saved_at: string;
}

export interface ProfileSecrets {
  instagram?: IgSecret;
  youtube?: YtSecret;
}

export interface SecretsFile {
  version: 1;
  google?: GoogleClient;
  profiles: Record<string, ProfileSecrets>;
}

// Every secret value in the file goes to the redact list.
function remember(s: SecretsFile): void {
  if (s.google?.client_secret) addSecret(s.google.client_secret);
  for (const p of Object.values(s.profiles)) {
    if (p.instagram?.token) addSecret(p.instagram.token);
    if (p.youtube?.refresh_token) addSecret(p.youtube.refresh_token);
  }
}

// Gives the file to the current Windows user only. Throws on failure.
export type AclRunner = (file: string) => void;

function icacls(file: string): void {
  if (process.platform !== 'win32') return;
  const user = `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`;
  execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { windowsHide: true, stdio: 'pipe', timeout: 15_000 });
}

let aclRunner: AclRunner = icacls;

// Tests: replace the runner; returns the previous one.
export function setAclRunner(fn: AclRunner): AclRunner {
  const prev = aclRunner;
  aclRunner = fn;
  return prev;
}

// Called with a warning text (no token) when the ACL could not be set.
export type Warn = (message: string) => void;
const consoleWarn: Warn = (m) => console.warn(m);

export const secretsPath = (dataDir: string): string => join(dataDir, 'secrets.json');

export function readSecrets(dataDir: string): SecretsFile {
  const file = secretsPath(dataDir);
  if (!existsSync(file)) return { version: 1, profiles: {} };
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<SecretsFile>;
  const profiles = parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {};
  const out: SecretsFile = { version: 1, profiles };
  if (parsed.google && typeof parsed.google === 'object') out.google = parsed.google;
  remember(out);
  return out;
}

// Temp file (mode 0600 where the OS supports it) + rename; then on Windows the ACL is set to the current user only.
export function writeSecrets(dataDir: string, s: SecretsFile, warn: Warn = consoleWarn): void {
  mkdirSync(dataDir, { recursive: true });
  remember(s);
  const file = secretsPath(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(s, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
  try {
    aclRunner(file);
  } catch (e) {
    const detail = String((e as { stderr?: Buffer }).stderr ?? (e as Error).message ?? e).trim().split(/\r?\n/)[0];
    warn(redact(`secrets.json: could not limit access to your Windows user (icacls: ${detail})`));
  }
}

export function igSecret(dataDir: string, profile: string): IgSecret | null {
  return readSecrets(dataDir).profiles[profile]?.instagram ?? null;
}

export const igKind = (s: IgSecret): IgKind => (s.kind === 'unified' ? 'unified' : 'instagram');

// The profile's saved Instagram token uploads video straight to Meta (Unified login: resumable upload, no tunnel).
// An unreadable secrets.json counts as no.
export function igDirectUpload(dataDir: string, profile: string): boolean {
  try {
    const s = igSecret(dataDir, profile);
    return s !== null && igKind(s) === 'unified';
  } catch {
    return false;
  }
}

export function setIgSecret(dataDir: string, profile: string, secret: IgSecret | null, warn?: Warn): void {
  const s = readSecrets(dataDir);
  const entry = { ...s.profiles[profile] };
  if (secret) {
    addSecret(secret.token);
    entry.instagram = secret;
  } else delete entry.instagram;
  if (Object.keys(entry).length === 0) delete s.profiles[profile];
  else s.profiles[profile] = entry;
  writeSecrets(dataDir, s, warn);
}

// Marks or clears the token as invalid; true when something changed.
export function setIgInvalid(dataDir: string, profile: string, at: Date | null, warn?: Warn): boolean {
  const s = igSecret(dataDir, profile);
  if (!s || Boolean(s.invalid_since) === Boolean(at)) return false;
  setIgSecret(dataDir, profile, { ...s, invalid_since: at ? at.toISOString() : null }, warn);
  return true;
}

export function ytSecret(dataDir: string, profile: string): YtSecret | null {
  return readSecrets(dataDir).profiles[profile]?.youtube ?? null;
}

export function setYtSecret(dataDir: string, profile: string, secret: YtSecret | null, warn?: Warn): void {
  const s = readSecrets(dataDir);
  const entry = { ...s.profiles[profile] };
  if (secret) entry.youtube = secret;
  else delete entry.youtube;
  if (Object.keys(entry).length === 0) delete s.profiles[profile];
  else s.profiles[profile] = entry;
  writeSecrets(dataDir, s, warn);
}

// Marks or clears the YouTube sign-in as invalid; true when something changed.
export function setYtInvalid(dataDir: string, profile: string, at: Date | null, warn?: Warn): boolean {
  const s = ytSecret(dataDir, profile);
  if (!s || Boolean(s.invalid_since) === Boolean(at)) return false;
  setYtSecret(dataDir, profile, { ...s, invalid_since: at ? at.toISOString() : null }, warn);
  return true;
}

export function googleClient(dataDir: string): GoogleClient | null {
  return readSecrets(dataDir).google ?? null;
}

export function setGoogleClient(dataDir: string, client: GoogleClient | null, warn?: Warn): void {
  const s = readSecrets(dataDir);
  if (client) s.google = client;
  else delete s.google;
  writeSecrets(dataDir, s, warn);
}
