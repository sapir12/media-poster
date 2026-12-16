// "Version X available" (DESIGN §19.2): reads GitHub releases/latest at most once a day.
// The answer is cached in data/version-check.json. Offline or any GitHub error: no line, no error.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appVersion, isNewer, REPO } from '../config/version.ts';
import type { WebContext } from './context.ts';
import { writeAtomic } from './paths.ts';
import type { Router } from './router.ts';
import type { VersionInfo } from './types.ts';

const DAY_MS = 86_400_000;
const RETRY_MS = 3_600_000;
const TIMEOUT_MS = 5_000;

interface Cache {
  checked_at: string;
  latest: string | null;
  url: string | null;
}

function readCache(file: string): Cache | null {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as Cache;
    return typeof c.checked_at === 'string' ? c : null;
  } catch {
    return null;
  }
}

// null = no answer (offline, timeout, rate limit, 5xx): try again later, keep the old cache.
async function fetchLatest(base: string): Promise<{ latest: string | null; url: string | null } | null> {
  try {
    const res = await fetch(`${base}/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'media-poster' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return { latest: null, url: null };
    if (!res.ok) return null;
    const body = (await res.json()) as { tag_name?: unknown; html_url?: unknown };
    if (typeof body.tag_name !== 'string') return null;
    const url = typeof body.html_url === 'string' && body.html_url.startsWith('https://') ? body.html_url : null;
    return { latest: body.tag_name, url };
  } catch {
    return null;
  }
}

export function registerVersion(r: Router, ctx: WebContext): void {
  let failedAt = 0;
  let running: Promise<void> | null = null;
  const file = () => join(ctx.load().settings.paths.data, 'version-check.json');

  async function refresh(): Promise<void> {
    const got = await fetchLatest(ctx.githubBase ?? 'https://api.github.com');
    if (!got) {
      failedAt = ctx.now().getTime();
      return;
    }
    const f = file();
    mkdirSync(join(f, '..'), { recursive: true });
    writeAtomic(f, `${JSON.stringify({ checked_at: ctx.now().toISOString(), ...got } satisfies Cache)}\n`);
  }

  r.on('GET', '/api/version', async (): Promise<VersionInfo> => {
    const current = appVersion();
    const nowMs = ctx.now().getTime();
    let cache = existsSync(file()) ? readCache(file()) : null;
    const stale = !cache || nowMs - Date.parse(cache.checked_at) >= DAY_MS || Date.parse(cache.checked_at) > nowMs;
    if (stale && nowMs - failedAt >= RETRY_MS) {
      running ??= refresh().finally(() => { running = null; });
      await running;
      cache = readCache(file()) ?? cache;
    }
    const latest = cache?.latest ?? null;
    const newer = latest !== null && isNewer(latest, current);
    return { current, latest, newer, url: newer ? cache?.url ?? null : null };
  });
}
