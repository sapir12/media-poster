import { isObj, type Obj } from '../config/fields.ts';
import { HttpError } from './http.ts';

export function bodyObj(v: unknown, path = ''): Obj {
  if (!isObj(v)) throw new HttpError(400, 'badRequest', `${path || 'body'}: expected an object`, path || null);
  return v;
}

export function has(o: Obj, key: string): boolean {
  return Object.hasOwn(o, key) && o[key] !== undefined;
}
