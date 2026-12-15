import { existsSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './http.ts';

const NAME = /^[^.\\/:*?"<>|\x00-\x1f][^\\/:*?"<>|\x00-\x1f]*$/u;

export function safeName(name: string, field: string): string {
  if (!NAME.test(name) || name.length > 200) throw new HttpError(400, 'badRequest', `${field}: not a valid folder name`, field);
  return name;
}

export function existingDir(parent: string, name: string, field: string): string {
  const dir = join(parent, safeName(name, field));
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new HttpError(404, 'notFound', `${field}: not found`, field);
  return dir;
}

export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}
