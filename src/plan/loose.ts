import { readdirSync, statSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isMediaName } from '../media/kinds.ts';
import { groupIdFor } from './names.ts';
import { naturalCompare } from './natural.ts';

export interface Moved {
  file: string;
  group: string;
}

export function moveLooseFiles(profileDir: string, ids: Set<string>): Moved[] {
  const files = readdirSync(profileDir, { withFileTypes: true })
    .filter((e) => e.isFile() && isMediaName(e.name))
    .map((e) => e.name)
    .sort(naturalCompare);
  const moved: Moved[] = [];
  for (const file of files) {
    const mtime = statSync(join(profileDir, file)).mtime;
    let n = 1;
    while (n <= 99 && (ids.has(groupIdFor(mtime, n)) || existsSync(join(profileDir, groupIdFor(mtime, n))))) n++;
    if (n > 99) continue;
    const group = groupIdFor(mtime, n);
    mkdirSync(join(profileDir, group));
    renameSync(join(profileDir, file), join(profileDir, group, file));
    ids.add(group);
    moved.push({ file, group });
  }
  return moved;
}
