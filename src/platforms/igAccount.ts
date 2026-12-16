// Account calls for the Accounts page and refresh-tokens (DESIGN §14.1).
import type { IgKind } from '../config/secrets.ts';
import { Graph, GraphError, graphBaseOf, type GraphBases } from './graph.ts';

export interface IgUser {
  user_id: string;
  username: string;
}

// An Instagram professional account a token may post to.
export interface IgAccountChoice {
  id: string;
  username: string;
}

// What a pasted token is: its kind, the business portfolio (unified only, else '') and its accounts (instagram: one).
export interface IgConnection {
  kind: IgKind;
  clientBusinessId: string;
  accounts: IgAccountChoice[];
}

// The token works but cannot be used here. igKind: a Facebook token that is not a system-user token.
// igNoAccount: no Instagram account is shared with the system user.
export class IgSetupError extends Error {
  code: 'igKind' | 'igNoAccount';
  constructor(code: 'igKind' | 'igNoAccount', message: string) {
    super(message);
    this.code = code;
  }
}

export const KIND_TEXT = 'This is a Facebook token, but not a system-user token — generate it in API setup with Unified login';
export const NO_ACCOUNT_TEXT = 'No Instagram account is shared with this token — add the account under Generate access tokens, then generate a new token';

// Codes that mean "this host cannot use the token" (Graph API error handling guide: get a new token).
const NOT_THIS_HOST = new Set([190, 102]);
const MAX_PAGES = 10;

export async function igMe(token: string, base?: string): Promise<IgUser> {
  const r = await new Graph({ token, base }).get<{ user_id?: string | number; username?: string }>('me', { fields: 'user_id,username' });
  if (r.user_id === undefined || r.user_id === '') throw new Error('Instagram: /me gave no user_id');
  return { user_id: String(r.user_id), username: String(r.username ?? '') };
}

interface Page {
  data?: { id?: string | number; username?: string }[];
  paging?: { cursors?: { after?: string }; next?: string };
}

// Unified login: /me is the business integration system user; the Instagram accounts are an edge of it.
async function unified(token: string, base: string): Promise<IgConnection> {
  const g = new Graph({ token, base });
  let me: { client_business_id?: string | number };
  try {
    me = await g.get('me', { fields: 'client_business_id' });
  } catch (e) {
    // 100 = no such field on this node: a Facebook user or Page token.
    if (e instanceof GraphError && e.code === 100) throw new IgSetupError('igKind', KIND_TEXT);
    throw e;
  }
  if (me.client_business_id === undefined || me.client_business_id === '') throw new IgSetupError('igKind', KIND_TEXT);
  const accounts: IgAccountChoice[] = [];
  let after = '';
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await g.get<Page>('me/assigned_instagram_accounts', { fields: 'id,username', ...(after ? { after } : {}) });
    for (const a of r.data ?? []) {
      if (a.id !== undefined && a.id !== '') accounts.push({ id: String(a.id), username: String(a.username ?? '') });
    }
    after = r.paging?.next ? r.paging.cursors?.after ?? '' : '';
    if (!after) break;
  }
  if (accounts.length === 0) throw new IgSetupError('igNoAccount', NO_ACCOUNT_TEXT);
  return { kind: 'unified', clientBusinessId: String(me.client_business_id), accounts };
}

async function instagram(token: string, base: string): Promise<IgConnection> {
  const me = await igMe(token, base);
  return { kind: 'instagram', clientBusinessId: '', accounts: [{ id: me.user_id, username: me.username }] };
}

// Tries the likely host first (Instagram User tokens start with "IG"; anything else is tried as a Unified login
// token first). When that host cannot use the token (190/102), tries the other. Both refuse → the first error.
export async function igDetect(token: string, bases?: GraphBases): Promise<IgConnection> {
  const order: IgKind[] = token.startsWith('IG') ? ['instagram', 'unified'] : ['unified', 'instagram'];
  const attempt = (k: IgKind) => (k === 'unified' ? unified : instagram)(token, graphBaseOf(k, bases));
  const refused = (e: unknown) => e instanceof GraphError && e.code !== null && NOT_THIS_HOST.has(e.code);
  try {
    return await attempt(order[0]);
  } catch (first) {
    if (!refused(first)) throw first;
    try {
      return await attempt(order[1]);
    } catch (second) {
      throw refused(second) ? first : second;
    }
  }
}

export async function igLimit(token: string, userId: string, base?: string): Promise<{ used: number; total: number }> {
  const r = await new Graph({ token, base }).get<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(
    `${userId}/content_publishing_limit`, { fields: 'quota_usage,config' });
  const row = r.data?.[0];
  return { used: row?.quota_usage ?? 0, total: row?.config?.quota_total ?? 50 };
}

// Instagram login tokens only (graph.instagram.com). Unified login tokens are never sent here (refresh.ts).
export async function igRefresh(token: string, base?: string): Promise<{ token: string; expiresIn: number }> {
  const r = await new Graph({ token, base }).refresh<{ access_token?: string; expires_in?: number }>();
  if (!r.access_token) throw new Error('Instagram: refresh gave no token');
  return { token: r.access_token, expiresIn: Number(r.expires_in ?? 0) };
}
