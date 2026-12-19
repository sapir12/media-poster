import { h, type Child } from './dom.ts';

// Post links in log text ("published https://youtu.be/…"). Only these hosts become links; every other URL stays text.
const HOSTS = new Set(['instagram.com', 'www.instagram.com', 'youtu.be', 'youtube.com', 'www.youtube.com']);

// Stops at spaces, quotes, angle brackets and bidi isolate marks.
const URL_RE = /https?:\/\/[^\s"'<>`\u2066-\u2069]+/gi;
const TRAILING = /[.,;:!?)\]]+$/;

// The URL in canonical form if it is http(s), on an allowed host and has no user name or password; else null.
export function postUrl(s: string | null | undefined): string | null {
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  return HOSTS.has(u.hostname.toLowerCase()) ? u.href : null;
}

export type LinkPart = { text: string } | { url: string; label: string };

// Splits text into plain parts and allowed post links.
export function linkParts(text: string): LinkPart[] {
  const out: LinkPart[] = [];
  const push = (s: string) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && 'text' in last) last.text += s;
    else out.push({ text: s });
  };
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    const label = m[0].replace(TRAILING, '');
    const url = postUrl(label);
    push(text.slice(at, m.index));
    if (url) out.push({ url, label });
    else push(label);
    at = m.index + label.length;
  }
  push(text.slice(at));
  return out;
}

// One link; kept left-to-right inside he/ar text.
export function postLink(url: string, label: string = url): HTMLElement {
  return h('bdi', { dir: 'ltr' }, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label));
}

// Text nodes and links only: event text never becomes markup.
export function linkify(text: string): Child[] {
  return linkParts(text).map((p) => ('url' in p ? postLink(p.url, p.label) : p.text));
}
