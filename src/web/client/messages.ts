import { translate, type Key, type Lang } from './strings.ts';

// English texts written by plan and the server, mapped to string-table keys. {1}, {2} = captured parts.
const RULES: [RegExp, Key][] = [
  [/^planned$/, 'msg.planned'],
  [/^moved loose file (.+) into (.+)$/, 'msg.movedLoose'],
  [/^moved (.+) to \.trash\/(.+)$/, 'msg.trashed'],
  [/^created (.+)$/, 'msg.created'],
  [/^edited (.+)$/, 'msg.edited'],
  [/^not connected in profile\.yaml$/, 'reason.notConnected'],
  [/^off in README\.md$/, 'reason.offInReadme'],
  [/^groups of 2\+ files are Instagram only$/, 'reason.multiFile'],
  [/^YouTube accepts video only$/, 'reason.videoOnly'],
];

export function translateMessage(lang: Lang, message: string): string {
  for (const [re, key] of RULES) {
    const m = re.exec(message);
    if (m) return translate(lang, key).replace(/\{(\d)\}/g, (_, n: string) => m[Number(n)] ?? '');
  }
  return message;
}
