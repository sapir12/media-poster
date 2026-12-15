import type { ApiErrorBody } from '../types.ts';

export class ApiError extends Error {
  status: number;
  code: string;
  field: string | null;
  constructor(status: number, body: Partial<ApiErrorBody>) {
    super(body.error ?? body.code ?? 'server');
    this.status = status;
    this.code = body.code ?? 'server';
    this.field = body.field ?? null;
  }
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { code: 'offline', error: 'offline' });
  }
  const json = (await res.json().catch(() => ({}))) as T & Partial<ApiErrorBody>;
  if (res.status === 401 && json.code === 'login') location.href = '/login';
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const get = <T>(path: string): Promise<T> => call<T>('GET', path);
