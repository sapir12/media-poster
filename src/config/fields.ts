export type Obj = Record<string, unknown>;

export class Invalid extends Error {
  field: string | null = null;
}

export function fieldError(path: string, msg: string): Invalid {
  const e = new Invalid(`${path || '(root)'}: ${msg}`);
  e.field = path || null;
  return e;
}

export function join(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path}[${key}]`;
  return path ? `${path}.${key}` : key;
}

export function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function obj(v: unknown, path: string): Obj {
  if (v === undefined || v === null) return {};
  if (!isObj(v)) throw fieldError(path, 'expected a mapping');
  return v;
}

export function str(o: Obj, key: string, path: string, def: string): string {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string') throw fieldError(join(path, key), 'expected text');
  return v;
}

export function num(o: Obj, key: string, path: string, def: number, min = -Infinity, max = Infinity): number {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw fieldError(join(path, key), 'expected a number');
  if (v < min || v > max) throw fieldError(join(path, key), `expected ${min} to ${max}`);
  return v;
}

export function int(o: Obj, key: string, path: string, def: number, min = -Infinity, max = Infinity): number {
  const v = num(o, key, path, def, min, max);
  if (!Number.isInteger(v)) throw fieldError(join(path, key), 'expected a whole number');
  return v;
}

export function bool(o: Obj, key: string, path: string, def: boolean): boolean {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'boolean') throw fieldError(join(path, key), 'expected true or false');
  return v;
}

export function oneOf<T extends string>(o: Obj, key: string, path: string, values: readonly T[], def: T): T {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string' || !values.includes(v as T)) {
    throw fieldError(join(path, key), `expected one of: ${values.join(', ')}`);
  }
  return v as T;
}

export function strList(o: Obj, key: string, path: string, def: string[]): string[] {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (!Array.isArray(v)) throw fieldError(join(path, key), 'expected a list');
  return v.map((item, i) => {
    if (typeof item !== 'string') throw fieldError(join(join(path, key), i), 'expected text');
    return item;
  });
}
