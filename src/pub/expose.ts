// Starts /pub and the tunnel when files are exposed; stops both when no entries remain.
import type { Settings } from '../config/settings.ts';
import { PubServer, type PubEntry } from './server.ts';
import { tunnelOpener, type OpenTunnel, type Tunnel } from './tunnel.ts';

export interface PublicFiles {
  urls: string[];
  release(): Promise<void>;
}

export interface Exposer {
  expose(files: string[]): Promise<PublicFiles>;
  // Stops the tunnel and /pub at once.
  close(): Promise<void>;
}

export interface ExposerOptions {
  port: number;
  openTunnel: OpenTunnel;
  // true: when the port is taken, use any free port (quick tunnel only).
  anyPort?: boolean;
  ttlMs?: number;
  now?: () => number;
}

export function createExposer(o: ExposerOptions): Exposer {
  let pub: PubServer | null = null;
  let tunnel: Tunnel | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const shutdown = async (): Promise<void> => {
    const [p, t] = [pub, tunnel];
    pub = null;
    tunnel = null;
    await t?.stop();
    await p?.close();
  };
  const stopIfIdle = () => serial(async () => {
    if (pub && pub.size === 0) await shutdown();
  });

  const listen = async (p: PubServer): Promise<number> => {
    try {
      return await p.listen(o.port);
    } catch (e) {
      if (!o.anyPort || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      return p.listen(0);
    }
  };

  const expose = (files: string[]) => serial(async (): Promise<PublicFiles> => {
    if (!pub) {
      const p = new PubServer({ now: o.now, ttlMs: o.ttlMs });
      p.onEmpty = () => void stopIfIdle();
      await listen(p);
      pub = p;
    }
    const server = pub;
    const entries: PubEntry[] = files.map((f) => server.add(f));
    try {
      tunnel ??= await o.openTunnel(server.address()!.port);
    } catch (e) {
      for (const en of entries) server.remove(en.token);
      if (server.size === 0) await shutdown();
      throw e;
    }
    const base = tunnel.url.replace(/\/$/, '');
    let released = false;
    return {
      urls: entries.map((en) => base + en.path),
      release: async () => {
        if (released) return;
        released = true;
        for (const en of entries) server.remove(en.token);
        await stopIfIdle();
      },
    };
  });

  return { expose, close: () => serial(shutdown) };
}

let shared: Exposer | null = null;

// One per process: the `publish` CLI or `serve` (Post now).
export function processExposer(settings: Settings): Exposer {
  shared ??= createExposer({
    port: settings.pub_port, openTunnel: tunnelOpener(settings), anyPort: settings.tunnel.mode === 'quick',
  });
  return shared;
}

export async function closeProcessExposer(): Promise<void> {
  const e = shared;
  shared = null;
  await e?.close();
}
