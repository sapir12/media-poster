import { createHash } from 'node:crypto';

export interface FileStat {
  name: string;
  size: number;
  mtimeMs: number;
}

export function inputHash(readme: Buffer | null, files: FileStat[], profile: Buffer, settings: Buffer): string {
  const list = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((f) => [f.name, f.size, f.mtimeMs]);
  const h = createHash('sha256');
  for (const part of [readme ?? Buffer.alloc(0), Buffer.from(JSON.stringify(list)), profile, settings]) {
    const len = Buffer.alloc(8);
    len.writeBigUInt64BE(BigInt(part.length));
    h.update(len).update(part);
  }
  return `sha256:${h.digest('hex')}`;
}
