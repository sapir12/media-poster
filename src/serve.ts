import { homeDir } from './config/home.ts';
import { closeProcessExposer } from './pub/expose.ts';
import { stopOrphanTunnel } from './pub/orphan.ts';
import { createWebServer, type WebServer } from './web/server.ts';

// Ctrl+C or a stop request: end a running tunnel child first, so no cloudflared is left behind.
function stopOnSignal(): void {
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sig, () => {
      void closeProcessExposer().finally(() => process.exit(0));
    });
  }
}

export async function serve(): Promise<WebServer> {
  const web = createWebServer({ home: homeDir() });
  const { port, paths } = web.ctx.load().settings;
  stopOnSignal();
  await stopOrphanTunnel(paths.data, (m) => web.ctx.store.logEvent({}, 'warn', m));
  return new Promise((resolve, reject) => {
    web.server.once('error', reject);
    web.server.listen(port, '127.0.0.1', () => {
      console.log(`media-poster UI: http://127.0.0.1:${port}`);
      resolve(web);
    });
  });
}
