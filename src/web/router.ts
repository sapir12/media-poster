import type { IncomingMessage, ServerResponse } from 'node:http';

export interface Req {
  url: URL;
  params: string[];
  body: unknown;
  raw: IncomingMessage;
  res: ServerResponse;
}

export type Handler = (req: Req) => unknown;

export interface RouteOptions {
  // true: the body is not read; the handler reads req.raw itself (e.g. file uploads).
  stream?: boolean;
}

interface Route {
  method: string;
  re: RegExp;
  handler: Handler;
  opts: RouteOptions;
}

export class Router {
  private routes: Route[] = [];

  on(method: string, pattern: string, handler: Handler, opts: RouteOptions = {}): void {
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, '([^/]+)')}$`);
    this.routes.push({ method, re, handler, opts });
  }

  match(method: string, path: string): { route: Route; params: string[] } | null {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = route.re.exec(path);
      if (m) return { route, params: m.slice(1).map(decodeURIComponent) };
    }
    return null;
  }
}
