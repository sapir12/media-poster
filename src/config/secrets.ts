// data/secrets.json: tokens per profile. Not in git; never sent to the browser (DESIGN §14.1).
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { addSecret, redact } from './redact.ts';

export interface IgSecret {
  token: string;
  user_id: string;
  username: string;
  saved_at: string;
  // From the refresh answer; null = not known yet (a pasted token).
  expires_at: string | null;
  // Set when Meta answered with a token or permission error; the Instagram queue is skipped until cleared.
  invalid_since?: string | null;
}

export interface ProfileSecrets {
  instagram?: IgSecret;
}

export interface SecretsFile {
  version: 1;
  profiles: Record<string, ProfileSecrets>;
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
  for (const p of Object.values(profiles)) if (p.instagram?.token) addSecret(p.instagram.token);
  return { version: 1, profiles };
}

// Temp file (mode 0600 where the OS supports it) + rename; then on Windows the ACL is set to the current user only.
export function writeSecrets(dataDir: string, s: SecretsFile, warn: Warn = consoleWarn): void {
  mkdirSync(dataDir, { recursive: true });
  for (const p of Object.values(s.profiles)) if (p.instagram?.token) addSecret(p.instagram.token);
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
