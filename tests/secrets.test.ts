import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { secretsPath, setAclRunner, writeSecrets } from '../src/config/secrets.ts';
import { tempDir } from './helpers.ts';

const TOKEN = 'IGAAaclTOKEN0123456789abcdefSECRET';
const file = { version: 1 as const, profiles: { p: { instagram: { token: TOKEN, user_id: '1', username: 'u', saved_at: '', expires_at: null } } } };

test('writeSecrets runs the ACL step on the written file; a failure is a warning without token text', (t) => {
  const data = tempDir(t);
  const calls: string[] = [];
  const prev = setAclRunner((f) => { calls.push(f); });
  t.after(() => { setAclRunner(prev); });
  const warnings: string[] = [];
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.deepEqual(calls, [secretsPath(data)]);
  assert.equal(warnings.length, 0);
  setAclRunner(() => { throw Object.assign(new Error('failed'), { stderr: Buffer.from(`Access is denied. ${TOKEN}\r\nmore`) }); });
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^secrets\.json: could not limit access to your Windows user \(icacls: Access is denied\. \[token\]\)$/);
});

test('Windows: the real icacls call leaves only the current user on secrets.json', { skip: process.platform !== 'win32' }, (t) => {
  const data = tempDir(t);
  const warnings: string[] = [];
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.equal(warnings.length, 0);
  const acl = execFileSync('icacls', [secretsPath(data)], { encoding: 'utf8' });
  const entries = acl.split(/\r?\n/).map((l) => l.replace(secretsPath(data), '').trim()).filter((l) => l.includes(':('));
  assert.deepEqual(entries, [`${process.env.USERDOMAIN}\\${process.env.USERNAME}:(F)`]);
});
