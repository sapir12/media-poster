// Tokens never reach events, errors, console lines or API answers.
const known = new Set<string>();

export const MASK = '[token]';

export function addSecret(secret: string): void {
  if (secret.length >= 8) known.add(secret);
}

export function redact(text: string): string {
  let out = text;
  for (const s of known) out = out.split(s).join(MASK);
  return out
    .replace(/((?:access_token|input_token|refresh_token|client_secret|code_verifier|code)=)[A-Za-z0-9._|%\/-]+/gi, `$1${MASK}`)
    .replace(/("(?:access_token|refresh_token|client_secret|id_token)"\s*:\s*")[^"]*/gi, `$1${MASK}`)
    .replace(/(Bearer\s+)[A-Za-z0-9._|%\/-]+/gi, `$1${MASK}`)
    // Google access tokens (ya29.…) and refresh tokens (1//…).
    .replace(/\bya29\.[A-Za-z0-9._-]+/g, MASK)
    .replace(/(^|[^\w/])1\/\/[A-Za-z0-9._-]{10,}/g, `$1${MASK}`)
    // Meta tokens anywhere in a text: Facebook / system-user (EAA…) and Instagram User (IGAA…, IGQV…).
    .replace(/(?<![A-Za-z0-9])(?:EAA|IGAA|IGQV)[A-Za-z0-9_-]{16,}/g, MASK);
}

export const tokenTail = (token: string): string => `…${token.slice(-4)}`;
