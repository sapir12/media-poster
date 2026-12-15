import { homeDir } from './config/home.ts';
import { createWebServer, type WebServer } from './web/server.ts';

export function serve(): Promise<WebServer> {
  const web = createWebServer({ home: homeDir() });
  const { port } = web.ctx.load().settings;
  return new Promise((resolve, reject) => {
    web.server.once('error', reject);
    web.server.listen(port, '127.0.0.1', () => {
      console.log(`media-poster UI: http://127.0.0.1:${port}`);
      resolve(web);
    });
  });
}
