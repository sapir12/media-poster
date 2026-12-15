import { translate, type Key, type Lang } from './strings.ts';

// English texts written by plan, publish and the server, mapped to string-table keys. {1}, {2} = captured parts.
const RULES: [RegExp, Key][] = [
  [/^planned$/, 'msg.planned'],
  [/^moved loose file (.+) into (.+)$/, 'msg.movedLoose'],
  [/^moved to the end of the queue$/, 'msg.skipped'],
  [/^moved (.+) to \.trash\/(.+)$/, 'msg.trashed'],
  [/^created (.+)$/, 'msg.created'],
  [/^edited (.+)$/, 'msg.edited'],
  [/^not connected in profile\.yaml$/, 'reason.notConnected'],
  [/^off in README\.md$/, 'reason.offInReadme'],
  [/^groups of 2\+ files are Instagram only$/, 'reason.multiFile'],
  [/^YouTube accepts video only$/, 'reason.videoOnly'],
  [/^converting$/, 'msg.converting'],
  [/^uploading$/, 'msg.uploading'],
  [/^processing$/, 'msg.processing'],
  [/^published (.+)$/, 'msg.published'],
  [/^error on attempt (\d+) of (\d+): (.+)$/s, 'msg.attemptError'],
  [/^failed after (\d+) attempts: (.+)$/s, 'msg.failed'],
  [/^slot (.+) used: published$/, 'msg.slotPublished'],
  [/^slot (.+) used: queue empty$/, 'msg.slotEmpty'],
  [/^slot (.+) skipped: first run of this queue$/, 'msg.slotSkipped'],
  [/^slot (.+) stays open; the next run tries again$/, 'msg.slotOpen'],
  [/^slot (.+) passes to the next group$/, 'msg.slotPasses'],
  [/^limit reached; slot (.+) waits$/, 'msg.limit'],
  [/^limit check failed: (.+)$/s, 'msg.limitError'],
  [/^still processing after (\d+) min; the next run goes on$/, 'msg.stillProcessing'],
  [/^publish result unknown: (.+); the next run checks$/s, 'msg.publishUnknown'],
  [/^publish was sent but the post is not live; it is not sent again$/, 'msg.notLive'],
  [/^recover failed: (.+); the next run tries again$/s, 'msg.recoverFailed'],
  [/^upload lost: (.+)$/s, 'msg.uploadLost'],
  [/^run stopped during converting$/, 'msg.stoppedConverting'],
  [/^run stopped during uploading$/, 'msg.stoppedUploading'],
  [/^run stopped during processing$/, 'msg.stoppedProcessing'],
  [/^renamed (\S+) to (\S+)$/, 'msg.renamed'],
  [/^rename (\S+) to (\S+) failed: (.+); the next run tries again$/, 'msg.renameFailed'],
  [/^paused$/, 'msg.paused'],
  [/^unpaused$/, 'msg.unpaused'],
  [/^queue order changed$/, 'msg.reordered'],
  [/^retry: back to pending$/, 'msg.retry'],
  [/^post now$/, 'msg.postNow'],
  [/^post now refused: (.+)$/, 'msg.postNowRefused'],
  [/^group folder not found$/, 'msg.noFolder'],
  [/^config missing: (.+)$/, 'msg.noConfig'],
  [/^convert (.+?) failed: (.*)$/s, 'msg.convertFailed'],
  [/^publish: (.+)$/s, 'msg.publishError'],
];

// Captured parts are translated too, so an error inside an error reads in one language.
export function translateMessage(lang: Lang, message: string): string {
  for (const [re, key] of RULES) {
    const m = re.exec(message);
    if (m) return translate(lang, key).replace(/\{(\d)\}/g, (_, n: string) => translateMessage(lang, m[Number(n)] ?? ''));
  }
  return message;
}
