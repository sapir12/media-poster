// Loaded by Node and by the browser (/shared/shownError.ts). No Node APIs here.
// DESIGN §12 "Errors the user sees": a post's error text leaves the Log only when it is final.
// Final: failed (all attempts used), invalid (the files need a fix), error (plan: folder or profile.yaml).
// pending (an attempt failed and a retry remains, or a hold), in-flight and published: no error text.
const FINAL = new Set(['failed', 'invalid', 'error']);

export function shownError(state: string, error: string | null): string | null {
  return FINAL.has(state) ? error : null;
}
