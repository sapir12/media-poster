import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkify, linkParts, postUrl } from '../src/web/client/links.ts';
import { translateMessage } from '../src/web/client/messages.ts';

// Minimal DOM: enough for h() and append(); records what was built.
class FakeNode {}
class FakeText extends FakeNode {
  data: string;
  constructor(data: string) { super(); this.data = data; }
}
class FakeEl extends FakeNode {
  attrs: Record<string, string> = {};
  children: FakeNode[] = [];
  className = '';
  tag: string;
  constructor(tag: string) { super(); this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  appendChild(c: FakeNode) { this.children.push(c); return c; }
  addEventListener() {}
}
const g = globalThis as Record<string, unknown>;
g.Node = FakeNode;
g.document = { createElement: (tag: string) => new FakeEl(tag), createTextNode: (s: string) => new FakeText(s) };

const text = (n: unknown): string => n instanceof FakeText ? n.data : n instanceof FakeEl ? n.children.map(text).join('') : String(n);
const tags = (n: unknown): string[] => n instanceof FakeEl ? [n.tag, ...n.children.flatMap(tags)] : [];

test('allow-list: only http(s) post hosts, no credentials or ports', () => {
  for (const ok of ['https://www.instagram.com/reel/ABC/', 'https://instagram.com/p/x', 'https://youtu.be/abc',
    'https://www.youtube.com/shorts/abc', 'https://youtube.com/watch?v=abc', 'http://youtu.be/abc', 'HTTPS://YOUTU.BE/abc']) {
    assert.ok(postUrl(ok), ok);
  }
  for (const bad of ['javascript:alert(1)', 'https://evil.com/instagram.com', 'https://instagram.com.evil.com/x',
    'https://m.youtube.com/x', 'https://user:pw@youtu.be/x', 'https://youtu.be@evil.com/x', 'https://youtu.be:8080/x',
    'ftp://youtu.be/x', 'data:text/html,hi', '', null, undefined]) {
    assert.equal(postUrl(bad), null, String(bad));
  }
});

test('published message: URL becomes a link that opens in a new tab, kept left-to-right', () => {
  const msg = translateMessage('he', 'published https://www.instagram.com/reel/ABC123/');
  const [lead, link] = linkify(msg) as unknown as [string, FakeEl];
  assert.equal(lead, 'פורסם: ');
  assert.equal(link.tag, 'bdi');
  assert.equal(link.attrs.dir, 'ltr');
  const a = link.children[0] as FakeEl;
  assert.equal(a.tag, 'a');
  assert.deepEqual(a.attrs, { href: 'https://www.instagram.com/reel/ABC123/', target: '_blank', rel: 'noopener noreferrer' });
  assert.equal(text(a), 'https://www.instagram.com/reel/ABC123/');

  const ar = linkify(translateMessage('ar', 'published https://youtu.be/xyz'));
  assert.equal(ar[0], 'نُشر: ');
  assert.equal(((ar[1] as unknown as FakeEl).children[0] as FakeEl).attrs.href, 'https://youtu.be/xyz');
});

test('other hosts and trailing punctuation stay text', () => {
  assert.deepEqual(linkParts('published https://fake.invalid/instagram/m3'), [{ text: 'published https://fake.invalid/instagram/m3' }]);
  assert.deepEqual(linkParts('see https://youtu.be/abc.'), [
    { text: 'see ' }, { url: 'https://youtu.be/abc', label: 'https://youtu.be/abc' }, { text: '.' }]);
  assert.deepEqual(linkParts('no links here'), [{ text: 'no links here' }]);
});

test('hostile event text: no markup, only text nodes and the allowed link', () => {
  const hostile = 'published https://youtu.be/x"><img src=x onerror=alert(1)><a href="javascript:alert(2)">y</a> '
    + 'javascript:alert(3) https://evil.com/<script>alert(4)</script>';
  const parts = linkify(hostile);
  const built = new FakeEl('td');
  for (const p of parts) built.appendChild(p instanceof FakeNode ? p : new FakeText(String(p)));
  assert.deepEqual(tags(built), ['td', 'bdi', 'a']);
  assert.equal(((parts[1] as unknown as FakeEl).children[0] as FakeEl).attrs.href, 'https://youtu.be/x');
  assert.equal(text(built), hostile, 'every character is shown as text');
});

test('Instagram upload error with HTTP status and type translates in he/ar', () => {
  const m = 'Instagram upload failed (HTTP 500, ProcessingFailedError): Request processing failed';
  assert.equal(translateMessage('en', m), m);
  assert.equal(translateMessage('he', m), 'ההעלאה ל-Instagram נכשלה (HTTP 500, ProcessingFailedError): Request processing failed');
  assert.equal(translateMessage('ar', m), 'فشل الرفع إلى Instagram (HTTP 500, ProcessingFailedError): Request processing failed');
  assert.equal(translateMessage('he', 'Instagram upload failed: old text'), 'ההעלאה ל-Instagram נכשלה: old text');
});
