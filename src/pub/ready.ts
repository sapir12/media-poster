// Quick-tunnel readiness (DESIGN §9.2) without the system resolver: Windows caches a "not found" for a
// name asked before its record exists, so a lookup through it can call a working tunnel dead for minutes.
// (a) GET /pub/health at a Cloudflare edge IP with SNI and Host = the tunnel host → 204.
// (b) the tunnel host's A record on trycloudflare.com's authoritative name server (what Meta's resolvers will find).
import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { HEALTH_PATH } from './server.ts';

export type ReadyCheck = (host: string) => Promise<boolean>;

const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];
const FALLBACK_NS = '1.1.1.1';
const ZONE = 'trycloudflare.com';
const EDGE_NAME = 'api.trycloudflare.com';
const TIMEOUT_MS = 5_000;

const resolver = (servers: string[]): Resolver => {
  const r = new Resolver({ timeout: TIMEOUT_MS, tries: 1 });
  r.setServers(servers);
  return r;
};

// One Cloudflare edge IPv4 address, read through a public resolver. Cached per process.
let edgeIp: Promise<string> | null = null;
export function cloudflareEdgeIp(servers = PUBLIC_DNS): Promise<string> {
  edgeIp ??= resolver(servers).resolve4(EDGE_NAME).then((a) => a[0]).catch((e) => {
    edgeIp = null;
    throw e;
  });
  return edgeIp;
}

// true when https://<ip>:<port>/pub/health, sent with SNI and Host = host, answers 204.
export function edgeHealthy(host: string, ip: string, port = 443): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request({
      host: ip, port, servername: host, path: HEALTH_PATH, method: 'GET', headers: { Host: host }, timeout: TIMEOUT_MS,
    }, (res) => {
      res.resume();
      resolve(res.statusCode === 204);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

// The IP of trycloudflare.com's first name server, via a public resolver; 1.1.1.1 when that lookup fails.
let nsIp: Promise<string> | null = null;
export function authoritativeServer(servers = PUBLIC_DNS): Promise<string> {
  nsIp ??= (async () => {
    try {
      const r = resolver(servers);
      const [ns] = await r.resolveNs(ZONE);
      return (await r.resolve4(ns))[0] ?? FALLBACK_NS;
    } catch {
      nsIp = null;
      return FALLBACK_NS;
    }
  })();
  return nsIp;
}

// true when `server` (ip or ip:port) answers an A record for host.
export async function hasARecord(host: string, server: string): Promise<boolean> {
  try {
    return (await resolver([server]).resolve4(host)).length > 0;
  } catch {
    return false;
  }
}

export interface ReadyParts {
  edge: ReadyCheck;
  dns: ReadyCheck;
}

export const defaultParts: ReadyParts = {
  edge: async (host) => {
    try {
      return await edgeHealthy(host, await cloudflareEdgeIp());
    } catch {
      return false;
    }
  },
  dns: async (host) => hasARecord(host, await authoritativeServer()),
};

// Ready when both checks pass in the same round.
export function readyCheck(parts: ReadyParts = defaultParts): ReadyCheck {
  return async (host) => {
    const [edge, dns] = await Promise.all([parts.edge(host), parts.dns(host)]);
    return edge && dns;
  };
}
