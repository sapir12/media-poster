import { createHash } from 'node:crypto';

export interface FileStat {
  name: string;
  size: number;
  mtimeMs: number;
}

export const IG_DIRECT = 'ig:direct';

// extra: other inputs (e.g. "ig:direct" when the profile's Instagram token uploads video directly); left out when empty,
// so hashes without it stay as they were.
export function inputHash(readme: Buffer | null, files: FileStat[], profile: Buffer, settings: Buffer, extra = ''): string {
  const list = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((f) => [f.name, f.size, f.mtimeMs]);
  const h = createHash('sha256');
  const parts = [readme ?? Buffer.alloc(0), Buffer.from(JSON.stringify(list)), profile, settings];
  if (extra !== '') parts.push(Buffer.from(extra, 'utf8'));
  for (const part of parts) {
    const len = Buffer.alloc(8);
    len.writeBigUInt64BE(BigInt(part.length));
    h.update(len).update(part);
  }
  return `sha256:${h.digest('hex')}`;
}
