import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rupload, ruploadFailure, RuploadError } from '../src/platforms/rupload.ts';

test('failure text: HTTP status and debug_info.type when present', () => {
  assert.equal(ruploadFailure(500, { type: 'ProcessingFailedError', message: 'Request processing failed' }),
    'Instagram upload failed (HTTP 500, ProcessingFailedError): Request processing failed');
  assert.equal(ruploadFailure(400, { message: 'bad offset' }), 'Instagram upload failed (HTTP 400): bad offset');
  assert.equal(ruploadFailure(502), 'Instagram upload failed (HTTP 502): no message');
  assert.equal(ruploadFailure(500, { type: 'Bad) type', message: 'x' }), 'Instagram upload failed (HTTP 500): x');
});

async function failWith(t: TestContext, status: number, body: string): Promise<RuploadError> {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const dir = mkdtempSync(join(tmpdir(), 'rupload-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.mp4');
  writeFileSync(file, 'abcdef');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const err = await rupload({ base, token: 'EAAsecrettoken1234567890', containerId: 'c1', file, offset: 0, size: 6 })
    .then(() => assert.fail('should fail'), (e: unknown) => e);
  assert.ok(err instanceof RuploadError);
  return err;
}

test('Meta 500 with debug_info: status and type in the error; retryable', async (t) => {
  const e = await failWith(t, 500, JSON.stringify({ debug_info: { retriable: false, type: 'ProcessingFailedError', message: 'Request processing failed' } }));
  assert.equal(e.message, 'Instagram upload failed (HTTP 500, ProcessingFailedError): Request processing failed');
  assert.equal(e.retryable, true);
});

test('Meta 400 without JSON: status only; not retryable', async (t) => {
  const e = await failWith(t, 400, 'not json');
  assert.equal(e.message, 'Instagram upload failed (HTTP 400): no message');
  assert.equal(e.retryable, false);
});

test('token in the Meta message is redacted', async (t) => {
  const e = await failWith(t, 400, JSON.stringify({ debug_info: { type: 'OAuthException', message: 'bad token EAAsecrettoken1234567890' } }));
  assert.ok(!e.message.includes('EAAsecrettoken1234567890'), e.message);
  assert.match(e.message, /^Instagram upload failed \(HTTP 400, OAuthException\): bad token /);
});
