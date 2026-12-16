// `refresh-tokens` (DESIGN §11, §14.1): refresh each Instagram login token that is at least 24 h old.
// Unified login (system-user) tokens are skipped: their expiry is set in the Meta configuration, and Meta's
// token management API needs the app secret, which this app does not store.
import { addSecret } from '../config/redact.ts';
import { igKind, readSecrets, setIgInvalid, setIgSecret } from '../config/secrets.ts';
import { GraphError, graphBaseOf, type GraphBases } from './graph.ts';
import type { Level, Store } from '../store/store.ts';
import { igRefresh } from './igAccount.ts';

export const MIN_AGE_MS = 24 * 3_600_000;

export interface RefreshOptions {
  dataDir: string;
  // Tests: a local fake per token kind.
  graphBases?: GraphBases;
  now: () => Date;
  print: (line: string) => void;
  store?: Store;
}

export type RefreshResult = { profile: string; result: 'refreshed' | 'young' | 'unified' | 'failed'; message: string };

export const UNIFIED_SKIP = 'token refresh skipped: Unified login token (expiry set in your Meta configuration)';

export async function refreshTokens(o: RefreshOptions): Promise<RefreshResult[]> {
  const out: RefreshResult[] = [];
  const note = (profile: string, result: RefreshResult['result'], level: Level, message: string) => {
    out.push({ profile, result, message });
    o.print(`${profile}  instagram  ${message}`);
    if (result === 'refreshed' || result === 'failed') o.store?.logEvent({ profile, platform: 'instagram' }, level, message);
  };
  const warn = (m: string) => {
    o.print(m);
    o.store?.logEvent({}, 'warn', m);
  };
  for (const [profile, entry] of Object.entries(readSecrets(o.dataDir).profiles)) {
    const s = entry.instagram;
    if (!s) continue;
    if (igKind(s) === 'unified') {
      note(profile, 'unified', 'info', UNIFIED_SKIP);
      continue;
    }
    const now = o.now();
    if (now.getTime() - Date.parse(s.saved_at) < MIN_AGE_MS) {
      note(profile, 'young', 'info', 'token refresh skipped: younger than 24 h');
      continue;
    }
    try {
      const r = await igRefresh(s.token, graphBaseOf('instagram', o.graphBases));
      addSecret(r.token);
      const expires = r.expiresIn > 0 ? new Date(now.getTime() + r.expiresIn * 1000).toISOString() : null;
      setIgSecret(o.dataDir, profile, { ...s, token: r.token, saved_at: now.toISOString(), expires_at: expires, invalid_since: null }, warn);
      note(profile, 'refreshed', 'info', `token refreshed; expires ${expires ?? 'unknown'}`);
    } catch (e) {
      if (e instanceof GraphError && e.auth) setIgInvalid(o.dataDir, profile, now, warn);
      note(profile, 'failed', 'error', `token refresh failed: ${(e as Error).message}`);
    }
  }
  if (out.length === 0) o.print('no Instagram tokens saved');
  return out;
}
