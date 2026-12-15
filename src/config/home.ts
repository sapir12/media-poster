import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const devHome = fileURLToPath(new URL('../..', import.meta.url));

export function homeDir(): string {
  const env = process.env.MEDIA_POSTER_HOME;
  return resolve(env && env.trim() ? env : devHome);
}
