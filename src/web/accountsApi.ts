// Accounts page API (DESIGN §14.1): paste an Instagram token, test it, disconnect. Tokens never go back to the browser.
import { tokenTail } from '../config/redact.ts';
import { igSecret, setIgInvalid, setIgSecret, type IgSecret } from '../config/secrets.ts';
import { GraphError } from '../platforms/graph.ts';
import { igLimit, igMe } from '../platforms/igAccount.ts';
import type { WebContext } from './context.ts';
import { HttpError } from './http.ts';
import { bodyObj } from './input.ts';
import { existingDir } from './paths.ts';
import { listProfiles, saveAccounts } from './profiles.ts';
import type { Req, Router } from './router.ts';
import type { IgAccountView, IgTestResult } from './types.ts';

const TOKEN = /^[\x21-\x7e]{20,2048}$/;

export function igView(profile: string, s: IgSecret | null): IgAccountView {
  return {
    profile,
    connected: s !== null,
    username: s?.username ?? '',
    userId: s?.user_id ?? '',
    tokenTail: s ? tokenTail(s.token) : '',
    invalidSince: s?.invalid_since ?? null,
    savedAt: s?.saved_at ?? null,
    expiresAt: s?.expires_at ?? null,
  };
}

function graphFail(e: unknown): never {
  if (e instanceof GraphError) throw new HttpError(e.auth ? 400 : 502, e.auth ? 'igAuth' : 'instagram', e.message);
  throw e;
}

export function registerAccounts(r: Router, ctx: WebContext): void {
  const data = () => ctx.load().settings.paths.data;
  const warn = (m: string) => ctx.store.logEvent({}, 'warn', m);
  const profileOf = (q: Req): string => {
    existingDir(ctx.media(), q.params[0], 'profile');
    return q.params[0];
  };

  r.on('GET', '/api/accounts/instagram', (): IgAccountView[] =>
    listProfiles(ctx.media()).map((p) => igView(p.id, igSecret(data(), p.id))));

  r.on('PUT', '/api/profiles/:id/instagram/token', async (q) => {
    const profile = profileOf(q);
    const raw = bodyObj(q.body).token;
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!TOKEN.test(token)) throw new HttpError(400, 'badToken', 'token: paste the whole token', 'token');
    const me = await igMe(token, ctx.graphBase).catch(graphFail);
    const secret: IgSecret = {
      token, user_id: me.user_id, username: me.username, saved_at: ctx.now().toISOString(), expires_at: null,
    };
    setIgSecret(data(), profile, secret, warn);
    saveAccounts(ctx.media(), profile, { instagram: { account: me.user_id } });
    ctx.store.logEvent({ profile, platform: 'instagram' }, 'info', `token saved for @${me.username}`);
    return igView(profile, secret);
  });

  r.on('POST', '/api/profiles/:id/instagram/test', async (q): Promise<IgTestResult> => {
    const profile = profileOf(q);
    const s = igSecret(data(), profile);
    if (!s) throw new HttpError(409, 'noToken', 'no Instagram token saved for this profile');
    try {
      const r = await igLimit(s.token, s.user_id, ctx.graphBase);
      if (setIgInvalid(data(), profile, null, warn)) ctx.store.logEvent({ profile, platform: 'instagram' }, 'info', 'token works again');
      return r;
    } catch (e) {
      if (e instanceof GraphError && e.auth) setIgInvalid(data(), profile, ctx.now(), warn);
      return graphFail(e);
    }
  });

  r.on('DELETE', '/api/profiles/:id/instagram/token', (q) => {
    const profile = profileOf(q);
    setIgSecret(data(), profile, null, warn);
    ctx.store.logEvent({ profile, platform: 'instagram' }, 'info', 'token removed');
    return igView(profile, null);
  });
}
