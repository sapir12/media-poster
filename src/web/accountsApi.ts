// Accounts page API (DESIGN §14.1): paste an Instagram token, test it, disconnect. Tokens never go back to the browser.
// A token is either an Instagram login token (graph.instagram.com) or a Unified login system-user token
// (graph.facebook.com); Save detects which (igDetect) and stores the kind with the token.
import { tokenTail } from '../config/redact.ts';
import { igKind, igSecret, setIgInvalid, setIgSecret, type IgSecret } from '../config/secrets.ts';
import { GRAPH_HOSTS, graphBaseOf, GraphError } from '../platforms/graph.ts';
import { igDetect, igLimit, IgSetupError } from '../platforms/igAccount.ts';
import type { WebContext } from './context.ts';
import { HttpError } from './http.ts';
import { bodyObj } from './input.ts';
import { existingDir } from './paths.ts';
import { listProfiles, saveAccounts } from './profiles.ts';
import type { Req, Router } from './router.ts';
import type { IgAccountView, IgPick, IgTestResult } from './types.ts';

// Token length changes over time (Meta: store it without a fixed maximum); 8 KiB is far above today's tokens.
const TOKEN = /^[\x21-\x7e]{20,8192}$/;
const ACCOUNT = /^\d{1,32}$/;

export function igView(profile: string, s: IgSecret | null): IgAccountView {
  const kind = s ? igKind(s) : null;
  return {
    profile,
    connected: s !== null,
    username: s?.username ?? '',
    userId: s?.user_id ?? '',
    tokenTail: s ? tokenTail(s.token) : '',
    kind,
    host: kind ? GRAPH_HOSTS[kind] : '',
    clientBusinessId: s?.client_business_id ?? '',
    invalidSince: s?.invalid_since ?? null,
    savedAt: s?.saved_at ?? null,
    expiresAt: s?.expires_at ?? null,
  };
}

function graphFail(e: unknown): never {
  if (e instanceof IgSetupError) throw new HttpError(400, e.code, e.message);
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

  // { token, account? }. A token for several Instagram accounts and no `account` → { pick }; nothing saved.
  r.on('PUT', '/api/profiles/:id/instagram/token', async (q): Promise<IgAccountView | IgPick> => {
    const profile = profileOf(q);
    const body = bodyObj(q.body);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!TOKEN.test(token)) throw new HttpError(400, 'badToken', 'token: paste the whole token', 'token');
    const wanted = typeof body.account === 'string' ? body.account.trim() : '';
    if (wanted && !ACCOUNT.test(wanted)) throw new HttpError(400, 'igAccount', 'account: pick one from the list', 'account');
    const conn = await igDetect(token, ctx.graphBases).catch(graphFail);
    if (!wanted && conn.accounts.length > 1) return { pick: conn.accounts };
    const account = wanted ? conn.accounts.find((a) => a.id === wanted) : conn.accounts[0];
    if (!account) throw new HttpError(400, 'igAccount', 'this token cannot post to that Instagram account; pick one from the list', 'account');
    const secret: IgSecret = {
      token, kind: conn.kind, host: GRAPH_HOSTS[conn.kind], user_id: account.id, username: account.username,
      ...(conn.kind === 'unified' ? { client_business_id: conn.clientBusinessId } : {}),
      saved_at: ctx.now().toISOString(), expires_at: null,
    };
    setIgSecret(data(), profile, secret, warn);
    saveAccounts(ctx.media(), profile, { instagram: { account: account.id } });
    ctx.store.logEvent({ profile, platform: 'instagram' }, 'info', `token saved for @${account.username}`);
    return igView(profile, secret);
  });

  r.on('POST', '/api/profiles/:id/instagram/test', async (q): Promise<IgTestResult> => {
    const profile = profileOf(q);
    const s = igSecret(data(), profile);
    if (!s) throw new HttpError(409, 'noToken', 'no Instagram token saved for this profile');
    try {
      const r = await igLimit(s.token, s.user_id, graphBaseOf(igKind(s), ctx.graphBases));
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
