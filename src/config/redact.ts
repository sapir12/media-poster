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
    .replace(/(access_token=)[A-Za-z0-9._|%-]+/gi, `$1${MASK}`)
    .replace(/(Bearer\s+)[A-Za-z0-9._|%-]+/gi, `$1${MASK}`);
}

export const tokenTail = (token: string): string => `…${token.slice(-4)}`;
