import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { igDirectUpload } from '../config/secrets.ts';
import { isMediaName } from '../media/kinds.ts';
import type { WebContext } from './context.ts';
import { frame, parseSpec } from './frames.ts';
import { HttpError, SECURITY } from './http.ts';
import { existingDir, safeName } from './paths.ts';
import { listProfiles } from './profiles.ts';
import type { Req, Router } from './router.ts';
import { batchDir, newBatch, receive, removeStaged } from './staging.ts';
import type { WizardMeta } from './types.ts';
import { loadEdit, previewEdit, saveEdit } from './wizardEdit.ts';
import { previewNew, saveNew } from './wizardNew.ts';

async function sendFrame(ctx: WebContext, q: Req, dir: string, cacheDir: string, rawName: string): Promise<void> {
  const name = safeName(rawName, 'name');
  const src = join(dir, name);
  if (!isMediaName(name) || !existsSync(src)) throw new HttpError(404, 'notFound', `name: not found: ${name}`, 'name');
  const out = await frame(src, cacheDir, parseSpec(q.url), ctx.probe);
  const res: ServerResponse = q.res;
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', ...SECURITY });
  res.end(readFileSync(out));
}

export function registerWizard(r: Router, ctx: WebContext): void {
  const batch = (id: string) => batchDir(ctx.uploads(), id);
  const groupDir = (q: Req) => existingDir(existingDir(ctx.media(), q.params[0], 'profile'), q.params[1], 'folder');

  r.on('GET', '/api/wizard/meta', (): WizardMeta => {
    const { settings } = ctx.load();
    const profiles = listProfiles(ctx.media());
    return {
      fitCropMax: settings.fit_crop_max, imageMaxWidth: settings.encode.image.max_width, profiles,
      storyVideoSeconds: settings.instagram.story_images_as_video ? settings.instagram.image_video_seconds : null,
      igDirect: profiles.map((p) => p.id).filter((id) => igDirectUpload(settings.paths.data, id)),
    };
  });

  r.on('POST', '/api/uploads', () => ({ batch: newBatch(ctx.uploads()) }));
  r.on('DELETE', '/api/uploads/:batch', (q) => {
    rmSync(batch(q.params[0]), { recursive: true, force: true });
    return {};
  });
  r.on('PUT', '/api/uploads/:batch/:name', (q) => receive(q.raw, batch(q.params[0]), q.params[1], ctx.probe), { stream: true });
  r.on('DELETE', '/api/uploads/:batch/:name', (q) => {
    removeStaged(batch(q.params[0]), q.params[1]);
    return {};
  });
  r.on('GET', '/api/uploads/:batch/frame/:name', (q) => {
    const dir = batch(q.params[0]);
    return sendFrame(ctx, q, dir, join(dir, '.previews'), q.params[1]);
  });

  r.on('POST', '/api/wizard/preview', (q) => previewNew(ctx, q.body));
  r.on('POST', '/api/wizard/save', (q) => saveNew(ctx, q.body));

  r.on('GET', '/api/library/:profile/:folder/edit', (q) => loadEdit(ctx, q.params[0], q.params[1]));
  r.on('POST', '/api/library/:profile/:folder/preview', (q) => previewEdit(ctx, q.params[0], q.params[1], q.body));
  r.on('PUT', '/api/library/:profile/:folder', (q) => saveEdit(ctx, q.params[0], q.params[1], q.body));
  r.on('GET', '/api/library/:profile/:folder/frame/:name', (q) => {
    const key = createHash('sha1').update(`${q.params[0]}/${q.params[1]}`).digest('hex').slice(0, 16);
    return sendFrame(ctx, q, groupDir(q), join(ctx.uploads(), `edit-${key}`), q.params[2]);
  });
}
