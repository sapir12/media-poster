// Instagram API with Instagram Login: graph.instagram.com. The token goes in the Authorization header,
// never in a URL, except for refresh_access_token, which takes it as a query parameter only.
import { redact } from '../config/redact.ts';
import type { Hold } from './platform.ts';

export const GRAPH_VERSION = 'v27.0';
export const GRAPH_BASE = 'https://graph.instagram.com';
export const AUTH_TEXT = 'Instagram token invalid or expired — paste a new token in Accounts';
export const INVALID_TEXT = 'Instagram token invalid — paste a new token in Accounts';

const RATE_CODES = new Set([4, 9, 17, 32, 613, 80002]);
const TRANSIENT_CODES = new Set([1, 2, -1, -2]);
const TIMEOUT_MS = 60_000;
const NETWORK_RETRY_MS = 2_000;

export class GraphError extends Error {
  code: number | null;
  // Rate limits and temporary errors: a later run may succeed with no change.
  retryable: boolean;
  auth: boolean;
  // Not counted as an attempt (platform.ts Hold).
  hold: Hold | null;
  constructor(message: string, code: number | null, retryable: boolean, auth = false) {
    super(redact(message));
    this.code = code;
    this.retryable = retryable;
    this.auth = auth;
    this.hold = auth ? 'auth' : retryable && code !== null && RATE_CODES.has(code) ? 'rate' : null;
  }
}

interface MetaError {
  code?: number;
  error_subcode?: number;
  message?: string;
  error_user_msg?: string;
  is_transient?: boolean;
}

export function toGraphError(e: MetaError): GraphError {
  const code = typeof e.code === 'number' ? e.code : null;
  const sub = e.error_subcode ? `/${e.error_subcode}` : '';
  const text = (e.error_user_msg || e.message || 'unknown error').trim();
  if (code === 190) return new GraphError(AUTH_TEXT, code, false, true);
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    return new GraphError(`Instagram permission missing (${code}${sub}): ${text} — paste a new token in Accounts`, code, false, true);
  }
  if (code !== null && RATE_CODES.has(code)) return new GraphError(`Instagram rate limit (${code}${sub}): ${text}`, code, true);
  if (e.is_transient || (code !== null && TRANSIENT_CODES.has(code))) {
    return new GraphError(`Instagram temporary error (${code}${sub}): ${text}`, code, true);
  }
  return new GraphError(`Instagram error (${code ?? '?'}${sub}): ${text}`, code, false);
}

export type Params = Record<string, string>;

export interface GraphOptions {
  token: string;
  base?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  // Called on a token or permission error (code 190, 10, 2xx).
  onAuth?: () => void;
}

export class Graph {
  private token: string;
  private base: string;
  private doFetch: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private onAuth: () => void;

  constructor(o: GraphOptions) {
    this.onAuth = o.onAuth ?? (() => undefined);
    this.token = o.token;
    this.base = (o.base ?? GRAPH_BASE).replace(/\/$/, '');
    this.doFetch = o.fetch ?? fetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get<T>(path: string, params: Params = {}): Promise<T> {
    return this.send<T>('GET', `${this.base}/${GRAPH_VERSION}/${path}`, params);
  }

  post<T>(path: string, params: Params): Promise<T> {
    return this.send<T>('POST', `${this.base}/${GRAPH_VERSION}/${path}`, params);
  }

  refresh<T>(): Promise<T> {
    return this.send<T>('GET', `${this.base}/refresh_access_token`, { grant_type: 'ig_refresh_token', access_token: this.token }, false);
  }

  // GET only gets one short retry on a network error; a POST may have reached Meta (e.g. media_publish).
  private async send<T>(method: string, url: string, params: Params, header = true): Promise<T> {
    const tries = method === 'GET' ? 2 : 1;
    for (let i = 1; ; i++) {
      try {
        return await this.once<T>(method, url, params, header);
      } catch (e) {
        if (e instanceof GraphError && e.auth) this.onAuth();
        if (e instanceof GraphError || i >= tries) throw networkError(e);
        await this.sleep(NETWORK_RETRY_MS);
      }
    }
  }

  private async once<T>(method: string, url: string, params: Params, header: boolean): Promise<T> {
    const body = new URLSearchParams(params).toString();
    const headers: Record<string, string> = header ? { Authorization: `Bearer ${this.token}` } : {};
    if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await this.doFetch(method === 'GET' && body ? `${url}?${body}` : url, {
      method, headers, body: method === 'POST' ? body : undefined, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as ({ error?: MetaError } & T) | null;
    if (json && typeof json === 'object' && json.error) throw toGraphError(json.error);
    if (!res.ok || json === null) throw new GraphError(`Instagram: HTTP ${res.status}`, null, res.status >= 500);
    return json;
  }
}

function networkError(e: unknown): GraphError {
  if (e instanceof GraphError) return e;
  const cause = (e as { cause?: { code?: string } }).cause?.code;
  const name = (e as Error).name === 'TimeoutError' ? 'timeout' : cause ?? 'no answer';
  return new GraphError(`Instagram: network error (${name})`, null, true);
}
