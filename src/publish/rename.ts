// Folder prefix after posting (DESIGN §3.2). A prefix is only set or changed, never removed.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseGroupName, type GroupName, type Prefix } from '../plan/names.ts';
import type { PostRow, Store } from '../store/store.ts';

export type RenameFn = (from: string, to: string) => void;

// null = nothing published yet: leave the name as it is.
export function wantedPrefix(rows: PostRow[]): Prefix | null {
  const live = rows.filter((r) => r.state === 'published').map((r) => r.platform);
  if (live.length === 0) return null;
  if (live.length === rows.length) return 'LIVE';
  return live.includes('instagram') ? 'LIVE-IG' : 'LIVE-YT';
}

export function folderFor(name: GroupName, prefix: Prefix): string {
  return `${prefix ? `${prefix}_` : ''}${name.id}${name.slug ? `_${name.slug}` : ''}`;
}

export interface GroupFolder {
  folder: string;
  name: GroupName;
}

// Group folders of a profile; a group ID used by two folders is left out (plan ignores both).
export function groupFolders(profileDir: string): GroupFolder[] {
  if (!existsSync(profileDir)) return [];
  const out: GroupFolder[] = [];
  for (const e of readdirSync(profileDir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    try {
      out.push({ folder: e.name, name: parseGroupName(e.name) });
    } catch {
      // not a group folder
    }
  }
  const count = new Map<string, number>();
  for (const g of out) count.set(g.name.id, (count.get(g.name.id) ?? 0) + 1);
  return out.filter((g) => count.get(g.name.id) === 1);
}

export function findGroup(profileDir: string, groupId: string): GroupFolder | undefined {
  return groupFolders(profileDir).find((g) => g.name.id === groupId);
}

export interface RenameResult {
  from: string;
  to: string;
  error: string | null;
}

// Renames each group whose prefix differs from its SQLite rows. A failed rename is tried again next run.
export function renameGroups(store: Store, profile: string, profileDir: string, rename: RenameFn, only?: string): RenameResult[] {
  const out: RenameResult[] = [];
  for (const g of groupFolders(profileDir)) {
    if (only !== undefined && g.name.id !== only) continue;
    const prefix = wantedPrefix(store.listPosts(profile, g.name.id));
    if (prefix === null || prefix === g.name.prefix) continue;
    const to = folderFor(g.name, prefix);
    const key = { profile, groupId: g.name.id };
    if (existsSync(join(profileDir, to))) {
      out.push({ from: g.folder, to, error: 'target exists' });
      store.logEvent(key, 'warn', `rename ${g.folder} to ${to} failed: target exists; the next run tries again`);
      continue;
    }
    try {
      rename(join(profileDir, g.folder), join(profileDir, to));
      out.push({ from: g.folder, to, error: null });
      store.logEvent(key, 'info', `renamed ${g.folder} to ${to}`);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      out.push({ from: g.folder, to, error: code });
      store.logEvent(key, 'warn', `rename ${g.folder} to ${to} failed: ${code}; the next run tries again`);
    }
  }
  return out;
}
