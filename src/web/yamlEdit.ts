import { existsSync, readFileSync } from 'node:fs';
import { isScalar, parseDocument, visit, type Document, type Node } from 'yaml';
import { Invalid } from '../config/fields.ts';
import { HttpError } from './http.ts';
import { writeAtomic } from './paths.ts';

export interface Edit {
  path: string[];
  value: unknown;
  flow?: boolean;
}

// "09:00" or "72h" stay strings for every YAML reader.
function quoteDigitStrings(node: Node): Node {
  visit(node, {
    Scalar(_, n) {
      if (isScalar(n) && typeof n.value === 'string' && /^\d/.test(n.value)) n.type = 'QUOTE_DOUBLE';
    },
  });
  return node;
}

// Applies edits to a YAML file, keeping comments and other keys. Writes only if validate() passes.
export function editYaml(file: string, edits: Edit[], validate: (text: string) => void): string {
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (edits.length === 0) return before;
  const doc: Document = parseDocument(before);
  if (doc.errors.length > 0) throw new HttpError(400, 'unreadable', doc.errors[0].message);
  for (const e of edits) doc.setIn(e.path, quoteDigitStrings(doc.createNode(e.value, { flow: e.flow ?? false })));
  const text = doc.toString({ flowCollectionPadding: false });
  try {
    validate(text);
  } catch (e) {
    if (e instanceof Invalid) throw new HttpError(400, 'invalid', e.message, e.field);
    throw e;
  }
  writeAtomic(file, text);
  return text;
}
