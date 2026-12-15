// Account calls for the Accounts page and refresh-tokens (DESIGN §14.1).
import { Graph } from './graph.ts';

export interface IgUser {
  user_id: string;
  username: string;
}

export async function igMe(token: string, base?: string): Promise<IgUser> {
  const r = await new Graph({ token, base }).get<{ user_id?: string | number; username?: string }>('me', { fields: 'user_id,username' });
  if (r.user_id === undefined || r.user_id === '') throw new Error('Instagram: /me gave no user_id');
  return { user_id: String(r.user_id), username: String(r.username ?? '') };
}

export async function igLimit(token: string, userId: string, base?: string): Promise<{ used: number; total: number }> {
  const r = await new Graph({ token, base }).get<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(
    `${userId}/content_publishing_limit`, { fields: 'quota_usage,config' });
  const row = r.data?.[0];
  return { used: row?.quota_usage ?? 0, total: row?.config?.quota_total ?? 50 };
}

export async function igRefresh(token: string, base?: string): Promise<{ token: string; expiresIn: number }> {
  const r = await new Graph({ token, base }).refresh<{ access_token?: string; expires_in?: number }>();
  if (!r.access_token) throw new Error('Instagram: refresh gave no token');
  return { token: r.access_token, expiresIn: Number(r.expires_in ?? 0) };
}
